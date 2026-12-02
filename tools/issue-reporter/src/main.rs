mod format;
mod github;
mod tos;

use anyhow::{Context, Result, bail};
use bytes::Bytes;
use clap::Parser;
use format::{IssueSubmission, compute_fingerprint, format_submission};
use github::{CreatedIssue, GithubAuth, GithubClient};
use http::{Method, Request, Response, StatusCode, header};
use http_body_util::{BodyExt, Full, Limited};
use hyper::body::Incoming;
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper_util::rt::TokioIo;
use std::collections::{HashMap, VecDeque};
use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::net::TcpListener;
use tokio::sync::Mutex;
use tos::{MAX_IMAGES_PER_REPORT, TosConfig, TosUploader, decode_and_validate_image};
use tracing::{info, warn};

#[derive(Parser, Debug)]
#[command(
    name = "issue-reporter",
    about = "Accepts IceXIV renderer diagnostic reports and opens GitHub Issues"
)]
struct Args {
    /// Listen address (e.g., 127.0.0.1:18182 or 0.0.0.0:18182)
    #[arg(long, env = "REPORT_LISTEN", default_value = "127.0.0.1:18182")]
    listen: SocketAddr,

    /// Target GitHub repository (`owner/name`)
    #[arg(long, env = "REPORT_REPO", default_value = "icexiv/icexiv-db")]
    repo: String,

    /// Comma-separated GitHub Issue labels to attach
    #[arg(long, env = "REPORT_LABELS", default_value = "renderer-report")]
    labels: String,

    /// Optional strict Origin header check (e.g., https://db.icexiv.top)
    #[arg(long, env = "REPORT_ALLOWED_ORIGIN")]
    allowed_origin: Option<String>,

    /// Maximum request body size in bytes (includes up to 3 base64-encoded WebP/PNG/JPEG images)
    #[arg(long, env = "REPORT_MAX_BODY_BYTES", default_value_t = 6_291_456)]
    max_body_bytes: usize,

    /// Public CDN base URL for uploaded report images
    #[arg(
        long,
        env = "REPORT_IMAGE_BASE_URL",
        default_value = "https://cdn.icexiv.top"
    )]
    image_base_url: String,

    /// Per-IP limit within a 10-minute sliding window
    #[arg(long, env = "REPORT_IP_LIMIT_10M", default_value_t = 5)]
    ip_limit_10m: usize,

    /// Global limit within a 1-hour sliding window
    #[arg(long, env = "REPORT_GLOBAL_LIMIT_1H", default_value_t = 60)]
    global_limit_1h: usize,

    /// Trust X-Forwarded-For from reverse proxy (Caddy)
    #[arg(long, env = "REPORT_TRUST_XFF", default_value_t = true)]
    trust_xff: bool,

    /// GitHub API base URL
    #[arg(
        long,
        env = "GITHUB_API_BASE",
        default_value = "https://api.github.com"
    )]
    github_api_base: String,

    /// GitHub App ID (preferred auth mode)
    #[arg(long, env = "GITHUB_APP_ID")]
    github_app_id: Option<String>,

    /// GitHub App Installation ID
    #[arg(long, env = "GITHUB_INSTALLATION_ID")]
    github_installation_id: Option<String>,

    /// Path to GitHub App RSA private key PEM file
    #[arg(long, env = "GITHUB_PRIVATE_KEY_PATH")]
    github_private_key_path: Option<PathBuf>,

    /// Inline GitHub App RSA private key PEM (alternative to path)
    #[arg(long, env = "GITHUB_PRIVATE_KEY")]
    github_private_key: Option<String>,

    /// Fine-grained Personal Access Token fallback (`issues: write`)
    #[arg(long, env = "GITHUB_TOKEN")]
    github_token: Option<String>,

    /// Validate and log formatted issues locally without calling GitHub API
    #[arg(long, env = "REPORT_DRY_RUN", default_value_t = false)]
    dry_run: bool,

    /// Exchange a GitHub App Installation Token (or validate token) and exit immediately
    #[arg(long, default_value_t = false)]
    verify_auth: bool,
}

enum BackendSink {
    Github(GithubClient),
    DryRun {
        counter: std::sync::atomic::AtomicU64,
    },
}

struct RateState {
    per_ip: HashMap<IpAddr, VecDeque<Instant>>,
    global: VecDeque<Instant>,
    recent_fingerprints: HashMap<String, (Instant, CreatedIssue)>,
}

impl RateState {
    fn new() -> Self {
        Self {
            per_ip: HashMap::new(),
            global: VecDeque::new(),
            recent_fingerprints: HashMap::new(),
        }
    }

    fn check_and_record(
        &mut self,
        ip: IpAddr,
        fingerprint: &str,
        now: Instant,
        ip_limit_10m: usize,
        global_limit_1h: usize,
    ) -> std::result::Result<Option<CreatedIssue>, &'static str> {
        let win_10m = Duration::from_secs(600);
        let win_1h = Duration::from_secs(3600);
        let dedup_win = Duration::from_secs(120);

        self.recent_fingerprints
            .retain(|_, (ts, _)| now.duration_since(*ts) < dedup_win);
        if let Some((_, existing)) = self.recent_fingerprints.get(fingerprint) {
            return Ok(Some(existing.clone()));
        }

        while let Some(&front) = self.global.front() {
            if now.duration_since(front) >= win_1h {
                self.global.pop_front();
            } else {
                break;
            }
        }
        if self.global.len() >= global_limit_1h {
            return Err("当前全局上报队列繁忙，请稍后再试");
        }

        self.per_ip.retain(|_, q| {
            while let Some(&front) = q.front() {
                if now.duration_since(front) >= win_10m {
                    q.pop_front();
                } else {
                    break;
                }
            }
            !q.is_empty()
        });
        let ip_q = self.per_ip.entry(ip).or_default();
        if ip_q.len() >= ip_limit_10m {
            return Err("提交过于频繁，请几分钟后再试");
        }

        ip_q.push_back(now);
        self.global.push_back(now);
        Ok(None)
    }

    fn remember_created(&mut self, fingerprint: String, now: Instant, created: CreatedIssue) {
        self.recent_fingerprints.insert(fingerprint, (now, created));
    }
}

struct AppState {
    sink: BackendSink,
    tos: Option<TosUploader>,
    image_base_url: String,
    allowed_origin: Option<String>,
    max_body_bytes: usize,
    ip_limit_10m: usize,
    global_limit_1h: usize,
    trust_xff: bool,
    rate: Mutex<RateState>,
}

fn json_response(status: StatusCode, value: &serde_json::Value) -> Response<Full<Bytes>> {
    let body = serde_json::to_vec(value).unwrap_or_else(|_| b"{}".to_vec());
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
        .header(header::CACHE_CONTROL, "no-store")
        .body(Full::new(Bytes::from(body)))
        .unwrap()
}

fn extract_client_ip(req: &Request<Incoming>, peer: IpAddr, trust_xff: bool) -> IpAddr {
    if trust_xff
        && let Some(xff) = req
            .headers()
            .get("x-forwarded-for")
            .and_then(|v| v.to_str().ok())
    {
        for part in xff.split(',') {
            if let Ok(ip) = part.trim().parse::<IpAddr>() {
                return ip;
            }
        }
    }
    peer
}

fn allowed_cors_origin(origin: &str, configured: Option<&str>) -> Option<String> {
    if origin.is_empty() {
        return None;
    }
    if let Some(expected) = configured {
        return (origin == expected).then(|| expected.to_string());
    }
    if origin.starts_with("http://127.0.0.1:")
        || origin == "http://127.0.0.1"
        || origin.starts_with("http://localhost:")
        || origin == "http://localhost"
    {
        return Some(origin.to_string());
    }
    None
}

fn with_cors(mut resp: Response<Full<Bytes>>, cors_origin: Option<&str>) -> Response<Full<Bytes>> {
    if let Some(origin) = cors_origin
        && let Ok(val) = header::HeaderValue::from_str(origin)
    {
        let h = resp.headers_mut();
        h.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, val);
        h.insert(
            header::ACCESS_CONTROL_ALLOW_METHODS,
            header::HeaderValue::from_static("POST, OPTIONS"),
        );
        h.insert(
            header::ACCESS_CONTROL_ALLOW_HEADERS,
            header::HeaderValue::from_static("content-type"),
        );
        h.insert(header::VARY, header::HeaderValue::from_static("Origin"));
    }
    resp
}

async fn handle_request(
    req: Request<Incoming>,
    peer: IpAddr,
    state: Arc<AppState>,
) -> std::result::Result<Response<Full<Bytes>>, std::convert::Infallible> {
    let req_origin = req
        .headers()
        .get(header::ORIGIN)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let cors_origin = allowed_cors_origin(&req_origin, state.allowed_origin.as_deref());
    let resp = handle_request_inner(req, peer, &req_origin, cors_origin.as_deref(), state).await;
    Ok(with_cors(resp, cors_origin.as_deref()))
}

async fn handle_request_inner(
    req: Request<Incoming>,
    peer: IpAddr,
    req_origin: &str,
    cors_origin: Option<&str>,
    state: Arc<AppState>,
) -> Response<Full<Bytes>> {
    let method = req.method().clone();
    let path = req.uri().path().to_string();

    if (method == Method::GET || method == Method::HEAD) && path == "/healthz" {
        return json_response(StatusCode::OK, &serde_json::json!({ "ok": true }));
    }

    let is_report_path = path == "/api/report/renderer" || path == "/_report/renderer";
    if method == Method::OPTIONS && is_report_path {
        let status = if cors_origin.is_some() {
            StatusCode::NO_CONTENT
        } else {
            StatusCode::FORBIDDEN
        };
        return Response::builder()
            .status(status)
            .body(Full::new(Bytes::new()))
            .unwrap();
    }

    if method != Method::POST || !is_report_path {
        return json_response(
            StatusCode::NOT_FOUND,
            &serde_json::json!({ "error": "Not Found" }),
        );
    }

    if let Some(expected_origin) = state.allowed_origin.as_deref()
        && req_origin != expected_origin
    {
        return json_response(
            StatusCode::FORBIDDEN,
            &serde_json::json!({ "error": "Origin 不受信任" }),
        );
    }

    let ctype = req
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if !ctype.to_ascii_lowercase().starts_with("application/json") {
        return json_response(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            &serde_json::json!({ "error": "Expected application/json" }),
        );
    }

    let client_ip = extract_client_ip(&req, peer, state.trust_xff);
    let limited = Limited::new(req.into_body(), state.max_body_bytes);
    let body_bytes = match limited.collect().await {
        Ok(collected) => collected.to_bytes(),
        Err(_) => {
            return json_response(
                StatusCode::PAYLOAD_TOO_LARGE,
                &serde_json::json!({ "error": "上报诊断数据体积超出限制" }),
            );
        }
    };

    let submission: IssueSubmission = match serde_json::from_slice(&body_bytes) {
        Ok(v) => v,
        Err(e) => {
            return json_response(
                StatusCode::BAD_REQUEST,
                &serde_json::json!({ "error": format!("无效的 JSON 格式: {e}") }),
            );
        }
    };

    if submission.images.len() > MAX_IMAGES_PER_REPORT {
        return json_response(
            StatusCode::BAD_REQUEST,
            &serde_json::json!({ "error": format!("最多允许附带 {MAX_IMAGES_PER_REPORT} 张图片") }),
        );
    }

    let mut validated_images = Vec::with_capacity(submission.images.len());
    for img in &submission.images {
        match decode_and_validate_image(img) {
            Ok(v) => validated_images.push(v),
            Err(e) => {
                return json_response(
                    StatusCode::BAD_REQUEST,
                    &serde_json::json!({ "error": e.to_string() }),
                );
            }
        }
    }

    // Validate report fields before consuming rate-limit quota or uploading images
    if let Err(e) = format_submission(&submission, &[]) {
        return json_response(
            StatusCode::BAD_REQUEST,
            &serde_json::json!({ "error": e.to_string() }),
        );
    }

    let fingerprint = compute_fingerprint(&submission);
    let now = Instant::now();
    {
        let mut guard = state.rate.lock().await;
        match guard.check_and_record(
            client_ip,
            &fingerprint,
            now,
            state.ip_limit_10m,
            state.global_limit_1h,
        ) {
            Ok(Some(existing)) => {
                info!(
                    ip = %client_ip,
                    fingerprint = %fingerprint,
                    issue = existing.issue_number,
                    "returning deduplicated recent issue"
                );
                return json_response(
                    StatusCode::OK,
                    &serde_json::json!({
                        "ok": true,
                        "deduplicated": true,
                        "issueNumber": existing.issue_number,
                        "issueUrl": existing.issue_url,
                    }),
                );
            }
            Ok(None) => {}
            Err(msg) => {
                warn!(ip = %client_ip, "rate limit triggered: {msg}");
                return json_response(
                    StatusCode::TOO_MANY_REQUESTS,
                    &serde_json::json!({ "error": msg }),
                );
            }
        }
    }

    let mut image_urls = Vec::with_capacity(validated_images.len());
    if !validated_images.is_empty() {
        match (&state.sink, &state.tos) {
            (BackendSink::DryRun { .. }, _) => {
                for img in &validated_images {
                    image_urls.push(format!(
                        "{}/_reports/dry-run/{}.{}",
                        state.image_base_url, img.sha256, img.ext
                    ));
                }
            }
            (_, Some(uploader)) => {
                for img in &validated_images {
                    match uploader.upload_image(img).await {
                        Ok(url) => image_urls.push(url),
                        Err(e) => {
                            warn!(ip = %client_ip, error = %e, "failed to upload report image to TOS");
                            return json_response(
                                StatusCode::BAD_GATEWAY,
                                &serde_json::json!({ "error": "附图上传失败，请稍后重试" }),
                            );
                        }
                    }
                }
            }
            (_, None) => {
                return json_response(
                    StatusCode::SERVICE_UNAVAILABLE,
                    &serde_json::json!({ "error": "服务端尚未配置图片存储 (TOS)，请暂不带图片上报" }),
                );
            }
        }
    }

    let formatted = match format_submission(&submission, &image_urls) {
        Ok(f) => f,
        Err(e) => {
            return json_response(
                StatusCode::BAD_REQUEST,
                &serde_json::json!({ "error": e.to_string() }),
            );
        }
    };

    let created = match &state.sink {
        BackendSink::Github(gh) => match gh.create_issue(&formatted.title, &formatted.body).await {
            Ok(c) => c,
            Err(e) => {
                warn!(ip = %client_ip, error = %e, "failed to create GitHub issue");
                return json_response(
                    StatusCode::BAD_GATEWAY,
                    &serde_json::json!({ "error": "同步至 GitHub Issue 失败，请稍后重试" }),
                );
            }
        },
        BackendSink::DryRun { counter } => {
            let n = counter.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
            info!(
                issue = n,
                title = %formatted.title,
                category = formatted.category_label,
                fingerprint = %formatted.fingerprint,
                body_len = formatted.body.len(),
                "DRY RUN formatted GitHub issue"
            );
            CreatedIssue {
                issue_number: n,
                issue_url: format!("https://github.com/icexiv/icexiv-db/issues/{n}"),
            }
        }
    };

    {
        let mut guard = state.rate.lock().await;
        guard.remember_created(
            formatted.fingerprint.clone(),
            Instant::now(),
            created.clone(),
        );
    }

    info!(
        ip = %client_ip,
        issue = created.issue_number,
        url = %created.issue_url,
        fingerprint = %formatted.fingerprint,
        "submitted renderer issue report"
    );

    json_response(
        StatusCode::CREATED,
        &serde_json::json!({
            "ok": true,
            "issueNumber": created.issue_number,
            "issueUrl": created.issue_url,
        }),
    )
}

fn load_auth(args: &Args) -> Result<GithubAuth> {
    if let (Some(app_id), Some(inst_id)) = (&args.github_app_id, &args.github_installation_id) {
        let pem = if let Some(path) = &args.github_private_key_path {
            std::fs::read(path)
                .with_context(|| format!("读取 GITHUB_PRIVATE_KEY_PATH 失败: {}", path.display()))?
        } else if let Some(inline) = &args.github_private_key {
            inline.replace("\\n", "\n").into_bytes()
        } else {
            bail!("使用 GitHub App 鉴权时需提供 GITHUB_PRIVATE_KEY_PATH 或 GITHUB_PRIVATE_KEY");
        };
        return GithubAuth::from_app_pem(app_id.clone(), inst_id.clone(), &pem);
    }
    if let Some(tok) = args
        .github_token
        .as_ref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
    {
        return Ok(GithubAuth::PersonalToken(tok.to_string()));
    }
    bail!(
        "缺少 GitHub 凭据：请配置 GitHub App (GITHUB_APP_ID + GITHUB_INSTALLATION_ID + GITHUB_PRIVATE_KEY_PATH) 或 GITHUB_TOKEN（本地测试可加 --dry-run）"
    )
}

#[tokio::main]
async fn main() -> Result<()> {
    let _ = dotenvy::dotenv();
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();

    let args = Args::parse();
    let labels: Vec<String> = args
        .labels
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .collect();

    let sink = if args.dry_run {
        info!("starting issue-reporter in DRY-RUN mode (no external GitHub calls)");
        BackendSink::DryRun {
            counter: std::sync::atomic::AtomicU64::new(0),
        }
    } else {
        let auth = load_auth(&args)?;
        let gh = GithubClient::new(
            args.github_api_base.clone(),
            args.repo.clone(),
            labels,
            auth,
        )?;
        if args.verify_auth {
            gh.verify_auth().await?;
            info!(repo = %args.repo, "GitHub authentication verified successfully");
            return Ok(());
        }
        BackendSink::Github(gh)
    };

    let image_base_url = args.image_base_url.trim_end_matches('/').to_string();
    let tos = match TosConfig::from_env_optional(&image_base_url)? {
        Some(cfg) => {
            info!(bucket = %cfg.bucket, base = %image_base_url, "TOS image upload enabled");
            Some(TosUploader::new(cfg)?)
        }
        None => {
            info!(
                "TOS_* env vars not set; image attachments only available in --dry-run until configured"
            );
            None
        }
    };

    let state = Arc::new(AppState {
        sink,
        tos,
        image_base_url,
        allowed_origin: args
            .allowed_origin
            .map(|s| s.trim().trim_end_matches('/').to_string())
            .filter(|s| !s.is_empty()),
        max_body_bytes: args.max_body_bytes,
        ip_limit_10m: args.ip_limit_10m,
        global_limit_1h: args.global_limit_1h,
        trust_xff: args.trust_xff,
        rate: Mutex::new(RateState::new()),
    });

    let listener = TcpListener::bind(args.listen)
        .await
        .with_context(|| format!("无法监听 {}", args.listen))?;
    info!(listen = %args.listen, repo = %args.repo, "issue-reporter listening");

    let shutdown = tokio::signal::ctrl_c();
    tokio::pin!(shutdown);

    loop {
        tokio::select! {
            _ = &mut shutdown => {
                info!("received shutdown signal, exiting");
                break;
            }
            accepted = listener.accept() => {
                let (stream, remote_addr) = match accepted {
                    Ok(v) => v,
                    Err(e) => {
                        warn!(error = %e, "accept failed");
                        continue;
                    }
                };
                let state_clone = Arc::clone(&state);
                let peer_ip = remote_addr.ip();
                tokio::spawn(async move {
                    let io = TokioIo::new(stream);
                    let svc = service_fn(move |req| {
                        handle_request(req, peer_ip, Arc::clone(&state_clone))
                    });
                    let _ = http1::Builder::new()
                        .keep_alive(true)
                        .serve_connection(io, svc)
                        .await;
                });
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::Ipv4Addr;

    #[test]
    fn rate_limiter_enforces_ip_quota_and_deduplicates_identical_fingerprints() {
        let mut rate = RateState::new();
        let ip = IpAddr::V4(Ipv4Addr::new(203, 0, 113, 10));
        let t0 = Instant::now();

        assert!(
            rate.check_and_record(ip, "fp1", t0, 2, 10)
                .unwrap()
                .is_none()
        );
        rate.remember_created(
            "fp1".to_string(),
            t0,
            CreatedIssue {
                issue_number: 42,
                issue_url: "https://github.com/icexiv/icexiv-db/issues/42".to_string(),
            },
        );

        // Duplicate within 2m returns cached issue without consuming extra quota
        let dup = rate
            .check_and_record(ip, "fp1", t0 + Duration::from_secs(5), 2, 10)
            .unwrap();
        assert_eq!(dup.unwrap().issue_number, 42);

        // Second distinct issue succeeds
        assert!(
            rate.check_and_record(ip, "fp2", t0 + Duration::from_secs(10), 2, 10)
                .unwrap()
                .is_none()
        );

        // Third distinct issue within 10m hits IP limit
        assert!(
            rate.check_and_record(ip, "fp3", t0 + Duration::from_secs(20), 2, 10)
                .is_err()
        );

        // After 10m window expires, allowed again
        assert!(
            rate.check_and_record(ip, "fp3", t0 + Duration::from_secs(601), 2, 10)
                .unwrap()
                .is_none()
        );
    }
}
