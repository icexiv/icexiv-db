use std::{
    collections::{BTreeMap, HashMap, HashSet, VecDeque},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
};

use anyhow::{Context, Result};
use icexiv_data::{
    avfx::Avfx,
    imc::Imc,
    mdl::Mdl,
    mtrl::Mtrl,
    sgb::{DependencyKind, Sgb},
};
use tokio::task::JoinSet;

use crate::{
    btree,
    cas::{self, Manifest},
    data::{ItemsDoc, PreviewSpec},
    paths::{material_paths, normalize_game_ref},
    shpk,
    sqpack::{SharedSqPack, read_optional},
    ui::Ui,
};

const SHARED_TABLES: &[&str] = &[
    "chara/xls/weapontype/attach.wtd",
    "chara/xls/animation/paploadtable.plt",
    "chara/base_material/stainingtemplate.stm",
    "chara/base_material/stainingtemplate_gud.stm",
    "chara/xls/charamake/human.cmp",
    "bgcommon/nature/detail/texture/detail_d_array.tex",
    "bgcommon/nature/detail/texture/detail_n_array.tex",
];

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct ImcConsumer {
    variant: u16,
    part_bit: u8,
    vfx_template: Option<String>,
    models: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct EstConsumer {
    race: u16,
    set: u16,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
enum Work {
    Raw(String),
    Embedded { path: String, bytes: Vec<u8> },
    Sgb(String),
    Mdl {
        path: String,
        variant: Option<u16>,
    },
    MtrlCandidates(Vec<String>),
    Avfx(String),
    Imc {
        path: String,
        consumers: Vec<ImcConsumer>,
    },
    Est {
        path: String,
        consumers: Vec<EstConsumer>,
    },
}

impl Work {
    fn display_label(&self) -> String {
        match self {
            Work::Raw(p) => format!("raw   {p}"),
            Work::Embedded { path, .. } => format!("json  {path}"),
            Work::Sgb(p) => format!("sgb   {p}"),
            Work::Mdl { path, .. } => format!("mdl   {path}"),
            Work::MtrlCandidates(cands) => {
                format!("mtrl  {}", cands.first().map(String::as_str).unwrap_or(""))
            }
            Work::Avfx(p) => format!("avfx  {p}"),
            Work::Imc { path, .. } => format!("imc   {path}"),
            Work::Est { path, consumers } => {
                format!("est   {path} ({} consumers)", consumers.len())
            }
        }
    }
}

struct CrawlState {
    sqpack: SharedSqPack,
    assets_dir: PathBuf,
    extracted: Mutex<BTreeMap<String, String>>,
    mdl_materials: Mutex<HashMap<String, Vec<String>>>,
    blobs_written: AtomicUsize,
}

impl CrawlState {
    /// Store bytes in CAS (compacting `.shpk` canonically) and record `path -> sha256`.
    async fn store_asset(&self, path: &str, bytes: Vec<u8>) -> Result<String> {
        let key = normalize_game_ref(path);
        let assets_dir = self.assets_dir.clone();
        let is_shpk = key.ends_with(".shpk");
        let path_owned = key.clone();
        let (sha, wrote) = tokio::task::spawn_blocking(move || -> Result<(String, bool)> {
            let final_bytes = if is_shpk {
                shpk::compact_shpk(&bytes).with_context(|| format!("compact SHPK {path_owned}"))?
            } else {
                bytes
            };
            cas::put_blob(&assets_dir, &final_bytes)
        })
        .await
        .context("CAS write worker panicked")??;

        if wrote {
            self.blobs_written.fetch_add(1, Ordering::Relaxed);
        }
        self.extracted
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(key, sha.clone());
        Ok(sha)
    }

    fn already_stored(&self, path: &str) -> bool {
        self.extracted
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .contains_key(path)
    }
}

pub async fn extract_vfs(
    sqpack: SharedSqPack,
    assets_dir: &Path,
    items: &ItemsDoc,
    game_version: String,
    jobs: usize,
    ui: &Ui,
) -> Result<()> {
    crawl_and_commit(
        sqpack,
        assets_dir,
        build_seed_work(items),
        game_version,
        jobs,
        ui,
    )
    .await
}

async fn crawl_and_commit(
    sqpack: SharedSqPack,
    assets_dir: &Path,
    initial: Vec<Work>,
    game_version: String,
    jobs: usize,
    ui: &Ui,
) -> Result<()> {
    let mut seen: HashSet<Work> = HashSet::with_capacity(initial.len() * 4);
    let mut queue = VecDeque::with_capacity(initial.len());
    for item in initial {
        if seen.insert(item.clone()) {
            queue.push_back(item);
        }
    }

    let state = Arc::new(CrawlState {
        sqpack,
        assets_dir: assets_dir.to_path_buf(),
        extracted: Mutex::new(BTreeMap::new()),
        mdl_materials: Mutex::new(HashMap::new()),
        blobs_written: AtomicUsize::new(0),
    });

    let stage = ui.stage("vfs", Some(queue.len() as u64), jobs);
    let mut set: JoinSet<Result<Vec<Work>>> = JoinSet::new();

    while !queue.is_empty() || !set.is_empty() {
        while set.len() < jobs {
            let Some(work) = queue.pop_front() else {
                break;
            };
            let state = Arc::clone(&state);
            let stage = stage.clone();
            set.spawn(async move {
                let _guard = stage.track(work.display_label());
                process_work(state, work).await
            });
        }
        if let Some(joined) = set.join_next().await {
            let discovered = joined.context("VFS crawler worker panicked")??;
            let mut added = 0u64;
            for next in discovered {
                if seen.insert(next.clone()) {
                    queue.push_back(next);
                    added += 1;
                }
            }
            if added > 0 {
                stage.inc_length(added);
            }
            stage.inc(1);
            let new_blobs = state.blobs_written.load(Ordering::Relaxed);
            stage.set_detail(format!("+{new_blobs} blobs"));
        }
    }

    let extracted = std::mem::take(&mut *state.extracted.lock().unwrap_or_else(|e| e.into_inner()));
    let blobs_written = state.blobs_written.load(Ordering::Relaxed);
    let files_extracted = extracted.len();
    stage.finish(format!("{files_extracted} files · +{blobs_written} blobs"));

    let index_stage = ui.stage("index", None, 0);
    index_stage.set_detail("updating CoW B+Tree & manifest.json");
    let assets_owned = assets_dir.to_path_buf();
    let (upserted, manifest, manifest_changed) =
        tokio::task::spawn_blocking(move || -> Result<_> {
            let existing_root = Manifest::load_optional(&assets_owned)?.map(|m| m.vfs_root);
            let upserted =
                btree::upsert_batch(&assets_owned, existing_root.as_deref(), &extracted)?;
            let (manifest, changed) =
                Manifest::write_updated(&assets_owned, game_version, upserted.root.clone())?;
            Ok((upserted, manifest, changed))
        })
        .await
        .context("B+Tree commit worker panicked")??;
    index_stage.finish(format!(
        "root {} · +{} nodes",
        &manifest.vfs_root[..12],
        upserted.nodes_written
    ));

    tracing::info!(
        files_extracted,
        blobs_written,
        index_nodes_written = upserted.nodes_written,
        vfs_root = %manifest.vfs_root,
        manifest_changed,
        "VFS extraction complete"
    );
    Ok(())
}

pub async fn import_action_manifests(
    sqpack: SharedSqPack,
    assets_dir: &Path,
    manifests_dir: &Path,
    game_version: String,
    jobs: usize,
    ui: &Ui,
) -> Result<()> {
    let initial = build_action_work(manifests_dir)?;
    if initial.is_empty() {
        anyhow::bail!("no action manifests found in {}", manifests_dir.display());
    }
    crawl_and_commit(
        sqpack,
        assets_dir,
        initial,
        game_version,
        jobs,
        ui,
    )
    .await
}

fn build_action_work(manifests_dir: &Path) -> Result<Vec<Work>> {
    let mut work = Vec::new();
    let mut paths = std::collections::BTreeSet::new();
    for entry in std::fs::read_dir(manifests_dir)? {
        let entry = entry?;
        let path = entry.path();
        if path.extension().and_then(|value| value.to_str()) != Some("json") {
            continue;
        }
        let item_id = path
            .file_stem()
            .and_then(|value| value.to_str())
            .and_then(|value| value.parse::<u32>().ok())
            .ok_or_else(|| anyhow::anyhow!("invalid action manifest {}", path.display()))?;
        let bytes = std::fs::read(&path)?;
        let document: serde_json::Value = serde_json::from_slice(&bytes)?;
        let mut bundles = vec![document.get("bundle")];
        if let Some(programs) = document.get("programs").and_then(serde_json::Value::as_array) {
            for program in programs {
                bundles.push(program.get("bundle"));
            }
        }
        if let Some(targets) = document.get("targets").and_then(serde_json::Value::as_array) {
            for target in targets {
                if let Some(programs) = target.get("programs").and_then(serde_json::Value::as_array) {
                    for program in programs {
                        bundles.push(program.get("bundle"));
                    }
                }
            }
        }
        for bundle in bundles.into_iter().flatten() {
            if let Some(files) = bundle.get("files").and_then(serde_json::Value::as_object) {
                paths.extend(files.keys().cloned());
            }
        }
        work.push(Work::Embedded {
            path: format!("_actions/{item_id}.json"),
            bytes,
        });
    }
    work.extend(paths.into_iter().map(Work::Raw));
    Ok(work)
}

fn build_seed_work(items: &ItemsDoc) -> Vec<Work> {
    let mut work = Vec::new();
    let mut imc_groups: HashMap<String, HashSet<ImcConsumer>> = HashMap::new();
    let mut est_groups: HashMap<String, HashSet<EstConsumer>> = HashMap::new();
    let mut has_barding = false;

    for &table in SHARED_TABLES {
        work.push(Work::Raw(table.to_owned()));
    }
    for race in 1u8..=18 {
        work.push(Work::Raw(format!(
            "chara/xls/attachoffset/c{race:02}01.atch"
        )));
    }

    let mut add_imc = |imc: String, consumer: ImcConsumer| {
        imc_groups.entry(imc).or_default().insert(consumer);
    };
    let mut add_est = |path: String, consumer: EstConsumer| {
        est_groups.entry(path).or_default().insert(consumer);
    };

    for item in &items.items {
        let Some(preview) = &item.preview else {
            continue;
        };
        match preview {
            PreviewSpec::Equipment {
                slot,
                model_main,
                model_sub,
            } => {
                for raw in [*model_main].into_iter().chain(model_sub.iter().copied()) {
                    seed_equipment(*slot, raw, &mut add_imc, &mut add_est);
                }
            }
            PreviewSpec::Facewear { model } => {
                seed_equipment(3, *model, &mut add_imc, &mut add_est);
            }
            PreviewSpec::Weapon {
                model_main,
                model_sub,
            } => {
                for raw in [*model_main].into_iter().chain(model_sub.iter().copied()) {
                    seed_weapon(raw, &mut work, &mut add_imc);
                }
            }
            PreviewSpec::HeldProp { model_main } => {
                seed_weapon(*model_main, &mut work, &mut add_imc);
            }
            PreviewSpec::Mount { model_chara, forms } => {
                let list: Vec<[u32; 4]> = if forms.is_empty() {
                    vec![*model_chara]
                } else {
                    forms.iter().map(|f| f.model_chara).collect()
                };
                for mc in list {
                    seed_chara(mc, &mut work, &mut add_imc, Some("mount.pap"));
                }
            }
            PreviewSpec::Companion { model_chara, forms } => {
                let list: Vec<[u32; 4]> = if forms.is_empty() {
                    vec![*model_chara]
                } else {
                    forms.iter().map(|f| f.model_chara).collect()
                };
                for mc in list {
                    seed_chara(mc, &mut work, &mut add_imc, Some("monster.pap"));
                }
            }
            PreviewSpec::Ornament { model_chara, forms } => {
                let list: Vec<[u32; 4]> = if forms.is_empty() {
                    vec![*model_chara]
                } else {
                    forms.iter().map(|f| f.model_chara).collect()
                };
                for mc in list {
                    seed_chara(mc, &mut work, &mut add_imc, None);
                }
            }
            PreviewSpec::Barding { parts } => {
                has_barding = true;
                for (raw, part, bit) in [
                    (parts[0], "met", 0u8),
                    (parts[1], "top", 1u8),
                    (parts[2], "sho", 4u8),
                ] {
                    let eid = ((raw & 0xFFFF) as u16).max(1);
                    let variant = (((raw >> 16) & 0xFFFF) as u16).max(1);
                    add_imc(
                        format!("chara/demihuman/d0001/obj/equipment/e{eid:04}/e{eid:04}.imc"),
                        ImcConsumer {
                            variant,
                            part_bit: bit,
                            vfx_template: Some(format!(
                                "chara/demihuman/d0001/obj/equipment/e{eid:04}/vfx/eff/ve{{vfx}}.avfx"
                            )),
                            models: vec![format!(
                                "chara/demihuman/d0001/obj/equipment/e{eid:04}/model/d0001e{eid:04}_{part}.mdl"
                            )],
                        },
                    );
                }
            }
            PreviewSpec::Indoor {
                housing_key,
                housing_keys,
            } => {
                let keys = if housing_keys.is_empty() {
                    std::slice::from_ref(housing_key)
                } else {
                    housing_keys.as_slice()
                };
                for &k in keys {
                    work.push(Work::Sgb(format!(
                        "bgcommon/hou/indoor/general/{k:04}/asset/fun_b0_m{k:04}.sgb"
                    )));
                }
            }
            PreviewSpec::Outdoor {
                housing_key,
                housing_keys,
            } => {
                let keys = if housing_keys.is_empty() {
                    std::slice::from_ref(housing_key)
                } else {
                    housing_keys.as_slice()
                };
                for &k in keys {
                    work.push(Work::Sgb(format!(
                        "bgcommon/hou/outdoor/general/{k:04}/asset/gar_b0_m{k:04}.sgb"
                    )));
                }
            }
            PreviewSpec::Customize {
                feature_kind,
                feature_id,
                feature_ids,
            } => {
                let ids = if feature_ids.is_empty() {
                    std::slice::from_ref(feature_id)
                } else {
                    feature_ids.as_slice()
                };
                for &fid in ids {
                    if feature_kind == "facepaint" {
                        work.push(Work::Raw(format!(
                            "chara/common/texture/decal_face/_decal_{fid}.tex"
                        )));
                    } else if feature_kind == "hairstyle" {
                        for race in 1u8..=18 {
                            work.push(Work::Mdl {
                                path: format!(
                                    "chara/human/c{race:02}01/obj/hair/h{fid:04}/model/c{race:02}01h{fid:04}_hir.mdl"
                                ),
                                variant: Some(1),
                            });
                            work.push(Work::Raw(format!(
                                "chara/human/c{race:02}01/skeleton/hair/h{fid:04}/skl_c{race:02}01h{fid:04}.sklb"
                            )));
                        }
                    }
                }
            }
            PreviewSpec::Emote {} => {}
            // Every outfit member has its own equipment record in this same catalog.
            PreviewSpec::Outfit {} => {}
        }
    }

    if has_barding {
        // Ensure chocobo base body parts and skeleton are present alongside barding pieces.
        work.push(Work::Raw(
            "chara/demihuman/d0001/skeleton/base/b0001/skl_d0001b0001.sklb".into(),
        ));
        for (part, bit) in [("met", 0u8), ("top", 1), ("glv", 2), ("dwn", 3), ("sho", 4)] {
            add_imc(
                "chara/demihuman/d0001/obj/equipment/e0001/e0001.imc".into(),
                ImcConsumer {
                    variant: 1,
                    part_bit: bit,
                    vfx_template: None,
                    models: vec![format!(
                        "chara/demihuman/d0001/obj/equipment/e0001/model/d0001e0001_{part}.mdl"
                    )],
                },
            );
        }
    }

    for (path, consumers) in imc_groups {
        work.push(Work::Imc {
            path,
            consumers: consumers.into_iter().collect(),
        });
    }
    for (path, consumers) in est_groups {
        work.push(Work::Est {
            path,
            consumers: consumers.into_iter().collect(),
        });
    }

    work
}

fn seed_equipment(
    slot: u8,
    raw: u64,
    add_imc: &mut impl FnMut(String, ImcConsumer),
    add_est: &mut impl FnMut(String, EstConsumer),
) {
    let id = (raw & 0xFFFF) as u16;
    let variant = ((raw >> 16) & 0xFFFF) as u16;
    if id == 0 {
        return;
    }

    let is_acc = matches!(slot, 9..=12);
    let (part, bit) = match slot {
        3 => ("met", 0),
        5 => ("glv", 2),
        7 | 18 => ("dwn", 3),
        8 => ("sho", 4),
        9 => ("ear", 0),
        10 => ("nek", 1),
        11 => ("wrs", 2),
        12 => ("rir", 3),
        _ => ("top", 1),
    };

    if is_acc {
        let models = (1u8..=18)
            .map(|r| format!("chara/accessory/a{id:04}/model/c{r:02}01a{id:04}_{part}.mdl"))
            .collect();
        add_imc(
            format!("chara/accessory/a{id:04}/a{id:04}.imc"),
            ImcConsumer {
                variant,
                part_bit: bit,
                vfx_template: None,
                models,
            },
        );
    } else {
        if part == "met" || part == "top" {
            let table = if part == "met" {
                "chara/xls/charadb/extra_met.est"
            } else {
                "chara/xls/charadb/extra_top.est"
            };
            for race in 1u16..=18 {
                add_est(
                    table.to_owned(),
                    EstConsumer {
                        race: race * 100 + 1,
                        set: id,
                    },
                );
            }
        }
        let models = (1u8..=18)
            .map(|r| format!("chara/equipment/e{id:04}/model/c{r:02}01e{id:04}_{part}.mdl"))
            .collect();
        add_imc(
            format!("chara/equipment/e{id:04}/e{id:04}.imc"),
            ImcConsumer {
                variant,
                part_bit: bit,
                vfx_template: Some(format!("chara/equipment/e{id:04}/vfx/eff/ve{{vfx}}.avfx")),
                models,
            },
        );
    }
}

fn seed_weapon(raw: u64, work: &mut Vec<Work>, add_imc: &mut impl FnMut(String, ImcConsumer)) {
    let w = (raw & 0xFFFF) as u16;
    let b = ((raw >> 16) & 0xFFFF) as u16;
    let variant = ((raw >> 32) & 0xFFFF) as u16;
    if w == 0 {
        return;
    }
    work.push(Work::Raw(format!(
        "chara/weapon/w{w:04}/skeleton/base/b0001/skl_w{w:04}b0001.sklb"
    )));
    add_imc(
        format!("chara/weapon/w{w:04}/obj/body/b{b:04}/b{b:04}.imc"),
        ImcConsumer {
            variant,
            part_bit: 0,
            vfx_template: Some(format!(
                "chara/weapon/w{w:04}/obj/body/b{b:04}/vfx/eff/vw{{vfx}}.avfx"
            )),
            models: vec![format!(
                "chara/weapon/w{w:04}/obj/body/b{b:04}/model/w{w:04}b{b:04}.mdl"
            )],
        },
    );
}

fn seed_chara(
    mc: [u32; 4],
    work: &mut Vec<Work>,
    add_imc: &mut impl FnMut(String, ImcConsumer),
    animation_pap: Option<&str>,
) {
    let [kind, m, b, v] = mc;
    if m == 0 {
        return;
    }
    let variant = (v as u16).max(1);
    if kind == 2 {
        if let Some(pap) = animation_pap {
            for body in [b.max(1), 1] {
                work.push(Work::Raw(format!(
                    "chara/demihuman/d{m:04}/animation/a{body:04}/bt_common/resident/{pap}"
                )));
            }
        }
        work.push(Work::Raw(format!(
            "chara/demihuman/d{m:04}/skeleton/base/b0001/skl_d{m:04}b0001.sklb"
        )));
        let imc = format!("chara/demihuman/d{m:04}/obj/equipment/e{b:04}/e{b:04}.imc");
        let vfx = format!("chara/demihuman/d{m:04}/obj/equipment/e{b:04}/vfx/eff/ve{{vfx}}.avfx");
        for (part, bit) in [("met", 0u8), ("top", 1), ("glv", 2), ("dwn", 3), ("sho", 4)] {
            add_imc(
                imc.clone(),
                ImcConsumer {
                    variant,
                    part_bit: bit,
                    vfx_template: Some(vfx.clone()),
                    models: vec![format!(
                        "chara/demihuman/d{m:04}/obj/equipment/e{b:04}/model/d{m:04}e{b:04}_{part}.mdl"
                    )],
                },
            );
        }
    } else {
        if let Some(pap) = animation_pap {
            for body in [b.max(1), 1] {
                work.push(Work::Raw(format!(
                    "chara/monster/m{m:04}/animation/a{body:04}/bt_common/resident/{pap}"
                )));
            }
        }
        work.push(Work::Raw(format!(
            "chara/monster/m{m:04}/skeleton/base/b0001/skl_m{m:04}b0001.sklb"
        )));
        add_imc(
            format!("chara/monster/m{m:04}/obj/body/b{b:04}/b{b:04}.imc"),
            ImcConsumer {
                variant,
                part_bit: 0,
                vfx_template: Some(format!(
                    "chara/monster/m{m:04}/obj/body/b{b:04}/vfx/eff/vm{{vfx}}.avfx"
                )),
                models: vec![format!(
                    "chara/monster/m{m:04}/obj/body/b{b:04}/model/m{m:04}b{b:04}.mdl"
                )],
            },
        );
    }
}

fn parse_est_table(bytes: &[u8]) -> Result<HashMap<u32, u16>> {
    anyhow::ensure!(bytes.len() >= 4, "truncated EST table");
    let count = u32::from_le_bytes(bytes[..4].try_into()?) as usize;
    anyhow::ensure!(
        count <= (1 << 20) && bytes.len() == 4 + 6 * count,
        "invalid EST table length"
    );
    let keys = &bytes[4..4 + 4 * count];
    anyhow::ensure!(
        keys.chunks_exact(4)
            .map(|key| u32::from_le_bytes(key.try_into().unwrap()))
            .is_sorted(),
        "unordered EST table"
    );
    let values = &bytes[4 + 4 * count..];
    let mut table = HashMap::with_capacity(count);
    for (i, key) in keys.chunks_exact(4).enumerate() {
        let key = u32::from_le_bytes(key.try_into()?);
        let value = u16::from_le_bytes([values[2 * i], values[2 * i + 1]]);
        if let Some(previous) = table.insert(key, value) {
            anyhow::ensure!(previous == value, "ambiguous EST entry ({key:#010x})");
        }
    }
    Ok(table)
}

async fn process_work(state: Arc<CrawlState>, work: Work) -> Result<Vec<Work>> {
    match work {
        Work::Raw(path) => {
            let path = normalize_game_ref(&path);
            if !path.contains('/') || state.already_stored(&path) {
                return Ok(Vec::new());
            }
            if let Some(bytes) = read_optional(&state.sqpack, &path).await? {
                state.store_asset(&path, bytes).await?;
            }
            Ok(Vec::new())
        }

        Work::Embedded { path, bytes } => {
            let path = normalize_game_ref(&path);
            if !state.already_stored(&path) {
                state.store_asset(&path, bytes).await?;
            }
            Ok(Vec::new())
        }

        Work::Imc { path, consumers } => {
            let path = normalize_game_ref(&path);
            let bytes = read_optional(&state.sqpack, &path).await?;
            let mut next = Vec::new();
            if let Some(bytes) = bytes {
                let parsed_info: Vec<(u16, Option<String>, Vec<String>)> = match Imc::parse(&bytes)
                {
                    Ok(imc) => consumers
                        .into_iter()
                        .map(|c| {
                            let entry = imc
                                .entry(c.variant, c.part_bit)
                                .or_else(|_| imc.entry(0, c.part_bit))
                                .ok();
                            let mat_variant = entry
                                .map(|e| u16::from(e.material_id))
                                .unwrap_or_else(|| c.variant.max(1));
                            let avfx = entry.filter(|e| e.vfx_id > 0).and_then(|e| {
                                c.vfx_template
                                    .as_deref()
                                    .map(|tpl| tpl.replace("{vfx}", &format!("{:04}", e.vfx_id)))
                            });
                            (mat_variant, avfx, c.models)
                        })
                        .collect(),
                    Err(err) => {
                        tracing::warn!(path = %path, error = %err, "failed to parse IMC");
                        consumers
                            .into_iter()
                            .map(|c| (c.variant.max(1), None, c.models))
                            .collect()
                    }
                };
                state.store_asset(&path, bytes).await?;
                for (mat_variant, avfx, models) in parsed_info {
                    if let Some(vfx_path) = avfx {
                        next.push(Work::Avfx(vfx_path));
                    }
                    for model in models {
                        next.push(Work::Mdl {
                            path: model,
                            variant: Some(mat_variant),
                        });
                    }
                }
            } else {
                for c in consumers {
                    let mat_variant = c.variant.max(1);
                    for model in c.models {
                        next.push(Work::Mdl {
                            path: model,
                            variant: Some(mat_variant),
                        });
                    }
                }
            }
            Ok(next)
        }

        Work::Sgb(path) => {
            let path = normalize_game_ref(&path);
            if !path.contains('/') {
                return Ok(Vec::new());
            }
            let Some(bytes) = read_optional(&state.sqpack, &path).await? else {
                return Ok(Vec::new());
            };
            let mut next = Vec::new();
            match Sgb::parse(&bytes) {
                Ok(sgb) => {
                    for dep in sgb.dependencies() {
                        let Ok(raw) = std::str::from_utf8(dep.path) else {
                            continue;
                        };
                        let dep_path = normalize_game_ref(raw);
                        if !dep_path.contains('/') {
                            continue;
                        }
                        match dep.kind {
                            DependencyKind::SharedGroup => next.push(Work::Sgb(dep_path)),
                            DependencyKind::Model => next.push(Work::Mdl {
                                path: dep_path,
                                variant: None,
                            }),
                            DependencyKind::Collision => {}
                        }
                    }
                }
                Err(err) => {
                    tracing::warn!(path = %path, error = %err, "failed to parse SGB");
                }
            }
            state.store_asset(&path, bytes).await?;
            Ok(next)
        }

        Work::Mdl { path, variant } => {
            let path = normalize_game_ref(&path);
            if !path.contains('/') {
                return Ok(Vec::new());
            }
            let cached_mats = state
                .mdl_materials
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .get(&path)
                .cloned();

            let mats = if let Some(mats) = cached_mats {
                mats
            } else {
                let Some(bytes) = read_optional(&state.sqpack, &path).await? else {
                    return Ok(Vec::new());
                };
                let parsed = match Mdl::parse(&bytes) {
                    Ok(mdl) => (0..mdl.material_count())
                        .filter_map(|i| mdl.material(i).ok())
                        .filter_map(|raw| std::str::from_utf8(raw).ok().map(str::to_owned))
                        .collect::<Vec<_>>(),
                    Err(err) => {
                        tracing::warn!(path = %path, error = %err, "failed to parse MDL");
                        Vec::new()
                    }
                };
                state.store_asset(&path, bytes).await?;
                state
                    .mdl_materials
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .insert(path.clone(), parsed.clone());
                parsed
            };

            let mut next = Vec::with_capacity(mats.len());
            for mat_ref in mats {
                let candidates = material_paths(&path, &mat_ref, variant);
                if !candidates.is_empty() {
                    next.push(Work::MtrlCandidates(candidates));
                }
            }
            Ok(next)
        }

        Work::MtrlCandidates(candidates) => {
            for candidate in candidates {
                let path = normalize_game_ref(&candidate);
                if !path.contains('/') {
                    continue;
                }
                if state.already_stored(&path) {
                    return Ok(Vec::new());
                }
                let Some(bytes) = read_optional(&state.sqpack, &path).await? else {
                    continue;
                };
                let mut next = Vec::new();
                match Mtrl::parse(&bytes) {
                    Ok(mtrl) => {
                        if let Ok(pkg_bytes) = mtrl.shader_package()
                            && let Ok(pkg) = std::str::from_utf8(pkg_bytes)
                        {
                            let pkg = normalize_game_ref(pkg);
                            if !pkg.is_empty() {
                                next.push(Work::Raw(format!("shader/sm5/shpk/{pkg}")));
                            }
                        }
                        for i in 0..mtrl.texture_count() {
                            if let Ok(tex) = mtrl.texture(i)
                                && let Ok(raw) = std::str::from_utf8(tex.path)
                            {
                                let tex_path = normalize_game_ref(raw);
                                if tex_path.contains('/') {
                                    next.push(Work::Raw(tex_path));
                                }
                            }
                        }
                    }
                    Err(err) => {
                        tracing::warn!(path = %path, error = %err, "failed to parse MTRL");
                    }
                }
                state.store_asset(&path, bytes).await?;
                return Ok(next);
            }
            Ok(Vec::new())
        }

        Work::Est { path, consumers } => {
            let path = normalize_game_ref(&path);
            let Some(bytes) = read_optional(&state.sqpack, &path).await? else {
                return Ok(Vec::new());
            };
            let table = parse_est_table(&bytes)?;
            state.store_asset(&path, bytes).await?;
            let (kind, prefix) = if path.ends_with("extra_met.est") {
                ("met", 'm')
            } else {
                ("top", 't')
            };
            let mut next = Vec::new();
            for consumer in consumers {
                let key = (u32::from(consumer.race) << 16) | u32::from(consumer.set);
                let Some(id) = table.get(&key).copied().filter(|id| *id != 0) else {
                    continue;
                };
                next.push(Work::Raw(format!(
                    "chara/human/c{:04}/skeleton/{kind}/{prefix}{id:04}/skl_c{:04}{prefix}{id:04}.sklb",
                    consumer.race, consumer.race
                )));
            }
            Ok(next)
        }

        Work::Avfx(path) => {
            let path = normalize_game_ref(&path);
            if !path.contains('/') || state.already_stored(&path) {
                return Ok(Vec::new());
            }
            let Some(bytes) = read_optional(&state.sqpack, &path).await? else {
                return Ok(Vec::new());
            };
            let mut next = Vec::new();
            match Avfx::parse(&bytes) {
                Ok(avfx) => {
                    for raw in avfx.textures {
                        if let Ok(s) = std::str::from_utf8(raw) {
                            let tex_path = normalize_game_ref(s);
                            if tex_path.contains('/') {
                                next.push(Work::Raw(tex_path));
                            }
                        }
                    }
                }
                Err(err) => {
                    tracing::warn!(path = %path, error = %err, "failed to parse AVFX");
                }
            }
            state.store_asset(&path, bytes).await?;
            Ok(next)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::{ItemRecord, ItemsDoc, PreviewSpec};

    #[test]
    fn seed_work_publishes_companion_pap_and_equipment_est_consumers() {
        let items = ItemsDoc {
            items: vec![
                ItemRecord {
                    id: 28624,
                    icon: None,
                    portrait: None,
                    orchestrion: None,
                    preview: Some(PreviewSpec::Companion {
                        model_chara: [3, 8324, 1, 1],
                        forms: vec![],
                    }),
                },
                ItemRecord {
                    id: 25726,
                    icon: None,
                    portrait: None,
                    orchestrion: None,
                    preview: Some(PreviewSpec::Equipment {
                        slot: 3,
                        model_main: 197003,
                        model_sub: None,
                    }),
                },
            ],
        };
        let work = build_seed_work(&items);
        assert!(work.contains(&Work::Raw(
            "chara/monster/m8324/animation/a0001/bt_common/resident/monster.pap".into()
        )));
        assert!(work.contains(&Work::Raw(
            "bgcommon/nature/detail/texture/detail_d_array.tex".into()
        )));
        assert!(work.contains(&Work::Raw(
            "bgcommon/nature/detail/texture/detail_n_array.tex".into()
        )));
        let est = work
            .iter()
            .find_map(|work| match work {
                Work::Est { path, consumers }
                    if path == "chara/xls/charadb/extra_met.est" =>
                {
                    Some(consumers)
                }
                _ => None,
            })
            .expect("extra_met.est consumers");
        assert!(est.contains(&EstConsumer { race: 201, set: 395 }));
        assert!(est.contains(&EstConsumer { race: 1401, set: 395 }));
    }

    #[test]
    fn action_manifest_work_embeds_program_and_seeds_every_bundle_file() {
        let directory = tempfile::tempdir().unwrap();
        std::fs::write(
            directory.path().join("52294.json"),
            serde_json::json!({
                "bundle": {"files": {"chara/action/a.tmb": "a"}},
                "programs": [{"bundle": {"files": {"chara/action/b.pap": "b"}}}],
                "targets": [{"programs": [{"bundle": {"files": {"chara/action/c.avfx": "c"}}}]}]
            })
            .to_string(),
        )
        .unwrap();
        let work = build_action_work(directory.path()).unwrap();
        assert!(work.contains(&Work::Raw("chara/action/a.tmb".into())));
        assert!(work.contains(&Work::Raw("chara/action/b.pap".into())));
        assert!(work.contains(&Work::Raw("chara/action/c.avfx".into())));
        assert!(work.iter().any(|work| matches!(work, Work::Embedded { path, .. } if path == "_actions/52294.json")));
    }

    #[test]
    fn est_table_maps_race_and_set_to_exact_partial_id() {
        let mut bytes = Vec::new();
        bytes.extend_from_slice(&2u32.to_le_bytes());
        bytes.extend_from_slice(&((201u32 << 16) | 395).to_le_bytes());
        bytes.extend_from_slice(&((1401u32 << 16) | 395).to_le_bytes());
        bytes.extend_from_slice(&395u16.to_le_bytes());
        bytes.extend_from_slice(&396u16.to_le_bytes());
        let table = parse_est_table(&bytes).unwrap();
        assert_eq!(table[&((201 << 16) | 395)], 395);
        assert_eq!(table[&((1401 << 16) | 395)], 396);
        assert_eq!(table.get(&((101 << 16) | 395)), None);
    }

    #[test]
    fn est_table_rejects_unordered_or_truncated_input() {
        let mut unordered = Vec::new();
        unordered.extend_from_slice(&2u32.to_le_bytes());
        unordered.extend_from_slice(&2u32.to_le_bytes());
        unordered.extend_from_slice(&1u32.to_le_bytes());
        unordered.extend_from_slice(&0u16.to_le_bytes());
        unordered.extend_from_slice(&0u16.to_le_bytes());
        assert!(parse_est_table(&unordered).is_err());
        assert!(parse_est_table(&[1, 0, 0, 0]).is_err());
    }
}
