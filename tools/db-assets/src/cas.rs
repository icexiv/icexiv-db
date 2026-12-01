use std::{
    fs::{self, File},
    io::{BufReader, Read},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};

use anyhow::{Context, Result, bail};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

static TMP_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub schema_version: u32,
    pub game_version: String,
    pub updated_at: String,
    pub vfs_root: String,
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

pub fn sha256_file(path: &Path) -> Result<String> {
    let file = File::open(path).with_context(|| format!("open {}", path.display()))?;
    let mut reader = BufReader::with_capacity(64 * 1024, file);
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = reader
            .read(&mut buf)
            .with_context(|| format!("read {}", path.display()))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex::encode(hasher.finalize()))
}

pub fn is_valid_sha256(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

pub fn blob_path(assets_dir: &Path, sha: &str) -> PathBuf {
    assets_dir.join("blobs").join(&sha[..2]).join(sha)
}

pub fn index_node_path(assets_dir: &Path, sha: &str) -> PathBuf {
    assets_dir
        .join("index")
        .join(&sha[..2])
        .join(format!("{sha}.json"))
}

pub fn manifest_path(assets_dir: &Path) -> PathBuf {
    assets_dir.join("manifest.json")
}

/// Atomically write `bytes` to `dest` using a race-free unique sibling temp file and rename.
pub fn write_atomic(dest: &Path, bytes: &[u8]) -> Result<()> {
    let parent = dest.parent().ok_or_else(|| {
        anyhow::anyhow!("destination has no parent directory: {}", dest.display())
    })?;
    fs::create_dir_all(parent).with_context(|| format!("create dir {}", parent.display()))?;

    let name = dest.file_name().and_then(|n| n.to_str()).unwrap_or("asset");
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = parent.join(format!(".tmp.{name}.{}.{seq}", std::process::id()));

    if let Err(err) = fs::write(&tmp, bytes) {
        let _ = fs::remove_file(&tmp);
        return Err(err).with_context(|| format!("write temp {}", tmp.display()));
    }
    if let Err(err) = fs::rename(&tmp, dest) {
        let _ = fs::remove_file(&tmp);
        return Err(err).with_context(|| format!("rename {} -> {}", tmp.display(), dest.display()));
    }
    Ok(())
}

/// Write a content-addressed blob into `blobs/<xx>/<sha256>`.
/// Returns `(sha256, wrote_new)`.
pub fn put_blob(assets_dir: &Path, bytes: &[u8]) -> Result<(String, bool)> {
    let sha = sha256_hex(bytes);
    let dest = blob_path(assets_dir, &sha);
    if dest.is_file() {
        return Ok((sha, false));
    }
    write_atomic(&dest, bytes)?;
    Ok((sha, true))
}

/// Write a content-addressed B+Tree node into `index/<xx>/<sha256>.json`.
/// Returns `(sha256, wrote_new)`.
pub fn put_index_node(assets_dir: &Path, bytes: &[u8]) -> Result<(String, bool)> {
    let sha = sha256_hex(bytes);
    let dest = index_node_path(assets_dir, &sha);
    if dest.is_file() {
        return Ok((sha, false));
    }
    write_atomic(&dest, bytes)?;
    Ok((sha, true))
}

impl Manifest {
    pub fn load(assets_dir: &Path) -> Result<Self> {
        let path = manifest_path(assets_dir);
        let raw = fs::read(&path).with_context(|| format!("read {}", path.display()))?;
        let manifest: Self =
            serde_json::from_slice(&raw).with_context(|| format!("parse {}", path.display()))?;
        manifest.validate()?;
        Ok(manifest)
    }

    pub fn load_optional(assets_dir: &Path) -> Result<Option<Self>> {
        let path = manifest_path(assets_dir);
        if !path.is_file() {
            return Ok(None);
        }
        Self::load(assets_dir).map(Some)
    }

    pub fn validate(&self) -> Result<()> {
        if self.schema_version != 1 {
            bail!(
                "unsupported manifest schemaVersion {} (expected 1)",
                self.schema_version
            );
        }
        if self.game_version.trim().is_empty() {
            bail!("manifest gameVersion is empty");
        }
        if !is_utc_iso8601(&self.updated_at) {
            bail!(
                "manifest updatedAt {:?} is not UTC ISO-8601 (YYYY-MM-DDTHH:MM:SSZ)",
                self.updated_at
            );
        }
        if !is_valid_sha256(&self.vfs_root) {
            bail!(
                "manifest vfsRoot {:?} is not a valid SHA-256 hex digest",
                self.vfs_root
            );
        }
        Ok(())
    }

    /// Update `manifest.json`, preserving `updatedAt` when both `vfsRoot` and `gameVersion` match.
    /// Returns `(manifest, changed)`.
    pub fn write_updated(
        assets_dir: &Path,
        game_version: String,
        vfs_root: String,
    ) -> Result<(Self, bool)> {
        if let Some(existing) = Self::load_optional(assets_dir)?
            && existing.schema_version == 1
            && existing.game_version == game_version
            && existing.vfs_root == vfs_root
        {
            return Ok((existing, false));
        }

        let manifest = Self {
            schema_version: 1,
            game_version,
            updated_at: Utc::now().format("%Y-%m-%dT%H:%M:%SZ").to_string(),
            vfs_root,
        };
        manifest.validate()?;
        let mut json = serde_json::to_vec_pretty(&manifest)?;
        json.push(b'\n');
        write_atomic(&manifest_path(assets_dir), &json)?;
        Ok((manifest, true))
    }
}

fn is_utc_iso8601(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 20
        && b[4] == b'-'
        && b[7] == b'-'
        && b[10] == b'T'
        && b[13] == b':'
        && b[16] == b':'
        && b[19] == b'Z'
        && [0, 1, 2, 3, 5, 6, 8, 9, 11, 12, 14, 15, 17, 18]
            .into_iter()
            .all(|i| b[i].is_ascii_digit())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn manifest_preserves_updated_at_when_unchanged() {
        let dir = tempdir().unwrap();
        let root_a = sha256_hex(b"root-a");
        let root_b = sha256_hex(b"root-b");

        let (m1, changed1) =
            Manifest::write_updated(dir.path(), "2026.01.01.0000.0000".into(), root_a.clone())
                .unwrap();
        assert!(changed1);

        // Manually backdate updatedAt to confirm preservation on no-op update.
        let fixed = Manifest {
            updated_at: "2025-01-02T03:04:05Z".into(),
            ..m1
        };
        write_atomic(
            &manifest_path(dir.path()),
            &serde_json::to_vec_pretty(&fixed).unwrap(),
        )
        .unwrap();

        let (m2, changed2) =
            Manifest::write_updated(dir.path(), "2026.01.01.0000.0000".into(), root_a).unwrap();
        assert!(!changed2);
        assert_eq!(m2.updated_at, "2025-01-02T03:04:05Z");

        let (m3, changed3) =
            Manifest::write_updated(dir.path(), "2026.01.01.0000.0000".into(), root_b).unwrap();
        assert!(changed3);
        assert_ne!(m3.updated_at, "2025-01-02T03:04:05Z");
    }
}
