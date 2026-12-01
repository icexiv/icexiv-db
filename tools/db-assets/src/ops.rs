use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering},
    },
};

use anyhow::{Context, Result, bail};
use walkdir::WalkDir;

use crate::{
    btree,
    cas::{self, Manifest},
    ui::Ui,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerifyReport {
    pub nodes: usize,
    pub leaves: usize,
    pub depth: usize,
    pub entries: usize,
    pub unique_blobs: usize,
    pub bytes_verified: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GcReport {
    pub removed_nodes: usize,
    pub removed_blobs: usize,
    pub reclaimed_bytes: u64,
}

pub fn verify(
    assets_dir: &Path,
    verify_blobs: bool,
    jobs: usize,
    cancel: &AtomicBool,
    ui: &Ui,
) -> Result<VerifyReport> {
    let manifest = Manifest::load(assets_dir)?;

    let index_stage = ui.stage("index", None, 0);
    index_stage.set_detail("verifying CoW B+Tree");
    let tree = btree::verify_tree(assets_dir, &manifest.vfs_root)?;
    index_stage.finish(format!(
        "{} nodes · {} paths · depth {}",
        tree.nodes, tree.entries, tree.depth
    ));

    let mut blobs: Vec<String> = tree.reachable_blobs.into_iter().collect();
    blobs.sort();
    let unique_blobs = blobs.len();

    let bytes_verified = if verify_blobs {
        verify_blobs_parallel(assets_dir, &blobs, jobs, cancel, ui)?
    } else {
        let stage = ui.stage("blobs", Some(unique_blobs as u64), 0);
        let mut missing = Vec::new();
        for sha in &blobs {
            if cancel.load(Ordering::Relaxed) {
                stage.cancel();
                bail!("Verification interrupted");
            }
            if !cas::blob_path(assets_dir, sha).is_file() {
                missing.push(sha.clone());
            }
            stage.inc(1);
        }
        if !missing.is_empty() {
            stage.cancel();
            bail!(
                "{} reachable blobs are missing (first: {})",
                missing.len(),
                missing[0]
            );
        }
        stage.finish(format!("{unique_blobs} files present"));
        0
    };

    tracing::info!(
        game_version = %manifest.game_version,
        vfs_root = %manifest.vfs_root,
        nodes = tree.nodes,
        leaves = tree.leaves,
        depth = tree.depth,
        entries = tree.entries,
        unique_blobs,
        verify_blobs,
        bytes_verified,
        "verification passed"
    );

    Ok(VerifyReport {
        nodes: tree.nodes,
        leaves: tree.leaves,
        depth: tree.depth,
        entries: tree.entries,
        unique_blobs,
        bytes_verified,
    })
}

fn verify_blobs_parallel(
    assets_dir: &Path,
    blobs: &[String],
    jobs: usize,
    cancel: &AtomicBool,
    ui: &Ui,
) -> Result<u64> {
    let stage = ui.stage("blobs", Some(blobs.len() as u64), jobs);
    let next = AtomicUsize::new(0);
    let bytes = AtomicU64::new(0);
    let first_err: Mutex<Option<anyhow::Error>> = Mutex::new(None);
    let worker_count = jobs.min(blobs.len().max(1));

    std::thread::scope(|scope| {
        for _ in 0..worker_count {
            let stage = stage.clone();
            let next = &next;
            let bytes = &bytes;
            let first_err = &first_err;
            scope.spawn(move || {
                loop {
                    if cancel.load(Ordering::Relaxed)
                        || first_err
                            .lock()
                            .unwrap_or_else(|e| e.into_inner())
                            .is_some()
                    {
                        break;
                    }
                    let idx = next.fetch_add(1, Ordering::Relaxed);
                    let Some(sha) = blobs.get(idx) else {
                        break;
                    };
                    let _guard =
                        stage.track(format!("sha256  blobs/{}/{}…", &sha[..2], &sha[..12]));
                    let path = cas::blob_path(assets_dir, sha);
                    let res = (|| -> Result<u64> {
                        let meta = fs::metadata(&path).with_context(|| {
                            format!("missing reachable blob {}", path.display())
                        })?;
                        if !meta.is_file() {
                            bail!("blob path is not a regular file: {}", path.display());
                        }
                        let actual = cas::sha256_file(&path)?;
                        if actual != *sha {
                            bail!(
                                "blob SHA-256 mismatch for {}: expected {sha}, got {actual}",
                                path.display()
                            );
                        }
                        Ok(meta.len())
                    })();
                    match res {
                        Ok(len) => {
                            let total_b = bytes.fetch_add(len, Ordering::Relaxed) + len;
                            stage.inc(1);
                            if idx & 63 == 0 {
                                stage.set_detail(format!("{}", indicatif::HumanBytes(total_b)));
                            }
                        }
                        Err(err) => {
                            let mut slot = first_err.lock().unwrap_or_else(|e| e.into_inner());
                            if slot.is_none() {
                                *slot = Some(err);
                            }
                            break;
                        }
                    }
                }
            });
        }
    });

    if let Some(err) = first_err.into_inner().unwrap_or_else(|e| e.into_inner()) {
        stage.cancel();
        return Err(err);
    }
    if cancel.load(Ordering::Relaxed) {
        stage.cancel();
        bail!("Verification interrupted");
    }
    let total_bytes = bytes.load(Ordering::Relaxed);
    stage.finish(format!(
        "{} files · {}",
        blobs.len(),
        indicatif::HumanBytes(total_bytes)
    ));
    Ok(total_bytes)
}

pub fn gc(assets_dir: &Path, dry_run: bool, ui: &Ui) -> Result<GcReport> {
    let manifest = Manifest::load(assets_dir)?;

    let mark_stage = ui.stage("mark", None, 0);
    mark_stage.set_detail("walking CoW B+Tree");
    let tree = btree::verify_tree(assets_dir, &manifest.vfs_root)?;
    mark_stage.finish(format!(
        "{} nodes · {} blobs reachable",
        tree.reachable_nodes.len(),
        tree.reachable_blobs.len()
    ));

    let scan_stage = ui.stage("scan", None, 0);
    scan_stage.set_detail("scanning index/ and blobs/");
    let mut dead_nodes: Vec<(PathBuf, u64)> = Vec::new();
    let index_dir = assets_dir.join("index");
    if index_dir.is_dir() {
        for entry in WalkDir::new(&index_dir) {
            let entry = entry.with_context(|| format!("walk {}", index_dir.display()))?;
            if !entry.file_type().is_file() {
                continue;
            }
            let path = entry.path();
            let reachable = path
                .strip_prefix(&index_dir)
                .ok()
                .and_then(|rel| {
                    let mut comps = rel.components();
                    let shard = comps.next()?.as_os_str().to_str()?;
                    let name = comps.next()?.as_os_str().to_str()?;
                    if comps.next().is_some() {
                        return None;
                    }
                    let sha = name.strip_suffix(".json")?;
                    (cas::is_valid_sha256(sha)
                        && &sha[..2] == shard
                        && tree.reachable_nodes.contains(sha))
                    .then_some(())
                })
                .is_some();
            if !reachable {
                let len = entry.metadata().map(|m| m.len()).unwrap_or(0);
                dead_nodes.push((path.to_path_buf(), len));
            }
        }
    }

    let mut dead_blobs: Vec<(PathBuf, u64)> = Vec::new();
    let blobs_dir = assets_dir.join("blobs");
    if blobs_dir.is_dir() {
        for entry in WalkDir::new(&blobs_dir) {
            let entry = entry.with_context(|| format!("walk {}", blobs_dir.display()))?;
            if !entry.file_type().is_file() {
                continue;
            }
            let path = entry.path();
            let reachable = path
                .strip_prefix(&blobs_dir)
                .ok()
                .and_then(|rel| {
                    let mut comps = rel.components();
                    let shard = comps.next()?.as_os_str().to_str()?;
                    let sha = comps.next()?.as_os_str().to_str()?;
                    if comps.next().is_some() {
                        return None;
                    }
                    (cas::is_valid_sha256(sha)
                        && &sha[..2] == shard
                        && tree.reachable_blobs.contains(sha))
                    .then_some(())
                })
                .is_some();
            if !reachable {
                let len = entry.metadata().map(|m| m.len()).unwrap_or(0);
                dead_blobs.push((path.to_path_buf(), len));
            }
        }
    }
    let removed_nodes = dead_nodes.len();
    let removed_blobs = dead_blobs.len();
    let reclaimed_bytes: u64 = dead_nodes
        .iter()
        .chain(&dead_blobs)
        .map(|(_, len)| *len)
        .sum();
    scan_stage.finish(format!(
        "{removed_nodes} orphan nodes · {removed_blobs} orphan blobs ({})",
        indicatif::HumanBytes(reclaimed_bytes)
    ));

    if !dry_run && (removed_nodes + removed_blobs) > 0 {
        let sweep = ui.stage("sweep", Some((removed_nodes + removed_blobs) as u64), 0);
        for (path, _) in dead_nodes.into_iter().chain(dead_blobs) {
            fs::remove_file(&path).with_context(|| format!("remove {}", path.display()))?;
            sweep.inc(1);
        }
        prune_empty_shards(&index_dir);
        prune_empty_shards(&blobs_dir);
        sweep.finish(format!(
            "reclaimed {}",
            indicatif::HumanBytes(reclaimed_bytes)
        ));
    }

    tracing::info!(
        dry_run,
        reachable_nodes = tree.reachable_nodes.len(),
        reachable_blobs = tree.reachable_blobs.len(),
        removed_nodes,
        removed_blobs,
        reclaimed_bytes,
        "gc complete"
    );

    Ok(GcReport {
        removed_nodes,
        removed_blobs,
        reclaimed_bytes,
    })
}

fn prune_empty_shards(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            let _ = fs::remove_dir(&path);
        }
    }
}

pub async fn run_verify(
    assets_dir: PathBuf,
    verify_blobs: bool,
    jobs: usize,
    cancel: Arc<AtomicBool>,
    ui: &Ui,
) -> Result<VerifyReport> {
    let ui_clone = ui.clone();
    tokio::task::spawn_blocking(move || verify(&assets_dir, verify_blobs, jobs, &cancel, &ui_clone))
        .await
        .context("verify worker panicked")?
}

pub async fn run_gc(assets_dir: PathBuf, dry_run: bool, ui: &Ui) -> Result<GcReport> {
    let ui_clone = ui.clone();
    tokio::task::spawn_blocking(move || gc(&assets_dir, dry_run, &ui_clone))
        .await
        .context("gc worker panicked")?
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use tempfile::tempdir;

    use super::*;

    #[test]
    fn verify_and_gc_handle_reachable_orphans_and_corruption() {
        let dir = tempdir().unwrap();
        let ui = Ui::new(true);
        let cancel = AtomicBool::new(false);

        // Write two reachable blobs and one orphan blob.
        let (b1, _) = cas::put_blob(dir.path(), b"model-bytes").unwrap();
        let (b2, _) = cas::put_blob(dir.path(), b"texture-bytes").unwrap();
        let (orphan_blob, _) = cas::put_blob(dir.path(), b"stale-blob").unwrap();

        let mut entries = BTreeMap::new();
        entries.insert("chara/a.mdl".into(), b1.clone());
        let first = btree::upsert_batch(dir.path(), None, &entries).unwrap();

        // Update tree so `first.root` becomes an unreachable old index node.
        entries.insert("chara/b.tex".into(), b2.clone());
        let second = btree::upsert_batch(dir.path(), Some(&first.root), &entries).unwrap();
        Manifest::write_updated(
            dir.path(),
            "2026.01.01.0000.0000".into(),
            second.root.clone(),
        )
        .unwrap();

        // 1. Verify passes (with full SHA-256 blob verification).
        let rep = verify(dir.path(), true, 4, &cancel, &ui).unwrap();
        assert_eq!(rep.entries, 2);
        assert_eq!(rep.unique_blobs, 2);
        assert_eq!(
            rep.bytes_verified,
            (b"model-bytes".len() + b"texture-bytes".len()) as u64
        );

        // 2. GC --dry-run reports 1 dead index node + 1 dead blob without deleting them.
        let dry = gc(dir.path(), true, &ui).unwrap();
        assert_eq!(dry.removed_nodes, 1);
        assert_eq!(dry.removed_blobs, 1);
        assert!(cas::blob_path(dir.path(), &orphan_blob).is_file());
        assert!(cas::index_node_path(dir.path(), &first.root).is_file());

        // 3. Real GC deletes orphans while keeping reachable nodes & blobs intact.
        let real = gc(dir.path(), false, &ui).unwrap();
        assert_eq!(real, dry);
        assert!(!cas::blob_path(dir.path(), &orphan_blob).is_file());
        assert!(!cas::index_node_path(dir.path(), &first.root).is_file());
        verify(dir.path(), true, 4, &cancel, &ui).unwrap();

        // 4. Corrupting a reachable blob is caught by --verify-blobs.
        fs::write(cas::blob_path(dir.path(), &b1), b"corrupted").unwrap();
        let err = verify(dir.path(), true, 4, &cancel, &ui).unwrap_err();
        assert!(format!("{err:#}").contains("SHA-256 mismatch"));
    }
}
