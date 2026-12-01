use std::{collections::BTreeMap, env, time::Duration};

use anyhow::{Context, Result, ensure};
use bytes::Bytes;
use chrono::Utc;
use hmac::{Hmac, Mac};
use indicatif::ProgressBar;
use reqwest::{
    Client, Method, StatusCode, Url,
    header::{HeaderMap, HeaderName, HeaderValue},
};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use tracing::{debug, warn};

use crate::asset::{Payload, Policy, validate_key};

const EMPTY_HASH: &str = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const ATTEMPTS: usize = 3;

pub struct Config {
    pub bucket: String,
    pub region: String,
    pub access_key: String,
    pub secret_key: String,
    pub endpoint: String,
}

impl Config {
    pub fn from_env() -> Result<Self> {
        fn value(key: &str, fallback: &str) -> String {
            env::var(key)
                .ok()
                .filter(|v| !v.trim().is_empty())
                .or_else(|| env::var(fallback).ok())
                .unwrap_or_default()
                .trim()
                .to_owned()
        }
        let bucket = value("TOS_BUCKET", "TOS_BUCKET");
        let region = value("TOS_REGION", "TOS_REGION");
        let access_key = value("TOS_ACCESS_KEY", "AWS_ACCESS_KEY_ID");
        let secret_key = value("TOS_SECRET_KEY", "AWS_SECRET_ACCESS_KEY");
        let missing: Vec<_> = [
            ("TOS_BUCKET", &bucket),
            ("TOS_REGION", &region),
            ("TOS_ACCESS_KEY", &access_key),
            ("TOS_SECRET_KEY", &secret_key),
        ]
        .into_iter()
        .filter_map(|(key, value)| value.is_empty().then_some(key))
        .collect();
        ensure!(
            missing.is_empty(),
            "Missing required environment variables: {}",
            missing.join(", ")
        );
        let endpoint = env::var("TOS_ENDPOINT")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .unwrap_or_else(|| format!("tos-s3-{region}.volces.com"));
        Ok(Self {
            bucket,
            region,
            access_key,
            secret_key,
            endpoint,
        })
    }
}

pub struct S3Client {
    config: Config,
    base: Url,
    http: Client,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "PascalCase")]
struct ListPage {
    #[serde(default, rename = "Contents")]
    objects: Vec<ListedObject>,
    #[serde(default)]
    is_truncated: bool,
    next_continuation_token: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "PascalCase")]
struct ListedObject {
    key: String,
    #[serde(rename = "ETag")]
    etag: String,
    size: u64,
}

#[derive(Debug)]
pub struct RemoteObject {
    pub etag: String,
    pub size: u64,
}

// S3 percent encoding, applied to UTF-8 bytes; query components also encode '/'.
fn encode(value: &str, path: bool) -> String {
    let mut out = String::new();
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.~".contains(&byte) || (path && byte == b'/') {
            out.push(byte as char);
        } else {
            use std::fmt::Write;
            write!(out, "%{byte:02X}").unwrap();
        }
    }
    out
}

fn canonical_query(params: &[(&str, &str)]) -> String {
    let mut encoded: Vec<_> = params
        .iter()
        .map(|(k, v)| (encode(k, false), encode(v, false)))
        .collect();
    encoded.sort_unstable();
    encoded
        .into_iter()
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("&")
}

fn hmac(key: &[u8], value: &str) -> Vec<u8> {
    let mut mac = Hmac::<Sha256>::new_from_slice(key).expect("HMAC accepts any key length");
    mac.update(value.as_bytes());
    mac.finalize().into_bytes().to_vec()
}

fn sign(
    config: &Config,
    method: &str,
    url: &Url,
    payload_hash: &str,
    extra: &[(&str, &str)],
    timestamp: &str,
) -> Result<HeaderMap> {
    let host = match url.port() {
        Some(port) => format!(
            "{}:{port}",
            url.host_str().context("Missing endpoint host")?
        ),
        None => url.host_str().context("Missing endpoint host")?.to_owned(),
    };
    let mut headers = BTreeMap::from([
        ("host", host),
        ("x-amz-content-sha256", payload_hash.to_owned()),
        ("x-amz-date", timestamp.to_owned()),
    ]);
    for &(name, value) in extra {
        headers.insert(
            name,
            value.split_ascii_whitespace().collect::<Vec<_>>().join(" "),
        );
    }
    let canonical_headers = headers
        .iter()
        .map(|(k, v)| format!("{k}:{v}\n"))
        .collect::<String>();
    let signed_headers = headers.keys().copied().collect::<Vec<_>>().join(";");
    let canonical = format!(
        "{method}\n{}\n{}\n{canonical_headers}\n{signed_headers}\n{payload_hash}",
        url.path(),
        url.query().unwrap_or("")
    );
    let date = &timestamp[..8];
    let scope = format!("{date}/{}/s3/aws4_request", config.region);
    let to_sign = format!(
        "AWS4-HMAC-SHA256\n{timestamp}\n{scope}\n{}",
        hex::encode(Sha256::digest(canonical))
    );
    let key = hmac(format!("AWS4{}", config.secret_key).as_bytes(), date);
    let key = hmac(&key, &config.region);
    let key = hmac(&key, "s3");
    let key = hmac(&key, "aws4_request");
    let signature = hex::encode(hmac(&key, &to_sign));
    let mut out = HeaderMap::new();
    for (k, v) in headers {
        out.insert(
            HeaderName::from_bytes(k.as_bytes())?,
            HeaderValue::from_str(&v)?,
        );
    }
    let mut authorization = HeaderValue::from_str(&format!(
        "AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders={signed_headers}, Signature={signature}",
        config.access_key
    ))?;
    authorization.set_sensitive(true);
    out.insert("authorization", authorization);
    Ok(out)
}

impl S3Client {
    pub fn new(config: Config, jobs: usize) -> Result<Self> {
        let endpoint = config.endpoint.trim();
        let mut base = Url::parse(&if endpoint.contains("://") {
            endpoint.to_owned()
        } else {
            format!("https://{endpoint}")
        })
        .context("Invalid TOS_ENDPOINT")?;
        ensure!(
            matches!(base.scheme(), "http" | "https")
                && base.path() == "/"
                && base.query().is_none()
                && base.fragment().is_none()
                && base.username().is_empty()
                && base.password().is_none(),
            "TOS_ENDPOINT must be an HTTP(S) origin without a path or credentials"
        );
        ensure!(
            !config.bucket.is_empty()
                && config
                    .bucket
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b".-".contains(&b)),
            "Invalid TOS_BUCKET"
        );
        let host = base.host_str().context("Missing TOS endpoint hostname")?;
        if !host.starts_with(&format!("{}.", config.bucket)) {
            let host = format!("{}.{host}", config.bucket);
            base.set_host(Some(&host))
                .context("Invalid bucket endpoint")?;
        }
        let http = Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(60))
            .pool_max_idle_per_host(jobs)
            .redirect(reqwest::redirect::Policy::none())
            .build()?;
        Ok(Self { config, base, http })
    }

    pub fn bucket(&self) -> &str {
        &self.config.bucket
    }

    async fn request(
        &self,
        method: Method,
        key: &str,
        query: &[(&str, &str)],
        payload: Option<&Payload>,
        policy: Option<Policy>,
        sent: Option<&ProgressBar>,
    ) -> Result<Bytes> {
        if !key.is_empty() {
            validate_key(key)?;
        }
        let mut url = self.base.clone();
        url.set_path(&format!("/{}", encode(key, true)));
        let query = canonical_query(query);
        if !query.is_empty() {
            url.set_query(Some(&query));
        }
        let hash = payload.map_or(EMPTY_HASH, |p| p.sha256.as_str());
        let mut extra = Vec::new();
        if let Some(policy) = policy {
            extra.push(("content-type", policy.content_type));
            extra.push(("cache-control", policy.cache_control));
            if policy.gzip {
                extra.push(("content-encoding", "gzip"));
            }
        }
        for attempt in 1..=ATTEMPTS {
            let timestamp = Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
            let headers = sign(
                &self.config,
                method.as_str(),
                &url,
                hash,
                &extra,
                &timestamp,
            )?;
            let mut request = self
                .http
                .request(method.clone(), url.clone())
                .headers(headers);
            if let Some(payload) = payload {
                // Bytes slices share storage; retries do not copy the whole payload.
                let data = payload.data.clone();
                let len = data.len();
                let progress = sent.cloned();
                let chunks = futures_util::stream::unfold((data, 0), move |(data, offset)| {
                    let progress = progress.clone();
                    async move {
                        if offset == data.len() {
                            return None;
                        }
                        let end = (offset + 64 * 1024).min(data.len());
                        let chunk = data.slice(offset..end);
                        if let Some(bar) = progress {
                            bar.inc(chunk.len() as u64);
                        }
                        Some((Ok::<_, std::io::Error>(chunk), (data, end)))
                    }
                });
                request = request
                    .timeout(Duration::from_secs(15 * 60))
                    .header("content-length", len)
                    .body(reqwest::Body::wrap_stream(chunks));
            }
            let result = async {
                let response = request.send().await?;
                let status = response.status();
                let data = response.bytes().await?;
                Ok::<_, reqwest::Error>((status, data))
            }
            .await;
            let failure = match result {
                Ok((status, data)) if status.is_success() => {
                    debug!(%method, key, attempt, "S3 request completed");
                    return Ok(data);
                }
                Ok((status, data)) => {
                    let message = String::from_utf8_lossy(&data[..data.len().min(400)]);
                    let err = anyhow::anyhow!("S3 {method} {key} failed ({status}): {message}");
                    if status != StatusCode::TOO_MANY_REQUESTS && !status.is_server_error() {
                        return Err(err);
                    }
                    err
                }
                Err(err) => {
                    let retry =
                        err.is_connect() || err.is_timeout() || err.is_body() || err.is_request();
                    let err =
                        anyhow::Error::new(err.without_url()).context(format!("S3 {method} {key}"));
                    if !retry {
                        return Err(err);
                    }
                    err
                }
            };
            if attempt == ATTEMPTS {
                return Err(failure);
            }
            let delay = Duration::from_millis(500 * (1 << (attempt - 1)));
            warn!(%method, key, attempt, retry_ms = delay.as_millis(), error = %failure, "Retrying S3 request");
            tokio::time::sleep(delay).await;
        }
        unreachable!()
    }

    pub async fn put(
        &self,
        key: &str,
        payload: &Payload,
        policy: Policy,
        sent: &ProgressBar,
    ) -> Result<()> {
        self.request(
            Method::PUT,
            key,
            &[],
            Some(payload),
            Some(policy),
            Some(sent),
        )
        .await?;
        Ok(())
    }

    pub async fn delete(&self, key: &str) -> Result<()> {
        self.request(Method::DELETE, key, &[], None, None, None)
            .await?;
        Ok(())
    }

    pub async fn list(
        &self,
        prefix: &str,
        progress: &ProgressBar,
    ) -> Result<BTreeMap<String, RemoteObject>> {
        let mut objects = BTreeMap::new();
        let mut token: Option<String> = None;
        loop {
            let mut params = vec![("list-type", "2"), ("max-keys", "1000"), ("prefix", prefix)];
            if let Some(ref token) = token {
                params.push(("continuation-token", token));
            }
            let data = self
                .request(Method::GET, "", &params, None, None, None)
                .await?;
            let page: ListPage = quick_xml::de::from_reader(data.as_ref())
                .context("Parse ListObjectsV2 response")?;
            progress.inc(page.objects.len() as u64);
            progress.set_message(format!(
                "Listing remote objects · {} found · {prefix}",
                progress.position()
            ));
            for item in page.objects {
                objects.insert(
                    item.key,
                    RemoteObject {
                        etag: item.etag.trim_matches('"').to_owned(),
                        size: item.size,
                    },
                );
            }
            if !page.is_truncated {
                break;
            }
            let next = page
                .next_continuation_token
                .filter(|v| !v.is_empty())
                .context("Truncated ListObjectsV2 page has no continuation token")?;
            ensure!(
                token.as_ref() != Some(&next),
                "ListObjectsV2 repeated its continuation token"
            );
            token = Some(next);
        }
        Ok(objects)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aws_published_signature_vector() {
        // https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html
        let config = Config {
            bucket: "examplebucket".into(),
            region: "us-east-1".into(),
            access_key: "AKIAIOSFODNN7EXAMPLE".into(),
            secret_key: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY".into(),
            endpoint: String::new(),
        };
        let headers = sign(
            &config,
            "GET",
            &Url::parse("https://examplebucket.s3.amazonaws.com/test.txt").unwrap(),
            EMPTY_HASH,
            &[("range", "bytes=0-9")],
            "20130524T000000Z",
        )
        .unwrap();
        assert!(headers["authorization"].to_str().unwrap().ends_with(
            "Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41"
        ));
    }

    #[test]
    fn encoding_and_xml_namespace() {
        assert_eq!(
            encode("blobs/汉字 +%.bin", true),
            "blobs/%E6%B1%89%E5%AD%97%20%2B%25.bin"
        );
        assert_eq!(
            canonical_query(&[("prefix", "a/b"), ("continuation-token", "a+/=")]),
            "continuation-token=a%2B%2F%3D&prefix=a%2Fb"
        );
        let page: ListPage = quick_xml::de::from_str(r#"<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><IsTruncated>true</IsTruncated><Contents><Key>汉字&amp;x</Key><ETag>&quot;abc&quot;</ETag><Size>12</Size></Contents><NextContinuationToken>a+/=</NextContinuationToken></ListBucketResult>"#).unwrap();
        assert!(page.is_truncated);
        assert_eq!(page.objects[0].key, "汉字&x");
        assert_eq!(page.objects[0].etag, "\"abc\"");
        assert_eq!(page.next_continuation_token.as_deref(), Some("a+/="));
        let mut url = Url::parse("https://example.com").unwrap();
        url.set_path(&format!("/{}", encode("a/汉字 +%.bin", true)));
        assert_eq!(url.path(), "/a/%E6%B1%89%E5%AD%97%20%2B%25.bin");
    }
}
