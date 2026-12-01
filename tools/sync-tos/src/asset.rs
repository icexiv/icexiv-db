use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    fs,
    io::Write,
    path::{Component, Path, PathBuf},
};

use anyhow::{Context, Result, bail, ensure};
use bytes::Bytes;
use flate2::{Compression, GzBuilder};
use md5::Md5;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use walkdir::WalkDir;

use crate::args::Args;

const IMMUTABLE_CACHE: &str = "public, max-age=31536000, immutable";
const MEDIA_CACHE: &str = "public, max-age=604800";
const MANIFEST_CACHE: &str = "public, max-age=300";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Policy {
    pub gzip: bool,
    pub content_type: &'static str,
    pub cache_control: &'static str,
    pub immutable: bool,
}

impl Policy {
    pub fn classify(key: &str, gzip_prefixes: &[String]) -> Self {
        let blob = key.starts_with("blobs/");
        let json = key.ends_with(".json");
        let manifest = key == "manifest.json";
        let immutable = blob || (key.starts_with("index/") && json);
        Self {
            gzip: gzip_prefixes.iter().any(|p| key.starts_with(p)),
            content_type: if blob {
                "application/octet-stream"
            } else if json {
                "application/json; charset=utf-8"
            } else if key.ends_with(".webp") {
                "image/webp"
            } else if key.ends_with(".mp3") {
                "audio/mpeg"
            } else {
                "application/octet-stream"
            },
            cache_control: if immutable {
                IMMUTABLE_CACHE
            } else if manifest {
                MANIFEST_CACHE
            } else {
                MEDIA_CACHE
            },
            immutable,
        }
    }

    pub fn raw_put() -> Self {
        Self {
            gzip: false,
            content_type: "application/octet-stream",
            cache_control: "no-store",
            immutable: false,
        }
    }
}

#[derive(Clone, Debug)]
pub struct Asset {
    pub key: String,
    pub path: PathBuf,
}

pub struct Payload {
    pub data: Bytes,
    pub raw_len: u64,
    pub md5: String,
    pub sha256: String,
}

pub fn prepare(path: &Path, gzip: bool) -> Result<Payload> {
    let raw = fs::read(path).with_context(|| format!("Read {}", path.display()))?;
    let raw_len = raw.len() as u64;
    let data = if gzip {
        let mut encoder = GzBuilder::new()
            .mtime(0)
            .write(Vec::new(), Compression::new(6));
        encoder.write_all(&raw)?;
        encoder.finish()?
    } else {
        raw
    };
    Ok(Payload {
        md5: hex::encode(Md5::digest(&data)),
        sha256: hex::encode(Sha256::digest(&data)),
        data: data.into(),
        raw_len,
    })
}

pub fn validate_key(key: &str) -> Result<()> {
    ensure!(
        !key.is_empty() && !key.starts_with('/'),
        "Object key must be nonempty and relative"
    );
    ensure!(
        !key.contains('\\')
            && !key
                .split('/')
                .any(|s| s == "." || s == ".." || s.is_empty()),
        "Object key contains an empty, dot, or backslash component: {key}"
    );
    Ok(())
}

pub fn collect(args: &Args) -> Result<Vec<Asset>> {
    ensure!(
        args.assets_dir.is_dir(),
        "Assets directory not found: {}",
        args.assets_dir.display()
    );
    let mut files = BTreeMap::new();
    if !args.only.is_empty() {
        let root = args.assets_dir.canonicalize()?;
        for key in &args.only {
            validate_key(key)?;
            let path = root
                .join(key)
                .canonicalize()
                .with_context(|| format!("Find asset {key}"))?;
            ensure!(
                path.starts_with(&root) && path.is_file(),
                "Asset is not a file inside the assets directory: {key}"
            );
            files.insert(key.clone(), path);
        }
    } else {
        for kind in &args.kinds {
            let base = args.assets_dir.join(kind.prefix());
            if !base.exists() {
                continue;
            }
            for entry in WalkDir::new(&base).follow_links(false) {
                let entry = entry.with_context(|| format!("Scan {}", base.display()))?;
                ensure!(
                    !entry.file_type().is_symlink(),
                    "Symlink in assets: {}",
                    entry.path().display()
                );
                if !entry.file_type().is_file() {
                    continue;
                }
                let key = entry
                    .path()
                    .strip_prefix(&args.assets_dir)?
                    .components()
                    .map(|part| match part {
                        Component::Normal(s) => s.to_str().context("Non-UTF-8 asset path"),
                        _ => bail!("Invalid asset path"),
                    })
                    .collect::<Result<Vec<_>>>()?
                    .join("/");
                validate_key(&key)?;
                files.insert(key, entry.into_path());
            }
        }
    }
    Ok(files
        .into_iter()
        .take(args.limit.unwrap_or(usize::MAX))
        .map(|(key, path)| Asset { key, path })
        .collect())
}

/// Avoid serial 1000-object pages for large CAS directories. List only local shards;
/// objects in other shards cannot affect this sync and need no inventory.
pub fn listing_prefixes(files: &[Asset], remote_prefix: &str, jobs: usize) -> Vec<String> {
    let mut groups: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
    for file in files {
        let kind = file.key.split('/').next().unwrap();
        groups.entry(kind).or_default().push(&file.key);
    }
    let mut prefixes = BTreeSet::new();
    for (kind, keys) in groups {
        if !keys.iter().any(|k| k.contains('/')) {
            for key in keys {
                prefixes.insert(format!("{remote_prefix}{key}"));
            }
            continue;
        }
        let shards: Option<BTreeSet<_>> = keys
            .iter()
            .map(|key| {
                let shard = key.split('/').nth(1)?;
                (shard.len() == 2 && shard.bytes().all(|b| b.is_ascii_hexdigit())).then_some(shard)
            })
            .collect();
        if matches!(kind, "blobs" | "index")
            && keys.len() > 1000
            && let Some(shards) = shards
            // Estimate request rounds from local inventory. Small, widely scattered
            // samples should not turn two listing pages into 256 shard requests.
            && shards.len().div_ceil(jobs.max(1)) < keys.len().div_ceil(1000)
        {
            for shard in shards {
                prefixes.insert(format!("{remote_prefix}{kind}/{shard}/"));
            }
        } else {
            prefixes.insert(format!("{remote_prefix}{kind}/"));
        }
    }
    prefixes.into_iter().collect()
}

#[derive(Deserialize)]
#[serde(tag = "kind")]
enum IndexNode {
    #[serde(rename = "leaf")]
    Leaf,
    #[serde(rename = "node")]
    Node { children: Vec<String> },
}

/// Each batch is a publication barrier: blobs, index levels bottom-up, static media.
/// This also handles trees deeper than two levels and does not depend on a release file.
pub fn upload_batches(files: Vec<Asset>) -> Result<Vec<(String, Vec<Asset>)>> {
    let mut children = HashMap::new();
    for file in &files {
        if file.key.starts_with("index/") && file.key.ends_with(".json") {
            let node: IndexNode = serde_json::from_slice(&fs::read(&file.path)?)
                .with_context(|| format!("Parse index node {}", file.key))?;
            let refs = match node {
                IndexNode::Leaf => Vec::new(),
                IndexNode::Node { children } => children
                    .into_iter()
                    .map(|sha| {
                        ensure!(
                            sha.len() == 64 && sha.bytes().all(|b| b.is_ascii_hexdigit()),
                            "Invalid index child hash: {sha}"
                        );
                        Ok(format!("index/{}/{sha}.json", &sha[..2]))
                    })
                    .collect::<Result<Vec<_>>>()?,
            };
            children.insert(file.key.clone(), refs);
        }
    }
    fn depth<'a>(
        key: &'a str,
        children: &'a HashMap<String, Vec<String>>,
        depths: &mut HashMap<&'a str, usize>,
        visiting: &mut HashSet<&'a str>,
    ) -> Result<usize> {
        if let Some(&d) = depths.get(key) {
            return Ok(d);
        }
        ensure!(visiting.len() < 64, "Index tree exceeds 64 levels");
        ensure!(visiting.insert(key), "Cycle in index tree at {key}");
        let mut d = 0;
        if let Some(refs) = children.get(key) {
            for child in refs {
                if children.contains_key(child) {
                    d = d.max(depth(child, children, depths, visiting)? + 1);
                }
            }
        }
        visiting.remove(key);
        depths.insert(key, d);
        Ok(d)
    }
    let mut depths = HashMap::new();
    for key in children.keys() {
        depth(key, &children, &mut depths, &mut HashSet::new())?;
    }
    let mut batches: BTreeMap<usize, Vec<Asset>> = BTreeMap::new();
    for file in files {
        let phase = if file.key == "manifest.json" {
            usize::MAX
        } else if file.key.starts_with("blobs/") {
            0
        } else if file.key.starts_with("index/") {
            1 + depths.get(file.key.as_str()).copied().unwrap_or(0)
        } else {
            usize::MAX - 1
        };
        batches.entry(phase).or_default().push(file);
    }
    Ok(batches
        .into_iter()
        .map(|(phase, files)| {
            let name = match phase {
                0 => "blobs".to_owned(),
                p if p == usize::MAX - 1 => "media".to_owned(),
                usize::MAX => "manifest".to_owned(),
                _ => format!("index level {}", phase - 1),
            };
            (name, files)
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use clap::Parser;
    use std::io::Read;

    #[test]
    fn cache_and_encoding_contract() {
        let args = Args::parse_from(["sync-tos"]);
        for key in ["blobs/ab/hash", "index/ab/hash.json"] {
            let policy = Policy::classify(key, &args.gzip_prefixes());
            assert!(policy.gzip && policy.immutable);
            assert_eq!(policy.cache_control, IMMUTABLE_CACHE);
        }
        let mp = Policy::classify("manifest.json", &args.gzip_prefixes());
        assert!(mp.gzip && !mp.immutable);
        assert_eq!(mp.cache_control, MANIFEST_CACHE);
        assert_eq!(mp.content_type, "application/json; charset=utf-8");
        for (key, mime) in [
            ("icons/1.webp", "image/webp"),
            ("portraits/1.webp", "image/webp"),
            ("orchestrion/1.mp3", "audio/mpeg"),
        ] {
            let policy = Policy::classify(key, &args.gzip_prefixes());
            assert!(!policy.gzip && !policy.immutable);
            assert_eq!(policy.cache_control, MEDIA_CACHE);
            assert_eq!(policy.content_type, mime);
        }
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("blob");
        fs::write(&path, b"deterministic payload").unwrap();
        let a = prepare(&path, true).unwrap();
        let b = prepare(&path, true).unwrap();
        assert_eq!(a.data, b.data);
        assert_eq!(&a.data[4..8], &[0; 4]);
        let mut decoded = Vec::new();
        flate2::read::GzDecoder::new(a.data.as_ref())
            .read_to_end(&mut decoded)
            .unwrap();
        assert_eq!(decoded, b"deterministic payload");
        assert_eq!(a.raw_len, decoded.len() as u64);
        assert_eq!(a.md5, hex::encode(Md5::digest(&a.data)));
        assert!(!Policy::classify("blobs/ab/hash", &[]).gzip);
    }

    #[test]
    fn list_shards_without_listing_unrelated_remote_directories() {
        let files: Vec<_> = (0..2001)
            .map(|i| Asset {
                key: format!("blobs/{:02x}/{i}", i % 4),
                path: PathBuf::new(),
            })
            .collect();
        assert_eq!(
            listing_prefixes(&files, "v1/", 16),
            [
                "v1/blobs/00/",
                "v1/blobs/01/",
                "v1/blobs/02/",
                "v1/blobs/03/"
            ]
        );
        assert_eq!(listing_prefixes(&files[..10], "", 16), ["blobs/"]);
        assert_eq!(listing_prefixes(&files, "", 1), ["blobs/"]);
        let scattered: Vec<_> = (0..1001)
            .map(|i| Asset {
                key: format!("blobs/{:02x}/{i}", i % 256),
                path: PathBuf::new(),
            })
            .collect();
        assert_eq!(listing_prefixes(&scattered, "", 16), ["blobs/"]);
    }

    #[test]
    fn cli_rejects_ambiguous_and_unbounded_inputs() {
        for args in [
            vec!["--jobs", "0"],
            vec!["--limit", "-1"],
            vec!["--put", "file", "key", "--delete", "key"],
            vec!["--only", "a", "--limit", "1"],
            vec!["--no-gzip", "--gzip-prefix", "blobs/"],
        ] {
            assert!(Args::try_parse_from(std::iter::once("sync-tos").chain(args)).is_err());
        }
        for key in ["../escape", "a/../escape", "/absolute", "a\\b", "a//b"] {
            assert!(validate_key(key).is_err());
        }
    }

    #[test]
    fn cyclic_index_is_rejected_before_any_upload() {
        let tmp = tempfile::tempdir().unwrap();
        let sha = "a".repeat(64);
        let path = tmp.path().join("node.json");
        fs::write(
            &path,
            serde_json::json!({"kind":"node", "children":[sha]}).to_string(),
        )
        .unwrap();
        let error = upload_batches(vec![Asset {
            key: format!("index/aa/{sha}.json"),
            path,
        }])
        .unwrap_err();
        assert!(error.to_string().contains("Cycle"));
    }
}
