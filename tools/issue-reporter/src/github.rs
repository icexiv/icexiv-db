use anyhow::{Context, Result, bail};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use chrono::{DateTime, Utc};
use ring::rand::SystemRandom;
use ring::signature::{RSA_PKCS1_SHA256, RsaKeyPair};
use rustls_pki_types::PrivateKeyDer;
use rustls_pki_types::pem::PemObject;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::Mutex;

const USER_AGENT: &str = "icexiv-issue-reporter/0.1";

#[derive(Clone)]
pub enum GithubAuth {
    PersonalToken(String),
    App {
        app_id: String,
        installation_id: String,
        key_pair: Arc<RsaKeyPair>,
        cached_token: Arc<Mutex<Option<CachedInstallationToken>>>,
    },
}

pub(crate) struct CachedInstallationToken {
    token: String,
    expires_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatedIssue {
    pub issue_number: u64,
    pub issue_url: String,
}

#[derive(Deserialize)]
struct GithubIssueResponse {
    number: u64,
    html_url: String,
}

#[derive(Deserialize)]
struct InstallationTokenResponse {
    token: String,
    expires_at: String,
}

impl GithubAuth {
    pub fn from_app_pem(app_id: String, installation_id: String, pem_bytes: &[u8]) -> Result<Self> {
        let key_der = PrivateKeyDer::from_pem_slice(pem_bytes)
            .map_err(|e| anyhow::anyhow!("解析 GitHub App PEM 私钥失败: {e:?}"))?;
        let key_pair = match &key_der {
            PrivateKeyDer::Pkcs8(d) => RsaKeyPair::from_pkcs8(d.secret_pkcs8_der())
                .map_err(|e| anyhow::anyhow!("解析 PKCS#8 RSA 私钥失败: {e:?}"))?,
            PrivateKeyDer::Pkcs1(d) => RsaKeyPair::from_der(d.secret_pkcs1_der())
                .map_err(|e| anyhow::anyhow!("解析 PKCS#1 RSA 私钥失败: {e:?}"))?,
            _ => bail!("不支持的私钥类型（GitHub App 需要 RSA PEM 私钥）"),
        };
        Ok(Self::App {
            app_id,
            installation_id,
            key_pair: Arc::new(key_pair),
            cached_token: Arc::new(Mutex::new(None)),
        })
    }

    pub fn sign_app_jwt(app_id: &str, key_pair: &RsaKeyPair, now_unix: u64) -> Result<String> {
        let header = URL_SAFE_NO_PAD.encode(br#"{"alg":"RS256","typ":"JWT"}"#);
        let claims_json = serde_json::json!({
            "iat": now_unix.saturating_sub(60),
            "exp": now_unix + 540,
            "iss": app_id,
        });
        let claims = URL_SAFE_NO_PAD.encode(serde_json::to_vec(&claims_json)?);
        let signing_input = format!("{header}.{claims}");
        let rng = SystemRandom::new();
        let mut sig = vec![0u8; key_pair.public().modulus_len()];
        key_pair
            .sign(&RSA_PKCS1_SHA256, &rng, signing_input.as_bytes(), &mut sig)
            .map_err(|e| anyhow::anyhow!("签发 GitHub App JWT 失败: {e:?}"))?;
        let encoded_sig = URL_SAFE_NO_PAD.encode(&sig);
        Ok(format!("{signing_input}.{encoded_sig}"))
    }

    async fn bearer_token(&self, client: &reqwest::Client, api_base: &str) -> Result<String> {
        match self {
            Self::PersonalToken(tok) => Ok(tok.clone()),
            Self::App {
                app_id,
                installation_id,
                key_pair,
                cached_token,
            } => {
                let mut guard = cached_token.lock().await;
                let now = Utc::now();
                if let Some(cached) = guard.as_ref()
                    && cached.expires_at > now + chrono::TimeDelta::minutes(5)
                {
                    return Ok(cached.token.clone());
                }
                let unix_now = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or(Duration::ZERO)
                    .as_secs();
                let jwt = Self::sign_app_jwt(app_id, key_pair, unix_now)?;
                let url = format!(
                    "{}/app/installations/{installation_id}/access_tokens",
                    api_base.trim_end_matches('/')
                );
                let body = serde_json::to_vec(&serde_json::json!({
                    "permissions": { "issues": "write" }
                }))?;
                let resp = client
                    .post(&url)
                    .header("Authorization", format!("Bearer {jwt}"))
                    .header("Accept", "application/vnd.github+json")
                    .header("X-GitHub-Api-Version", "2022-11-28")
                    .header("User-Agent", USER_AGENT)
                    .header("Content-Type", "application/json")
                    .body(body)
                    .send()
                    .await
                    .context("请求 GitHub App Installation Token 网络失败")?;
                let status = resp.status();
                let bytes = resp.bytes().await?;
                if !status.is_success() {
                    let snippet = String::from_utf8_lossy(&bytes);
                    bail!("换取 GitHub App Installation Token 失败 (HTTP {status}): {snippet}");
                }
                let parsed: InstallationTokenResponse =
                    serde_json::from_slice(&bytes).context("解析 Installation Token 响应失败")?;
                let expires_at = DateTime::parse_from_rfc3339(&parsed.expires_at)
                    .map(|dt| dt.with_timezone(&Utc))
                    .unwrap_or_else(|_| now + chrono::TimeDelta::minutes(50));
                let tok = parsed.token.clone();
                *guard = Some(CachedInstallationToken {
                    token: parsed.token,
                    expires_at,
                });
                Ok(tok)
            }
        }
    }
}

pub struct GithubClient {
    http: reqwest::Client,
    api_base: String,
    repo: String,
    labels: Vec<String>,
    auth: GithubAuth,
}

impl GithubClient {
    pub fn new(
        api_base: String,
        repo: String,
        labels: Vec<String>,
        auth: GithubAuth,
    ) -> Result<Self> {
        let mut builder = reqwest::Client::builder().timeout(Duration::from_secs(15));
        if let Some(proxy_url) = std::env::var("GITHUB_PROXY")
            .ok()
            .or_else(|| std::env::var("HTTPS_PROXY").ok())
            .or_else(|| std::env::var("https_proxy").ok())
            .or_else(|| std::env::var("HTTP_PROXY").ok())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
        {
            builder = builder.proxy(reqwest::Proxy::all(&proxy_url)?);
        }
        let http = builder.build()?;
        Ok(Self {
            http,
            api_base,
            repo,
            labels,
            auth,
        })
    }

    pub async fn verify_auth(&self) -> Result<()> {
        let token = self.auth.bearer_token(&self.http, &self.api_base).await?;
        anyhow::ensure!(!token.is_empty(), "empty installation/access token");
        Ok(())
    }

    pub async fn create_issue(&self, title: &str, body: &str) -> Result<CreatedIssue> {
        let token = self.auth.bearer_token(&self.http, &self.api_base).await?;
        let url = format!(
            "{}/repos/{}/issues",
            self.api_base.trim_end_matches('/'),
            self.repo
        );

        let send_once = |with_labels: bool| {
            let mut payload = serde_json::json!({
                "title": title,
                "body": body,
            });
            if with_labels && !self.labels.is_empty() {
                payload["labels"] = serde_json::json!(self.labels);
            }
            let raw = serde_json::to_vec(&payload).unwrap_or_default();
            self.http
                .post(&url)
                .header("Authorization", format!("Bearer {token}"))
                .header("Accept", "application/vnd.github+json")
                .header("X-GitHub-Api-Version", "2022-11-28")
                .header("User-Agent", USER_AGENT)
                .header("Content-Type", "application/json")
                .body(raw)
                .send()
        };

        let resp = send_once(!self.labels.is_empty())
            .await
            .context("调用 GitHub Create Issue API 失败")?;
        let status = resp.status();
        let bytes = resp.bytes().await?;

        // Fine-grained tokens without Metadata/Label write or missing repo labels can return 403/422 when `labels` is passed; retry without labels.
        if !self.labels.is_empty() && (status.as_u16() == 422 || status.as_u16() == 403) {
            let retry = send_once(false)
                .await
                .context("重试无标签 GitHub Create Issue API 失败")?;
            let retry_status = retry.status();
            let retry_bytes = retry.bytes().await?;
            if retry_status.is_success() {
                let issue: GithubIssueResponse = serde_json::from_slice(&retry_bytes)?;
                return Ok(CreatedIssue {
                    issue_number: issue.number,
                    issue_url: issue.html_url,
                });
            }
        }

        if !status.is_success() {
            let snippet = String::from_utf8_lossy(&bytes);
            bail!("GitHub API 返回 HTTP {status}: {snippet}");
        }
        let issue: GithubIssueResponse =
            serde_json::from_slice(&bytes).context("解析 GitHub Issue 响应 JSON 失败")?;
        Ok(CreatedIssue {
            issue_number: issue.number,
            issue_url: issue.html_url,
        })
    }
}
