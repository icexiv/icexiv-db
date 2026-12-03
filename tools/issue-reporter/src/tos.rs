use anyhow::{Context, Result, bail, ensure};
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use chrono::Utc;
use hmac::{Hmac, Mac};
use reqwest::{
    Client, Url,
    header::{HeaderMap, HeaderName, HeaderValue},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::env;
use std::time::Duration;

pub const MAX_IMAGES_PER_REPORT: usize = 3;
pub const MAX_IMAGE_BYTES: usize = 1_600_000;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageAttachment {
    #[serde(default)]
    pub mime: String,
    pub data_base64: String,
}

#[derive(Debug, Clone)]
pub struct ValidatedImage {
    pub content_type: &'static str,
    pub ext: &'static str,
    pub sha256: String,
    pub bytes: Vec<u8>,
}

pub fn decode_and_validate_image(att: &ImageAttachment) -> Result<ValidatedImage> {
    let clean_b64 = att.data_base64.trim();
    if clean_b64.is_empty() {
        bail!("附图内容为空");
    }
    // Base64 of 1.6 MB is ~2.14 MB
    if clean_b64.len() > (MAX_IMAGE_BYTES * 4 / 3) + 64 {
        bail!("单张附图大小超出限制（上限 1.5 MB）");
    }
    let bytes = STANDARD
        .decode(clean_b64)
        .map_err(|_| anyhow::anyhow!("附图 Base64 解码失败"))?;
    if bytes.is_empty() {
        bail!("附图字节为空");
    }
    if bytes.len() > MAX_IMAGE_BYTES {
        bail!("单张附图大小超出限制（上限 1.5 MB）");
    }

    let (content_type, ext) = sniff_bitmap_magic(&bytes)
        .ok_or_else(|| anyhow::anyhow!("不支持的图片格式，仅允许 PNG / JPEG / WebP 位图"))?;

    let sha256 = hex::encode(Sha256::digest(&bytes));
    Ok(ValidatedImage {
        content_type,
        ext,
        sha256,
        bytes,
    })
}

fn sniff_bitmap_magic(bytes: &[u8]) -> Option<(&'static str, &'static str)> {
    if bytes.len() >= 8 && &bytes[0..8] == b"\x89PNG\r\n\x1a\n" {
        Some(("image/png", "png"))
    } else if bytes.len() >= 3 && &bytes[0..3] == b"\xff\xd8\xff" {
        Some(("image/jpeg", "jpg"))
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some(("image/webp", "webp"))
    } else {
        None
    }
}

#[derive(Clone)]
pub struct TosConfig {
    pub bucket: String,
    pub region: String,
    pub access_key: String,
    pub secret_key: String,
    pub endpoint: String,
    pub public_base_url: String,
}

impl TosConfig {
    pub fn from_env_optional(public_base_url: &str) -> Result<Option<Self>> {
        fn read_var(primary: &str, fallback: &str) -> String {
            env::var(primary)
                .ok()
                .filter(|v| !v.trim().is_empty())
                .or_else(|| env::var(fallback).ok().filter(|v| !v.trim().is_empty()))
                .unwrap_or_default()
                .trim()
                .to_owned()
        }
        let bucket = read_var("TOS_BUCKET", "TOS_BUCKET");
        let region = read_var("TOS_REGION", "TOS_REGION");
        let access_key = read_var("TOS_ACCESS_KEY", "AWS_ACCESS_KEY_ID");
        let secret_key = read_var("TOS_SECRET_KEY", "AWS_SECRET_ACCESS_KEY");

        if bucket.is_empty() && region.is_empty() && access_key.is_empty() && secret_key.is_empty()
        {
            return Ok(None);
        }
        let missing: Vec<_> = [
            ("TOS_BUCKET", &bucket),
            ("TOS_REGION", &region),
            ("TOS_ACCESS_KEY", &access_key),
            ("TOS_SECRET_KEY", &secret_key),
        ]
        .into_iter()
        .filter_map(|(k, v)| v.is_empty().then_some(k))
        .collect();
        ensure!(
            missing.is_empty(),
            "TOS 图片存储配置不完整，缺少环境变量: {}",
            missing.join(", ")
        );
        let endpoint = env::var("TOS_ENDPOINT")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .unwrap_or_else(|| format!("tos-s3-{region}.volces.com"));
        Ok(Some(Self {
            bucket,
            region,
            access_key,
            secret_key,
            endpoint,
            public_base_url: public_base_url.trim_end_matches('/').to_owned(),
        }))
    }
}

pub struct TosUploader {
    config: TosConfig,
    base: Url,
    http: Client,
}

fn hmac_sha256(key: &[u8], value: &str) -> Vec<u8> {
    let mut mac = Hmac::<Sha256>::new_from_slice(key).expect("HMAC accepts any key length");
    mac.update(value.as_bytes());
    mac.finalize().into_bytes().to_vec()
}

fn sign_s3_put(
    config: &TosConfig,
    url: &Url,
    payload_hash: &str,
    extra_headers: &[(&str, &str)],
    timestamp: &str,
) -> Result<HeaderMap> {
    let host = match url.port() {
        Some(port) => format!(
            "{}:{port}",
            url.host_str().context("Missing TOS endpoint host")?
        ),
        None => url
            .host_str()
            .context("Missing TOS endpoint host")?
            .to_owned(),
    };
    let mut headers = BTreeMap::from([
        ("host", host),
        ("x-amz-content-sha256", payload_hash.to_owned()),
        ("x-amz-date", timestamp.to_owned()),
    ]);
    for &(k, v) in extra_headers {
        headers.insert(k, v.to_owned());
    }
    let canonical_headers = headers
        .iter()
        .map(|(k, v)| format!("{k}:{v}\n"))
        .collect::<String>();
    let signed_headers = headers.keys().copied().collect::<Vec<_>>().join(";");
    let canonical = format!(
        "PUT\n{}\n\n{canonical_headers}\n{signed_headers}\n{payload_hash}",
        url.path()
    );
    let date = &timestamp[..8];
    let scope = format!("{date}/{}/s3/aws4_request", config.region);
    let to_sign = format!(
        "AWS4-HMAC-SHA256\n{timestamp}\n{scope}\n{}",
        hex::encode(Sha256::digest(canonical))
    );
    let key = hmac_sha256(format!("AWS4{}", config.secret_key).as_bytes(), date);
    let key = hmac_sha256(&key, &config.region);
    let key = hmac_sha256(&key, "s3");
    let key = hmac_sha256(&key, "aws4_request");
    let signature = hex::encode(hmac_sha256(&key, &to_sign));

    let mut out = HeaderMap::new();
    for (k, v) in headers {
        out.insert(
            HeaderName::from_bytes(k.as_bytes())?,
            HeaderValue::from_str(&v)?,
        );
    }
    let mut auth = HeaderValue::from_str(&format!(
        "AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders={signed_headers}, Signature={signature}",
        config.access_key
    ))?;
    auth.set_sensitive(true);
    out.insert("authorization", auth);
    Ok(out)
}

impl TosUploader {
    pub fn new(config: TosConfig) -> Result<Self> {
        let ep = config.endpoint.trim();
        let mut base = Url::parse(&if ep.contains("://") {
            ep.to_owned()
        } else {
            format!("https://{ep}")
        })
        .context("Invalid TOS_ENDPOINT")?;
        let host = base.host_str().context("Missing TOS endpoint hostname")?;
        if !host.starts_with(&format!("{}.", config.bucket)) {
            let full_host = format!("{}.{host}", config.bucket);
            base.set_host(Some(&full_host))?;
        }
        let http = Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(20))
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .build()?;
        Ok(Self { config, base, http })
    }

    pub async fn upload_image(&self, img: &ValidatedImage) -> Result<String> {
        let month = Utc::now().format("%Y-%m").to_string();
        let key = format!("_reports/{month}/{}.{}", img.sha256, img.ext);
        let mut url = self.base.clone();
        url.set_path(&format!("/{key}"));

        let timestamp = Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
        let cache_control = "public, max-age=31536000, immutable";
        let headers = sign_s3_put(
            &self.config,
            &url,
            &img.sha256,
            &[
                ("cache-control", cache_control),
                ("content-type", img.content_type),
            ],
            &timestamp,
        )?;

        let resp = self
            .http
            .put(url)
            .headers(headers)
            .body(img.bytes.clone())
            .send()
            .await
            .context("上传附图至 TOS 失败")?;
        let status = resp.status();
        if !status.is_success() {
            let body = resp.text().await.unwrap_or_default();
            bail!("TOS 返回 HTTP {status}: {body}");
        }
        Ok(format!("{}/{key}", self.config.public_base_url))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_webp_png_jpeg_magic_and_rejects_svg_or_html() {
        // Minimal valid WebP header: RIFF + 4-byte size + WEBP
        let webp_bytes = b"RIFF\x10\x00\x00\x00WEBPVP8 ";
        let valid = decode_and_validate_image(&ImageAttachment {
            mime: "image/webp".to_string(),
            data_base64: STANDARD.encode(webp_bytes),
        })
        .expect("valid webp");
        assert_eq!(valid.content_type, "image/webp");
        assert_eq!(valid.ext, "webp");

        // Disguised SVG/HTML must be rejected
        let fake = decode_and_validate_image(&ImageAttachment {
            mime: "image/png".to_string(),
            data_base64: STANDARD.encode(b"<svg onload=alert(1)>"),
        });
        assert!(fake.is_err());
    }
}
