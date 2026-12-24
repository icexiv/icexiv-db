use std::{
    collections::{BTreeMap, HashSet},
    fmt, fs,
    path::Path,
};

use anyhow::{Context, Result, bail};
use serde::{
    Deserialize, Deserializer, Serialize,
    de::{self, MapAccess, Visitor},
};

use crate::{cas, paths::normalize_vfs_path};

pub const MAX_LEAF_ENTRIES: usize = 512;
pub const MAX_INTERNAL_CHILDREN: usize = 512;

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind")]
enum NodeOut<'a> {
    #[serde(rename = "leaf")]
    Leaf {
        entries: &'a BTreeMap<String, String>,
    },
    #[serde(rename = "node")]
    Internal {
        keys: &'a [String],
        children: &'a [String],
    },
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind")]
enum NodeIn {
    #[serde(rename = "leaf")]
    Leaf {
        #[serde(deserialize_with = "deserialize_sorted_unique_entries")]
        entries: BTreeMap<String, String>,
    },
    #[serde(rename = "node")]
    Internal {
        keys: Vec<String>,
        children: Vec<String>,
    },
}

/// Deserialize a JSON object into a `BTreeMap` while verifying keys appear in strictly
/// ascending lexicographical order with no duplicates.
fn deserialize_sorted_unique_entries<'de, D>(
    deserializer: D,
) -> std::result::Result<BTreeMap<String, String>, D::Error>
where
    D: Deserializer<'de>,
{
    struct OrderedMapVisitor;

    impl<'de> Visitor<'de> for OrderedMapVisitor {
        type Value = BTreeMap<String, String>;

        fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("a JSON object with strictly sorted unique string keys")
        }

        fn visit_map<A>(self, mut access: A) -> std::result::Result<Self::Value, A::Error>
        where
            A: MapAccess<'de>,
        {
            let mut map = BTreeMap::new();
            let mut prev: Option<String> = None;
            while let Some((k, v)) = access.next_entry::<String, String>()? {
                if let Some(p) = &prev {
                    if &k == p {
                        return Err(de::Error::custom(format!("duplicate leaf key: {k}")));
                    }
                    if &k < p {
                        return Err(de::Error::custom(format!(
                            "unsorted leaf keys: {p:?} before {k:?}"
                        )));
                    }
                }
                prev = Some(k.clone());
                map.insert(k, v);
            }
            Ok(map)
        }
    }

    deserializer.deserialize_map(OrderedMapVisitor)
}

#[derive(Debug, Clone)]
pub struct UpsertStats {
    pub root: String,
    pub nodes_written: usize,
}

#[derive(Debug)]
pub struct VerifyTreeStats {
    pub nodes: usize,
    pub leaves: usize,
    pub depth: usize,
    pub entries: usize,
    pub reachable_nodes: HashSet<String>,
    pub reachable_blobs: HashSet<String>,
}

fn write_leaf(
    assets_dir: &Path,
    entries: &BTreeMap<String, String>,
    nodes_written: &mut usize,
) -> Result<String> {
    let bytes = serde_json::to_vec(&NodeOut::Leaf { entries })?;
    let (sha, wrote) = cas::put_index_node(assets_dir, &bytes)?;
    if wrote {
        *nodes_written += 1;
    }
    Ok(sha)
}

fn write_internal(
    assets_dir: &Path,
    keys: &[String],
    children: &[String],
    nodes_written: &mut usize,
) -> Result<String> {
    let bytes = serde_json::to_vec(&NodeOut::Internal { keys, children })?;
    let (sha, wrote) = cas::put_index_node(assets_dir, &bytes)?;
    if wrote {
        *nodes_written += 1;
    }
    Ok(sha)
}

fn read_node_raw(assets_dir: &Path, sha: &str) -> Result<(Vec<u8>, NodeIn)> {
    if !cas::is_valid_sha256(sha) {
        bail!("invalid node SHA-256: {sha:?}");
    }
    let path = cas::index_node_path(assets_dir, sha);
    let raw = fs::read(&path).with_context(|| format!("read index node {}", path.display()))?;
    let actual = cas::sha256_hex(&raw);
    if actual != sha {
        bail!(
            "index node hash mismatch for {}: expected {sha}, got {actual}",
            path.display()
        );
    }
    let node: NodeIn = serde_json::from_slice(&raw)
        .with_context(|| format!("parse index node {}", path.display()))?;
    Ok((raw, node))
}

/// Matches `upperBound(keys, target)` in `src/client/vfs-source.js`.
fn upper_bound(keys: &[String], target: &str) -> usize {
    keys.partition_point(|k| k.as_str() <= target)
}

/// Incrementally apply a batch of `(normalized_path -> blob_sha)` entries into the CoW B+Tree,
/// preserving all existing untouched paths and subtrees without rewriting unchanged nodes.
pub fn upsert_batch(
    assets_dir: &Path,
    existing_root: Option<&str>,
    updates: &BTreeMap<String, String>,
) -> Result<UpsertStats> {
    upsert_batch_with_limits(
        assets_dir,
        existing_root,
        updates,
        MAX_LEAF_ENTRIES,
        MAX_INTERNAL_CHILDREN,
    )
}

pub fn upsert_batch_with_limits(
    assets_dir: &Path,
    existing_root: Option<&str>,
    updates: &BTreeMap<String, String>,
    max_leaf: usize,
    max_children: usize,
) -> Result<UpsertStats> {
    assert!(max_leaf >= 2 && max_children >= 2);
    for (k, v) in updates {
        if k.is_empty() || normalize_vfs_path(k) != *k {
            bail!("unnormalized VFS key: {k:?}");
        }
        if !cas::is_valid_sha256(v) {
            bail!("invalid blob SHA-256 for {k}: {v:?}");
        }
    }

    let mut nodes_written = 0;

    let mut level: Vec<(Option<String>, String)> = match existing_root {
        None => {
            if updates.is_empty() {
                let sha = write_leaf(assets_dir, &BTreeMap::new(), &mut nodes_written)?;
                return Ok(UpsertStats {
                    root: sha,
                    nodes_written,
                });
            }
            split_entries_to_leaves(assets_dir, updates, max_leaf, &mut nodes_written)?
        }
        Some(root_sha) => {
            if updates.is_empty() {
                return Ok(UpsertStats {
                    root: root_sha.to_owned(),
                    nodes_written: 0,
                });
            }
            let batch: Vec<(&str, &str)> = updates
                .iter()
                .map(|(k, v)| (k.as_str(), v.as_str()))
                .collect();
            upsert_node(
                assets_dir,
                root_sha,
                &batch,
                max_leaf,
                max_children,
                &mut nodes_written,
            )?
        }
    };

    while level.len() > 1 {
        let mut keys = Vec::with_capacity(level.len() - 1);
        let mut children = Vec::with_capacity(level.len());
        for (i, (sep, sha)) in level.into_iter().enumerate() {
            if i > 0 {
                keys.push(sep.expect("non-first split sibling must carry a separator key"));
            }
            children.push(sha);
        }
        level = split_internal(assets_dir, keys, children, max_children, &mut nodes_written)?;
    }

    Ok(UpsertStats {
        root: level.pop().unwrap().1,
        nodes_written,
    })
}

fn upsert_node(
    assets_dir: &Path,
    node_sha: &str,
    batch: &[(&str, &str)],
    max_leaf: usize,
    max_children: usize,
    nodes_written: &mut usize,
) -> Result<Vec<(Option<String>, String)>> {
    if batch.is_empty() {
        return Ok(vec![(None, node_sha.to_owned())]);
    }
    let (_, node) = read_node_raw(assets_dir, node_sha)?;
    match node {
        NodeIn::Leaf { mut entries } => {
            let changed = batch
                .iter()
                .any(|&(k, v)| entries.get(k).map(String::as_str) != Some(v));
            if !changed {
                return Ok(vec![(None, node_sha.to_owned())]);
            }
            for &(k, v) in batch {
                entries.insert(k.to_owned(), v.to_owned());
            }
            split_entries_to_leaves(assets_dir, &entries, max_leaf, nodes_written)
        }
        NodeIn::Internal { keys, children } => {
            if children.len() != keys.len() + 1 {
                bail!(
                    "corrupt internal node {node_sha}: {} keys vs {} children",
                    keys.len(),
                    children.len()
                );
            }

            // Partition sorted `batch` into per-child slices via `upper_bound`.
            let mut new_keys = Vec::with_capacity(keys.len());
            let mut new_children = Vec::with_capacity(children.len());
            let mut any_changed = false;
            let mut cursor = 0usize;

            for (child_idx, child_sha) in children.iter().enumerate() {
                let slice_end = if child_idx < keys.len() {
                    let bound = keys[child_idx].as_str();
                    cursor + batch[cursor..].partition_point(|&(k, _)| k < bound)
                } else {
                    batch.len()
                };
                let sub_batch = &batch[cursor..slice_end];
                cursor = slice_end;

                if child_idx > 0 {
                    new_keys.push(keys[child_idx - 1].clone());
                }

                if sub_batch.is_empty() {
                    new_children.push(child_sha.clone());
                } else {
                    let replaced = upsert_node(
                        assets_dir,
                        child_sha,
                        sub_batch,
                        max_leaf,
                        max_children,
                        nodes_written,
                    )?;
                    if replaced.len() == 1 && replaced[0].1 == *child_sha {
                        new_children.push(child_sha.clone());
                    } else {
                        any_changed = true;
                        for (j, (sep, sha)) in replaced.into_iter().enumerate() {
                            if j > 0 {
                                new_keys.push(sep.expect("split child must provide separator key"));
                            }
                            new_children.push(sha);
                        }
                    }
                }
            }

            if !any_changed {
                return Ok(vec![(None, node_sha.to_owned())]);
            }
            split_internal(
                assets_dir,
                new_keys,
                new_children,
                max_children,
                nodes_written,
            )
        }
    }
}

fn split_entries_to_leaves(
    assets_dir: &Path,
    entries: &BTreeMap<String, String>,
    max_leaf: usize,
    nodes_written: &mut usize,
) -> Result<Vec<(Option<String>, String)>> {
    if entries.len() <= max_leaf {
        let sha = write_leaf(assets_dir, entries, nodes_written)?;
        return Ok(vec![(None, sha)]);
    }

    let chunks = entries.len().div_ceil(max_leaf);
    let base = entries.len() / chunks;
    let extra = entries.len() % chunks;

    let mut iter = entries.iter();
    let mut out = Vec::with_capacity(chunks);
    for i in 0..chunks {
        let count = base + usize::from(i < extra);
        let mut chunk = BTreeMap::new();
        for _ in 0..count {
            let (k, v) = iter.next().unwrap();
            chunk.insert(k.clone(), v.clone());
        }
        let sep = if i == 0 {
            None
        } else {
            chunk.keys().next().cloned()
        };
        let sha = write_leaf(assets_dir, &chunk, nodes_written)?;
        out.push((sep, sha));
    }
    Ok(out)
}

fn split_internal(
    assets_dir: &Path,
    keys: Vec<String>,
    children: Vec<String>,
    max_children: usize,
    nodes_written: &mut usize,
) -> Result<Vec<(Option<String>, String)>> {
    if children.len() <= max_children {
        let sha = write_internal(assets_dir, &keys, &children, nodes_written)?;
        return Ok(vec![(None, sha)]);
    }

    let chunks = children.len().div_ceil(max_children);
    let base = children.len() / chunks;
    let extra = children.len() % chunks;

    let mut out = Vec::with_capacity(chunks);
    let mut child_start = 0usize;
    for i in 0..chunks {
        let count = base + usize::from(i < extra);
        let child_end = child_start + count;
        let promoted = if i == 0 {
            None
        } else {
            Some(keys[child_start - 1].clone())
        };
        let sub_keys = &keys[child_start..child_end - 1];
        let sub_children = &children[child_start..child_end];
        let sha = write_internal(assets_dir, sub_keys, sub_children, nodes_written)?;
        out.push((promoted, sha));
        child_start = child_end;
    }
    Ok(out)
}

pub fn lookup(assets_dir: &Path, root_sha: &str, raw_path: &str) -> Result<Option<String>> {
    let target = normalize_vfs_path(raw_path);
    let mut sha = root_sha.to_owned();
    loop {
        let (_, node) = read_node_raw(assets_dir, &sha)?;
        match node {
            NodeIn::Leaf { entries } => return Ok(entries.get(&target).cloned()),
            NodeIn::Internal { keys, children } => {
                let idx = upper_bound(&keys, &target);
                sha = children
                    .get(idx)
                    .ok_or_else(|| anyhow::anyhow!("child index {idx} out of bounds"))?
                    .clone();
            }
        }
    }
}

/// Collect all normalized VFS paths starting with `prefix` from the B+Tree at `root_sha`.
pub fn collect_paths_with_prefix(
    assets_dir: &Path,
    root_sha: &str,
    prefix: &str,
) -> Result<Vec<String>> {
    fn walk(assets_dir: &Path, sha: &str, prefix: &str, out: &mut Vec<String>) -> Result<()> {
        let (_, node) = read_node_raw(assets_dir, sha)?;
        match node {
            NodeIn::Leaf { entries } => {
                for key in entries.keys() {
                    if key.starts_with(prefix) {
                        out.push(key.clone());
                    }
                }
            }
            NodeIn::Internal { keys, children } => {
                for (i, child) in children.iter().enumerate() {
                    if let Some(hi) = keys.get(i)
                        && hi.as_str() <= prefix
                    {
                        continue;
                    }
                    if i > 0
                        && let Some(lo) = keys.get(i - 1)
                        && !lo.starts_with(prefix)
                        && lo.as_str() > prefix
                    {
                        continue;
                    }
                    walk(assets_dir, child, prefix, out)?;
                }
            }
        }
        Ok(())
    }
    let mut out = Vec::new();
    walk(assets_dir, root_sha, prefix, &mut out)?;
    Ok(out)
}

/// Walk and validate the entire B+Tree starting at `root_sha`:
/// SHA-256 node hashes, acyclicity, key ordering & bounds, normalized leaf keys,
/// valid blob SHA-256 hashes, and uniform leaf depth (balance).
pub fn verify_tree(assets_dir: &Path, root_sha: &str) -> Result<VerifyTreeStats> {
    let mut state = VerifyState {
        assets_dir,
        nodes: 0,
        leaves: 0,
        leaf_depth: None,
        entries: 0,
        reachable_nodes: HashSet::new(),
        reachable_blobs: HashSet::new(),
        active_stack: HashSet::new(),
    };
    state.visit(root_sha, 0, None, None)?;
    Ok(VerifyTreeStats {
        nodes: state.nodes,
        leaves: state.leaves,
        depth: state.leaf_depth.unwrap_or(0),
        entries: state.entries,
        reachable_nodes: state.reachable_nodes,
        reachable_blobs: state.reachable_blobs,
    })
}

struct VerifyState<'a> {
    assets_dir: &'a Path,
    nodes: usize,
    leaves: usize,
    leaf_depth: Option<usize>,
    entries: usize,
    reachable_nodes: HashSet<String>,
    reachable_blobs: HashSet<String>,
    active_stack: HashSet<String>,
}

impl VerifyState<'_> {
    fn visit(
        &mut self,
        sha: &str,
        depth: usize,
        min_inclusive: Option<&str>,
        max_exclusive: Option<&str>,
    ) -> Result<()> {
        if !self.active_stack.insert(sha.to_owned()) {
            bail!("cycle detected in B+Tree at node {sha}");
        }
        if !self.reachable_nodes.insert(sha.to_owned()) {
            bail!("duplicate/shared B+Tree node reference {sha}");
        }

        let (_, node) = read_node_raw(self.assets_dir, sha)?;
        self.nodes += 1;

        match node {
            NodeIn::Leaf { entries } => {
                self.leaves += 1;
                match self.leaf_depth {
                    None => self.leaf_depth = Some(depth),
                    Some(expected) if expected != depth => {
                        bail!(
                            "unbalanced B+Tree: leaf {sha} at depth {depth}, expected {expected}"
                        );
                    }
                    Some(_) => {}
                }
                if depth > 0 && entries.is_empty() {
                    bail!("empty non-root leaf node {sha}");
                }
                for (k, v) in &entries {
                    if k.is_empty() || normalize_vfs_path(k) != *k {
                        bail!("unnormalized key {k:?} in leaf {sha}");
                    }
                    if let Some(lo) = min_inclusive
                        && k.as_str() < lo
                    {
                        bail!("key {k:?} in leaf {sha} violates lower bound {lo:?}");
                    }
                    if let Some(hi) = max_exclusive
                        && k.as_str() >= hi
                    {
                        bail!("key {k:?} in leaf {sha} violates upper bound {hi:?}");
                    }
                    if !cas::is_valid_sha256(v) {
                        bail!("invalid blob SHA-256 {v:?} for key {k:?} in leaf {sha}");
                    }
                    self.reachable_blobs.insert(v.clone());
                }
                self.entries += entries.len();
            }
            NodeIn::Internal { keys, children } => {
                if keys.is_empty() {
                    bail!("internal node {sha} has no keys");
                }
                if children.len() != keys.len() + 1 {
                    bail!(
                        "internal node {sha} has {} keys but {} children",
                        keys.len(),
                        children.len()
                    );
                }
                for pair in keys.windows(2) {
                    if pair[0] >= pair[1] {
                        bail!(
                            "internal node {sha} keys not strictly ascending: {:?} >= {:?}",
                            pair[0],
                            pair[1]
                        );
                    }
                }
                if let Some(lo) = min_inclusive
                    && keys[0].as_str() < lo
                {
                    bail!(
                        "internal node {sha} key {:?} violates lower bound {lo:?}",
                        keys[0]
                    );
                }
                if let Some(hi) = max_exclusive
                    && keys[keys.len() - 1].as_str() >= hi
                {
                    bail!(
                        "internal node {sha} key {:?} violates upper bound {hi:?}",
                        keys[keys.len() - 1]
                    );
                }
                for (i, child) in children.iter().enumerate() {
                    let child_lo = if i == 0 {
                        min_inclusive
                    } else {
                        Some(keys[i - 1].as_str())
                    };
                    let child_hi = if i == keys.len() {
                        max_exclusive
                    } else {
                        Some(keys[i].as_str())
                    };
                    self.visit(child, depth + 1, child_lo, child_hi)?;
                }
            }
        }

        self.active_stack.remove(sha);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn multi_level_upsert_preserves_existing_and_is_idempotent() {
        let dir = tempdir().unwrap();

        // Seed initial entries including preserved virtual paths.
        let mut initial = BTreeMap::new();
        initial.insert("_actors.json".into(), cas::sha256_hex(b"actors"));
        initial.insert("_actions/100.json".into(), cas::sha256_hex(b"act-100"));
        for i in 0..50 {
            initial.insert(
                format!("chara/item_{i:04}.mdl"),
                cas::sha256_hex(format!("blob-{i}").as_bytes()),
            );
        }

        let res1 = upsert_batch_with_limits(dir.path(), None, &initial, 4, 4).unwrap();
        let stats1 = verify_tree(dir.path(), &res1.root).unwrap();
        assert_eq!(stats1.entries, 52);
        assert!(stats1.depth >= 2);

        // Idempotent re-upsert writes zero nodes and keeps exact same root.
        let res_noop =
            upsert_batch_with_limits(dir.path(), Some(&res1.root), &initial, 4, 4).unwrap();
        assert_eq!(res_noop.root, res1.root);
        assert_eq!(res_noop.nodes_written, 0);

        // Incremental update overwrites 1 key and adds 10 new keys while preserving `_actors.json`.
        let mut delta = BTreeMap::new();
        delta.insert(
            "chara/item_0010.mdl".into(),
            cas::sha256_hex(b"blob-10-updated"),
        );
        for i in 50..60 {
            delta.insert(
                format!("chara/item_{i:04}.mdl"),
                cas::sha256_hex(format!("blob-{i}").as_bytes()),
            );
        }
        let res2 = upsert_batch_with_limits(dir.path(), Some(&res1.root), &delta, 4, 4).unwrap();
        assert_ne!(res2.root, res1.root);
        assert!(res2.nodes_written > 0);

        let stats2 = verify_tree(dir.path(), &res2.root).unwrap();
        assert_eq!(stats2.entries, 62);
        assert_eq!(
            lookup(dir.path(), &res2.root, "_actors.json").unwrap(),
            Some(cas::sha256_hex(b"actors"))
        );
        assert_eq!(
            lookup(dir.path(), &res2.root, "CHARA\\ITEM_0010.MDL").unwrap(),
            Some(cas::sha256_hex(b"blob-10-updated"))
        );
        assert_eq!(
            lookup(dir.path(), &res2.root, "chara/item_0059.mdl").unwrap(),
            Some(cas::sha256_hex(b"blob-59"))
        );
        assert_eq!(
            lookup(dir.path(), &res2.root, "chara/missing.mdl").unwrap(),
            None
        );
    }

    #[test]
    fn verify_rejects_bounds_violation_unsorted_leaf_and_imbalance() {
        let dir = tempdir().unwrap();
        let b = cas::sha256_hex(b"x");

        // 1. Unsorted leaf JSON
        let bad_leaf = format!(r#"{{"kind":"leaf","entries":{{"z":"{b}","a":"{b}"}}}}"#);
        let (bad_leaf_sha, _) = cas::put_index_node(dir.path(), bad_leaf.as_bytes()).unwrap();
        let err = verify_tree(dir.path(), &bad_leaf_sha).unwrap_err();
        assert!(format!("{err:#}").contains("unsorted leaf keys"));

        // 2. Bounds violation: key "m" placed in left child with upper bound "k"
        let left_bytes = format!(r#"{{"kind":"leaf","entries":{{"a":"{b}","m":"{b}"}}}}"#);
        let right_bytes = format!(r#"{{"kind":"leaf","entries":{{"z":"{b}"}}}}"#);
        let (left_sha, _) = cas::put_index_node(dir.path(), left_bytes.as_bytes()).unwrap();
        let (right_sha, _) = cas::put_index_node(dir.path(), right_bytes.as_bytes()).unwrap();
        let root_bytes =
            format!(r#"{{"kind":"node","keys":["k"],"children":["{left_sha}","{right_sha}"]}}"#);
        let (root_sha, _) = cas::put_index_node(dir.path(), root_bytes.as_bytes()).unwrap();
        let err = verify_tree(dir.path(), &root_sha).unwrap_err();
        assert!(format!("{err:#}").contains("violates upper bound"));

        // 3. Unbalanced depth (left child depth 1, right child depth 2)
        let l1 = cas::put_index_node(
            dir.path(),
            format!(r#"{{"kind":"leaf","entries":{{"a":"{b}"}}}}"#).as_bytes(),
        )
        .unwrap()
        .0;
        let l2 = cas::put_index_node(
            dir.path(),
            format!(r#"{{"kind":"leaf","entries":{{"m":"{b}"}}}}"#).as_bytes(),
        )
        .unwrap()
        .0;
        let l3 = cas::put_index_node(
            dir.path(),
            format!(r#"{{"kind":"leaf","entries":{{"z":"{b}"}}}}"#).as_bytes(),
        )
        .unwrap()
        .0;
        let mid = cas::put_index_node(
            dir.path(),
            format!(r#"{{"kind":"node","keys":["z"],"children":["{l2}","{l3}"]}}"#).as_bytes(),
        )
        .unwrap()
        .0;
        let unbal_root = cas::put_index_node(
            dir.path(),
            format!(r#"{{"kind":"node","keys":["m"],"children":["{l1}","{mid}"]}}"#).as_bytes(),
        )
        .unwrap()
        .0;
        let err = verify_tree(dir.path(), &unbal_root).unwrap_err();
        assert!(format!("{err:#}").contains("unbalanced B+Tree"));

        // 4. Duplicate child reference (invalid DAG sharing)
        let dup_root = cas::put_index_node(
            dir.path(),
            format!(r#"{{"kind":"node","keys":["m"],"children":["{l1}","{l1}"]}}"#).as_bytes(),
        )
        .unwrap()
        .0;
        let err = verify_tree(dir.path(), &dup_root).unwrap_err();
        assert!(format!("{err:#}").contains("duplicate/shared"));

        // 5. Corrupted node file hash
        fs::write(cas::index_node_path(dir.path(), &l1), b"tampered").unwrap();
        let err = verify_tree(dir.path(), &l1).unwrap_err();
        assert!(format!("{err:#}").contains("hash mismatch"));
    }

    #[test]
    fn collect_paths_with_prefix_matches_exact_subset_across_splits() {
        let dir = tempfile::tempdir().unwrap();
        let b = "0".repeat(64);
        let mut updates = BTreeMap::new();
        for p in [
            "bgcommon/a.mdl",
            "chara/equipment/e0001.mdl",
            "chara/human/c0101/obj/face/f0001/model/c0101f0001_fac.mdl",
            "chara/human/c0401/obj/face/f0202/model/c0401f0202_fac.mdl",
            "chara/human/c0501/skeleton/met/m9105/skl_c0501m9105.sklb",
            "chara/monster/m0001.mdl",
            "vfx/common/a.avfx",
        ] {
            updates.insert(p.to_owned(), b.clone());
        }
        let stats = upsert_batch_with_limits(dir.path(), None, &updates, 2, 2).unwrap();
        let hits = collect_paths_with_prefix(dir.path(), &stats.root, "chara/human/").unwrap();
        assert_eq!(
            hits,
            vec![
                "chara/human/c0101/obj/face/f0001/model/c0101f0001_fac.mdl",
                "chara/human/c0401/obj/face/f0202/model/c0401f0202_fac.mdl",
                "chara/human/c0501/skeleton/met/m9105/skl_c0501m9105.sklb",
            ]
        );
    }
}
