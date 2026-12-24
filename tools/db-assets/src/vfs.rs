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
    data::{ItemsDoc, NpcRecord, PreviewSpec},
    paths::{material_paths, normalize_game_ref},
    shpk,
    sqpack::{SharedSqPack, read_optional},
    ui::Ui,
};

const CHILD_RACE_CODES: &[u16] = &[104, 204, 504, 604, 804, 1304, 1404];
const CHILD_SKIN_RACE_CODES: &[u16] = &[104, 804, 1304, 1404];

const SHARED_TABLES: &[&str] = &[
    "chara/xls/weapontype/attach.wtd",
    "chara/xls/weapontype/motion.wtd",
    "chara/xls/animation/paploadtable.plt",
    "chara/base_material/stainingtemplate.stm",
    "chara/base_material/stainingtemplate_gud.stm",
    "chara/xls/charamake/human.cmp",
    "chara/xls/bonedeformer/human.pbd",
    "chara/xls/equipmentparameter/equipmentparameter.eqp",
    "chara/xls/equipmentparameter/gimmickparameter.gmp",
    "chara/common/texture/-toon.tex",
    "chara/common/texture/offscreen_reflection.tex",
    "chara/common/texture/sphere_d_array.tex",
    "chara/common/texture/tile_norm_array.tex",
    "chara/common/texture/tile_orb_array.tex",
    "common/graphics/chara_shader_param.spm",
    "common/graphics/texture/-caustics.tex",
    "common/graphics/texture/-output_lut_p.tex",
    "common/graphics/texture/-sss_kernel_ssst.tex",
    "bgcommon/nature/sky/ambient/skylight.amb",
    "bgcommon/nature/star/texture/star1.tex",
    "bgcommon/nature/moon/texture/moon.tex",
    "bgcommon/nature/detail/texture/detail_d_array.tex",
    "bgcommon/nature/detail/texture/detail_n_array.tex",
];

const WEAPON_STANCE_BT_STYLES: &[&str] = &[
    "bt_2ax_emp",
    "bt_2ax_sld",
    "bt_2bk_emp",
    "bt_2bw_emp",
    "bt_2cb_emp",
    "bt_2ff_emp",
    "bt_2gb_emp",
    "bt_2gl_emp",
    "bt_2gn_emp",
    "bt_2js_emp",
    "bt_2km_emp",
    "bt_2kt_emp",
    "bt_2rp_emp",
    "bt_2sp_emp",
    "bt_2sp_sld",
    "bt_2st_emp",
    "bt_2sw_emp",
    "bt_alc_emp",
    "bt_arm_emp",
    "bt_axe_emp",
    "bt_axe_sld",
    "bt_bld_bld",
    "bt_blk_emp",
    "bt_brs_plt",
    "bt_chk_chk",
    "bt_clw_clw",
    "bt_cok_emp",
    "bt_dgr_dgr",
    "bt_emp_emp",
    "bt_fel_emp",
    "bt_fsh_emp",
    "bt_gdt_emp",
    "bt_gld_emp",
    "bt_jst_emp",
    "bt_jst_sld",
    "bt_lth_emp",
    "bt_min_emp",
    "bt_nin_nin",
    "bt_rod_emp",
    "bt_sew_emp",
    "bt_stf_emp",
    "bt_stf_sld",
    "bt_swd_emp",
    "bt_swd_sld",
    "bt_swd_swd",
    "bt_wod_emp",
];

const STYLE1_BT_STYLES: &[&str] = &["bt_nin_nin", "bt_bld_bld"];

const CRAFT_BT_STYLES: &[&str] = &[
    "bt_alc_emp",
    "bt_arm_emp",
    "bt_blk_emp",
    "bt_cok_emp",
    "bt_gld_emp",
    "bt_lth_emp",
    "bt_sew_emp",
    "bt_wod_emp",
];

const GATHER_BT_STYLES: &[&str] = &["bt_min_emp", "bt_fel_emp"];
const FISHING_BT_STYLES: &[&str] = &["bt_fsh_emp"];

const COMMON_POSE_PAPS: &[&str] = &[
    "resident/idle.pap",
    "resident/move_a.pap",
    "emote/pose01_loop.pap",
    "emote/pose01_start.pap",
    "emote/pose02_loop.pap",
    "emote/pose02_start.pap",
    "emote/pose03_loop.pap",
    "emote/pose03_start.pap",
    "emote/pose04_loop.pap",
    "emote/pose04_start.pap",
    "emote/pose05_loop.pap",
    "emote/pose05_start.pap",
    "emote/pose06_loop.pap",
    "emote/pose06_start.pap",
];

const BATTLE_POSE_PAPS: &[&str] = &[
    "resident/idle.pap",
    "resident/move_a.pap",
    "emote/b_pose01_loop.pap",
    "emote/b_pose01_start.pap",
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
    CharaAnim {
        kind: u32,
        model: u32,
        body: u32,
        candidates: Vec<&'static str>,
    },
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
            Work::CharaAnim {
                kind, model, body, ..
            } => {
                let pfx = if *kind == 2 { 'd' } else { 'm' };
                format!("anim  {pfx}{model:04} a{:04}", (*body).max(1))
            }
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

struct PltTable {
    bytes: Vec<u8>,
    style_strings_offset: usize,
    redir_start: usize,
    entry_index: HashMap<(String, String), usize>,
    skels: HashMap<(u32, u16), (u16, [u32; 40])>,
}

impl PltTable {
    fn parse(bytes: Vec<u8>) -> Option<Self> {
        if bytes.len() < 16 {
            return None;
        }
        let entry_count = u16::from_le_bytes([bytes[0], bytes[1]]) as usize;
        let skel_count = u16::from_le_bytes([bytes[2], bytes[3]]) as usize;
        let style_strings_offset =
            u32::from_le_bytes([bytes[8], bytes[9], bytes[10], bytes[11]]) as usize;
        let pap_strings_offset =
            u32::from_le_bytes([bytes[12], bytes[13], bytes[14], bytes[15]]) as usize;
        let skel_start = 16usize.checked_add(entry_count.checked_mul(12)?)?;
        let redir_start = skel_start.checked_add(skel_count.checked_mul(0xa8)?)?;
        if bytes.len() < redir_start
            || style_strings_offset > bytes.len()
            || pap_strings_offset > bytes.len()
        {
            return None;
        }

        let read_cstr = |start: usize| -> String {
            if start >= bytes.len() {
                return String::new();
            }
            let end = bytes[start..]
                .iter()
                .position(|&b| b == 0)
                .map(|p| start + p)
                .unwrap_or(bytes.len());
            String::from_utf8_lossy(&bytes[start..end]).into_owned()
        };

        let mut entry_index = HashMap::with_capacity(entry_count);
        for i in 0..entry_count {
            let off = 16 + i * 12;
            let soff =
                u32::from_le_bytes([bytes[off + 4], bytes[off + 5], bytes[off + 6], bytes[off + 7]])
                    as usize;
            let poff = u32::from_le_bytes([
                bytes[off + 8],
                bytes[off + 9],
                bytes[off + 10],
                bytes[off + 11],
            ]) as usize;
            let style = read_cstr(style_strings_offset.saturating_add(soff));
            let pap = read_cstr(pap_strings_offset.saturating_add(poff));
            entry_index.insert((style, pap), i);
        }

        let mut skels = HashMap::with_capacity(skel_count);
        for idx in 0..skel_count {
            let off = skel_start + idx * 0xa8;
            let key = u32::from_le_bytes([bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]]);
            let aid = u16::from_le_bytes([bytes[off + 4], bytes[off + 5]]);
            let base_blk = u16::from_le_bytes([bytes[off + 6], bytes[off + 7]]);
            let mut bitmap = [0u32; 40];
            for (w, slot) in bitmap.iter_mut().enumerate() {
                let b_off = off + 8 + w * 4;
                *slot = u32::from_le_bytes([
                    bytes[b_off],
                    bytes[b_off + 1],
                    bytes[b_off + 2],
                    bytes[b_off + 3],
                ]);
            }
            skels.insert((key, aid), (base_blk, bitmap));
        }

        Some(Self {
            bytes,
            style_strings_offset,
            redir_start,
            entry_index,
            skels,
        })
    }

    fn resolve_chara(
        &self,
        mc_kind: u32,
        model: u32,
        style: &str,
        rel_no_ext: &str,
        aid: u16,
    ) -> Option<(u32, u32, u16, String)> {
        let plt_kind = if mc_kind == 2 { 2u32 } else { 1u32 };
        let idx = self
            .entry_index
            .get(&(style.to_owned(), rel_no_ext.to_owned()))
            .copied()
            .or_else(|| {
                let (dir, _) = rel_no_ext.split_once('/')?;
                self.entry_index
                    .get(&(style.to_owned(), format!("{dir}/*")))
                    .copied()
            })?;

        let skel_key = (plt_kind << 16) | (model & 0xffff);
        let (base_blk, bitmap) = self.skels.get(&(skel_key, aid))?;
        let blk = idx >> 2;
        let sub = idx & 3;
        let w32 = blk >> 5;
        let bit32 = blk & 31;
        if w32 >= bitmap.len() || ((bitmap[w32] >> bit32) & 1) == 0 {
            return None;
        }
        let mut rank = 0usize;
        for word in &bitmap[..w32] {
            rank += word.count_ones() as usize;
        }
        if bit32 > 0 {
            rank += (bitmap[w32] & ((1u32 << bit32) - 1)).count_ones() as usize;
        }
        let slot = ((usize::from(*base_blk) + rank) << 2) + sub;
        let roff = self.redir_start.checked_add(slot.checked_mul(8)?)?;
        if roff + 8 > self.bytes.len() {
            return None;
        }
        let tkey = u32::from_le_bytes([
            self.bytes[roff],
            self.bytes[roff + 1],
            self.bytes[roff + 2],
            self.bytes[roff + 3],
        ]);
        let taid = u16::from_le_bytes([self.bytes[roff + 4], self.bytes[roff + 5]]);
        let tsoff = u16::from_le_bytes([self.bytes[roff + 6], self.bytes[roff + 7]]) as usize;
        let tkind = tkey >> 16;
        let tid = tkey & 0xffff;
        let target_mc_kind = match tkind {
            1 => 3,
            2 => 2,
            _ => return None,
        };
        if tid == 0 {
            return None;
        }
        let start = self.style_strings_offset.saturating_add(tsoff);
        let tstyle = if start < self.bytes.len() {
            let end = self.bytes[start..]
                .iter()
                .position(|&b| b == 0)
                .map(|p| start + p)
                .unwrap_or(self.bytes.len());
            String::from_utf8_lossy(&self.bytes[start..end]).into_owned()
        } else {
            String::new()
        };
        let resolved_style = if tstyle.is_empty() {
            style.to_owned()
        } else {
            tstyle
        };
        Some((target_mc_kind, tid, taid.max(1), resolved_style))
    }
}

struct CrawlState {
    sqpack: SharedSqPack,
    assets_dir: PathBuf,
    extracted: Mutex<BTreeMap<String, String>>,
    mdl_materials: Mutex<HashMap<String, Vec<String>>>,
    plt_table: tokio::sync::OnceCell<Option<Arc<PltTable>>>,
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

    async fn load_plt(&self) -> Result<Option<Arc<PltTable>>> {
        let cell = self
            .plt_table
            .get_or_try_init(|| async {
                let bytes = read_optional(&self.sqpack, "chara/xls/animation/paploadtable.plt")
                    .await?;
                Ok::<_, anyhow::Error>(bytes.and_then(PltTable::parse).map(Arc::new))
            })
            .await?;
        Ok(cell.clone())
    }
}

pub async fn extract_vfs(
    sqpack: SharedSqPack,
    assets_dir: &Path,
    items: &ItemsDoc,
    npcs: &[NpcRecord],
    game_version: String,
    jobs: usize,
    ui: &Ui,
) -> Result<()> {
    let assets_owned = assets_dir.to_path_buf();
    let existing_human_paths = tokio::task::spawn_blocking(move || -> Result<Vec<String>> {
        let Some(manifest) = Manifest::load_optional(&assets_owned)? else {
            return Ok(Vec::new());
        };
        btree::collect_paths_with_prefix(&assets_owned, &manifest.vfs_root, "chara/human/")
    })
    .await
    .context("existing VFS path scan panicked")??;
    crawl_and_commit(
        sqpack,
        assets_dir,
        build_seed_work_with_existing(items, npcs, &existing_human_paths),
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
        plt_table: tokio::sync::OnceCell::new(),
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
    prefix: &str,
    game_version: String,
    jobs: usize,
    ui: &Ui,
) -> Result<()> {
    let initial = build_action_work(manifests_dir, prefix)?;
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

fn build_action_work(manifests_dir: &Path, prefix: &str) -> Result<Vec<Work>> {
    let clean_prefix = prefix.trim().trim_matches('/');
    if clean_prefix.is_empty() || clean_prefix.contains("..") {
        anyhow::bail!("invalid action manifest prefix {prefix:?}");
    }
    let mut work = Vec::new();
    let mut paths = std::collections::BTreeSet::new();
    for entry in std::fs::read_dir(manifests_dir)? {
        let entry = entry?;
        let path = entry.path();
        if path.extension().and_then(|value| value.to_str()) != Some("json") {
            continue;
        }
        let manifest_id = path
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
            if let Some(skels) = bundle.get("papSkeletons").and_then(serde_json::Value::as_object) {
                for skel in skels.values().filter_map(serde_json::Value::as_str) {
                    paths.insert(skel.to_owned());
                }
            }
        }
        work.push(Work::Embedded {
            path: format!("{clean_prefix}/{manifest_id}.json"),
            bytes,
        });
    }
    work.extend(paths.into_iter().map(Work::Raw));
    Ok(work)
}

#[cfg_attr(not(test), allow(dead_code))]
fn build_seed_work(items: &ItemsDoc, npcs: &[NpcRecord]) -> Vec<Work> {
    build_seed_work_with_existing(items, npcs, &[])
}

fn build_seed_work_with_existing(
    items: &ItemsDoc,
    npcs: &[NpcRecord],
    existing_human_paths: &[String],
) -> Vec<Work> {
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
    seed_weapon_stance_paps(&mut work);

    // EQDP also covers NPC bodies without a standalone child skin or skeleton.
    for race in (1..=18)
        .map(|id| id * 100 + 1)
        .chain(CHILD_RACE_CODES.iter().copied())
        .chain([704, 9104, 9204])
    {
        for domain in ["equipment", "accessory"] {
            work.push(Work::Raw(format!(
                "chara/xls/charadb/{domain}deformerparameter/c{race:04}.eqdp"
            )));
        }
    }
    // Probe the renderer's three-digit weather IDs and byte-sized face paint IDs.
    for id in 1..=999 {
        for layer in ["cloud", "cloudside"] {
            work.push(Work::Raw(format!(
                "bgcommon/nature/cloud/texture/{layer}_{id:03}.tex"
            )));
        }
    }
    for id in 1..=u8::MAX {
        work.push(Work::Raw(format!(
            "chara/common/texture/decal_face/_decal_{id}.tex"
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
                seed_weapon(*model_main, &mut work, &mut add_imc);
                if let Some(sub_raw) = *model_sub {
                    if is_monk_glove_sub(*model_main, sub_raw) {
                        seed_equipment(5, sub_raw, &mut add_imc, &mut add_est);
                    } else {
                        seed_weapon(sub_raw, &mut work, &mut add_imc);
                    }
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
                    seed_chara(mc, &mut work, &mut add_imc, &["mount.pap"]);
                }
            }
            PreviewSpec::Companion { model_chara, forms } => {
                let list: Vec<[u32; 4]> = if forms.is_empty() {
                    vec![*model_chara]
                } else {
                    forms.iter().map(|f| f.model_chara).collect()
                };
                for mc in list {
                    seed_chara(mc, &mut work, &mut add_imc, &["monster.pap"]);
                }
            }
            PreviewSpec::Ornament { model_chara, forms } => {
                let list: Vec<[u32; 4]> = if forms.is_empty() {
                    vec![*model_chara]
                } else {
                    forms.iter().map(|f| f.model_chara).collect()
                };
                for mc in list {
                    seed_chara(mc, &mut work, &mut add_imc, &["ornament.pap"]);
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
                            let rc = u16::from(race) * 100 + 1;
                            add_est(
                                "chara/xls/charadb/hairskeletontemplate.est".to_owned(),
                                EstConsumer {
                                    race: rc,
                                    set: fid as u16,
                                },
                            );
                            work.push(Work::Mdl {
                                path: format!(
                                    "chara/human/c{rc:04}/obj/hair/h{fid:04}/model/c{rc:04}h{fid:04}_hir.mdl"
                                ),
                                variant: Some(1),
                            });
                            work.push(Work::Raw(format!(
                                "chara/human/c{rc:04}/skeleton/hair/h{fid:04}/skl_c{rc:04}h{fid:04}.sklb"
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

    if !npcs.is_empty() {
        for &rc in CHILD_RACE_CODES {
            work.push(Work::Raw(format!(
                "chara/human/c{rc:04}/skeleton/base/b0001/skl_c{rc:04}b0001.sklb"
            )));
            work.push(Work::Raw(format!(
                "chara/xls/attachoffset/c{rc:04}.atch"
            )));
        }
        work.push(Work::Raw(
            "chara/human/c0104/animation/a0001/bt_common/resident/idle.pap".into(),
        ));
        for &rc in CHILD_SKIN_RACE_CODES {
            work.push(Work::MtrlCandidates(vec![format!(
                "chara/human/c{rc:04}/obj/body/b0001/material/v0001/mt_c{rc:04}b0001_a.mtrl"
            )]));
        }
    }
    for npc in npcs {
        seed_npc(npc, &mut work, &mut add_imc, &mut add_est);
    }
    for path in existing_human_paths {
        if let Some(consumer) = parse_human_face_mdl_consumer(path) {
            add_est("chara/xls/charadb/faceskeletontemplate.est".to_owned(), consumer);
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
            for &race in CHILD_RACE_CODES {
                add_est(table.to_owned(), EstConsumer { race, set: id });
            }
        }
        let mut models: Vec<String> = (1u16..=18)
            .map(|r| format!("chara/equipment/e{id:04}/model/c{r:02}01e{id:04}_{part}.mdl"))
            .collect();
        models.extend(
            CHILD_RACE_CODES
                .iter()
                .map(|rc| format!("chara/equipment/e{id:04}/model/c{rc:04}e{id:04}_{part}.mdl")),
        );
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

fn is_monk_glove_sub(main_raw: u64, sub_raw: u64) -> bool {
    let main_w = (main_raw & 0xFFFF) as u16;
    let sub_id = (sub_raw & 0xFFFF) as u16;
    (1601..=1609).contains(&main_w) && sub_id >= 8800
}

fn seed_weapon_stance_paps(work: &mut Vec<Work>) {
    for race in 1u8..=18 {
        for &rel in COMMON_POSE_PAPS {
            work.push(Work::Raw(format!(
                "chara/human/c{race:02}01/animation/a0001/bt_common/{rel}"
            )));
        }
        for &style in WEAPON_STANCE_BT_STYLES {
            for &rel in BATTLE_POSE_PAPS {
                work.push(Work::Raw(format!(
                    "chara/human/c{race:02}01/animation/a0001/{style}/{rel}"
                )));
            }
        }
        for &style in STYLE1_BT_STYLES {
            work.push(Work::Raw(format!(
                "chara/human/c{race:02}01/animation/a0001/{style}/resident/style1.pap"
            )));
        }
        for &style in CRAFT_BT_STYLES {
            work.push(Work::Raw(format!(
                "chara/human/c{race:02}01/animation/a0001/{style}/resident/craft.pap"
            )));
        }
        for &style in GATHER_BT_STYLES {
            work.push(Work::Raw(format!(
                "chara/human/c{race:02}01/animation/a0001/{style}/resident/gather.pap"
            )));
        }
        for &style in FISHING_BT_STYLES {
            work.push(Work::Raw(format!(
                "chara/human/c{race:02}01/animation/a0001/{style}/resident/fishing.pap"
            )));
        }
    }
}

fn parse_plt_bt_styles(bytes: &[u8]) -> Vec<String> {
    if bytes.len() < 16 {
        return Vec::new();
    }
    let entry_count = u16::from_le_bytes([bytes[0], bytes[1]]) as usize;
    let style_str_base = u32::from_le_bytes([bytes[8], bytes[9], bytes[10], bytes[11]]) as usize;
    if bytes.len() < 16 + entry_count.saturating_mul(12) || style_str_base >= bytes.len() {
        return Vec::new();
    }
    let mut styles = std::collections::BTreeSet::new();
    for i in 0..entry_count {
        let off = 16 + i * 12;
        let soff = u32::from_le_bytes([
            bytes[off + 4],
            bytes[off + 5],
            bytes[off + 6],
            bytes[off + 7],
        ]) as usize;
        let start = style_str_base.saturating_add(soff);
        if start >= bytes.len() {
            continue;
        }
        let end = bytes[start..]
            .iter()
            .position(|&b| b == 0)
            .map(|p| start + p)
            .unwrap_or(bytes.len());
        if let Ok(style) = std::str::from_utf8(&bytes[start..end])
            && style.starts_with("bt_")
            && style != "bt_common"
        {
            styles.insert(style.to_owned());
        }
    }
    styles.into_iter().collect()
}

fn resolve_imc_vfx_path(vfx_template: &str, vfx_id: u16) -> String {
    if vfx_id >= 100 && vfx_template.starts_with("chara/weapon/") {
        format!("vfx/weapon/eff/vw{vfx_id:04}.avfx")
    } else {
        vfx_template.replace("{vfx}", &format!("{vfx_id:04}"))
    }
}

fn seed_weapon(raw: u64, work: &mut Vec<Work>, add_imc: &mut impl FnMut(String, ImcConsumer)) {
    let w = (raw & 0xFFFF) as u16;
    let b = ((raw >> 16) & 0xFFFF) as u16;
    let variant = ((raw >> 32) & 0xFFFF) as u16;
    if w == 0 || w == u16::MAX {
        return;
    }
    work.push(Work::Raw(format!(
        "chara/weapon/w{w:04}/skeleton/base/b0001/skl_w{w:04}b0001.sklb"
    )));
    work.push(Work::Raw(format!(
        "chara/weapon/w{w:04}/animation/a0001/wp_common/resident/weapon.pap"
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
    animation_paps: &[&'static str],
) {
    let [kind, m, b, v] = mc;
    if m == 0 {
        return;
    }
    let variant = (v as u16).max(1);
    if !animation_paps.is_empty() {
        work.push(Work::CharaAnim {
            kind,
            model: m,
            body: b,
            candidates: animation_paps.to_vec(),
        });
    }
    if kind == 2 {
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

fn race_code_from_parts_with_age(race: u8, tribe: u8, gender: u8, age: u8) -> u16 {
    let pair = match race {
        1 => u16::from(tribe.clamp(1, 2)),
        2 => 3,
        4 => 4,
        5 => 5,
        3 => 6,
        6 => 7,
        7 => 8,
        8 => 9,
        _ => 1,
    };
    let adult = (pair * 2 - 1 + u16::from(gender.min(1))) * 100 + 1;
    if age == 4 && CHILD_RACE_CODES.contains(&(adult + 3)) {
        adult + 3
    } else {
        adult
    }
}

fn seed_npc(
    npc: &NpcRecord,
    work: &mut Vec<Work>,
    add_imc: &mut impl FnMut(String, ImcConsumer),
    add_est: &mut impl FnMut(String, EstConsumer),
) {
    if npc.is_humanoid {
        if let Some(cust) = npc.customize {
            let race = cust[0];
            let gender = cust[1];
            let age = cust[2];
            let tribe = cust[4];
            if (1..=8).contains(&race) && gender <= 1 && (1..=16).contains(&tribe) {
                let rc = race_code_from_parts_with_age(race, tribe, gender, age);
                // ENpcBase.Face (cust[5]) is already the 1-based direct face file ID (e.g. f0003, f0201, c1601 f0005..f0008).
                let head = u16::from(cust[5]);
                if head > 0 {
                    add_est(
                        "chara/xls/charadb/faceskeletontemplate.est".to_owned(),
                        EstConsumer { race: rc, set: head },
                    );
                    work.push(Work::Mdl {
                        path: format!("chara/human/c{rc:04}/obj/face/f{head:04}/model/c{rc:04}f{head:04}_fac.mdl"),
                        variant: Some(1),
                    });
                    work.push(Work::Raw(format!(
                        "chara/human/c{rc:04}/skeleton/face/f{head:04}/skl_c{rc:04}f{head:04}.sklb"
                    )));
                    if (101..200).contains(&head) {
                        let base_head = head - 100;
                        add_est(
                            "chara/xls/charadb/faceskeletontemplate.est".to_owned(),
                            EstConsumer { race: rc, set: base_head },
                        );
                        work.push(Work::Mdl {
                            path: format!("chara/human/c{rc:04}/obj/face/f{base_head:04}/model/c{rc:04}f{base_head:04}_fac.mdl"),
                            variant: Some(1),
                        });
                        work.push(Work::Raw(format!(
                            "chara/human/c{rc:04}/skeleton/face/f{base_head:04}/skl_c{rc:04}f{base_head:04}.sklb"
                        )));
                    }
                    if race == 1 && tribe == 2 {
                        let mid = if gender == 1 { 201u16 } else { 101u16 };
                        add_est(
                            "chara/xls/charadb/faceskeletontemplate.est".to_owned(),
                            EstConsumer { race: mid, set: head },
                        );
                        work.push(Work::Mdl {
                            path: format!("chara/human/c{mid:04}/obj/face/f{head:04}/model/c{mid:04}f{head:04}_fac.mdl"),
                            variant: Some(1),
                        });
                        work.push(Work::Raw(format!(
                            "chara/human/c{mid:04}/skeleton/face/f{head:04}/skl_c{mid:04}f{head:04}.sklb"
                        )));
                    }
                }

                let hair = u16::from(cust[6]);
                if hair > 0 {
                    add_est(
                        "chara/xls/charadb/hairskeletontemplate.est".to_owned(),
                        EstConsumer { race: rc, set: hair },
                    );
                    work.push(Work::Mdl {
                        path: format!("chara/human/c{rc:04}/obj/hair/h{hair:04}/model/c{rc:04}h{hair:04}_hir.mdl"),
                        variant: Some(1),
                    });
                    work.push(Work::Raw(format!(
                        "chara/human/c{rc:04}/skeleton/hair/h{hair:04}/skl_c{rc:04}h{hair:04}.sklb"
                    )));
                    if (101..=200).contains(&hair) {
                        for shared in [101u16, 201u16] {
                            add_est(
                                "chara/xls/charadb/hairskeletontemplate.est".to_owned(),
                                EstConsumer { race: shared, set: hair },
                            );
                            work.push(Work::Mdl {
                                path: format!("chara/human/c{shared:04}/obj/hair/h{hair:04}/model/c{shared:04}h{hair:04}_hir.mdl"),
                                variant: Some(1),
                            });
                            work.push(Work::Raw(format!(
                                "chara/human/c{shared:04}/skeleton/hair/h{hair:04}/skl_c{shared:04}h{hair:04}.sklb"
                            )));
                        }
                    }
                    if rc % 100 == 4 {
                        for fallback in [104u16, rc - 3] {
                            if fallback != rc {
                                add_est(
                                    "chara/xls/charadb/hairskeletontemplate.est".to_owned(),
                                    EstConsumer { race: fallback, set: hair },
                                );
                                work.push(Work::Mdl {
                                    path: format!("chara/human/c{fallback:04}/obj/hair/h{hair:04}/model/c{fallback:04}h{hair:04}_hir.mdl"),
                                    variant: Some(1),
                                });
                                work.push(Work::Raw(format!(
                                    "chara/human/c{fallback:04}/skeleton/hair/h{hair:04}/skl_c{fallback:04}h{hair:04}.sklb"
                                )));
                            }
                        }
                    }
                }

                let face_paint = cust[24] & 0x7f;
                if face_paint > 0 {
                    work.push(Work::Raw(format!(
                        "chara/common/texture/decal_face/_decal_{face_paint}.tex"
                    )));
                }

                if race == 4 || race == 6 {
                    let tail = u16::from(cust[22]) + 1;
                    work.push(Work::Mdl {
                        path: format!("chara/human/c{rc:04}/obj/tail/t{tail:04}/model/c{rc:04}t{tail:04}_til.mdl"),
                        variant: Some(1),
                    });
                } else if race == 8 {
                    let ear = u16::from(cust[22]) + 1;
                    work.push(Work::Mdl {
                        path: format!("chara/human/c{rc:04}/obj/zear/z{ear:04}/model/c{rc:04}z{ear:04}_zer.mdl"),
                        variant: Some(1),
                    });
                }
            }
        }
        for eq in &npc.equipment {
            seed_equipment(eq.slot, eq.model_raw, add_imc, add_est);
        }
        for &weapon in &npc.weapons {
            seed_weapon(weapon, work, add_imc);
        }
    } else if let Some(mc) = npc.model_chara
        && (mc[0] == 2 || mc[0] == 3)
        && mc[1] > 0
    {
        let candidates: &[&'static str] = if mc[0] == 2 {
            &["idle.pap", "demihuman.pap"]
        } else {
            &["monster.pap", "mount.pap"]
        };
        seed_chara(mc, work, add_imc, candidates);
    }
}

fn pap_has_records(bytes: &[u8]) -> bool {
    bytes.len() >= 26
        && &bytes[..4] == b"pap "
        && u16::from_le_bytes([bytes[8], bytes[9]]) > 0
}

fn parse_sklb_parent_skeletons(bytes: &[u8]) -> Vec<(u32, u32)> {
    if bytes.len() < 8 || &bytes[..4] != b"blks" {
        return Vec::new();
    }
    let parents_offset = match &bytes[4..8] {
        b"0031" if bytes.len() >= 40 => 24,
        b"0021" if bytes.len() >= 32 => 16,
        _ => return Vec::new(),
    };
    let mut parents = Vec::new();
    for i in 0..4 {
        let off = parents_offset + i * 4;
        let id = u16::from_le_bytes([bytes[off], bytes[off + 1]]);
        let skel_type = u16::from_le_bytes([bytes[off + 2], bytes[off + 3]]);
        if id == 0 || id == u16::MAX || skel_type == u16::MAX {
            continue;
        }
        let mc_kind = match skel_type {
            1 => 3,
            2 => 2,
            _ => continue,
        };
        let entry = (mc_kind, u32::from(id));
        if !parents.contains(&entry) {
            parents.push(entry);
        }
    }
    parents
}

fn chara_anim_path(kind: u32, model: u32, aid: u32, style: &str, pap: &str) -> String {
    let (cat, pfx) = if kind == 2 {
        ("demihuman", 'd')
    } else {
        ("monster", 'm')
    };
    format!("chara/{cat}/{pfx}{model:04}/animation/a{aid:04}/{style}/resident/{pap}")
}

fn chara_sklb_path(kind: u32, model: u32) -> String {
    let (cat, pfx) = if kind == 2 {
        ("demihuman", 'd')
    } else {
        ("monster", 'm')
    };
    format!("chara/{cat}/{pfx}{model:04}/skeleton/base/b0001/skl_{pfx}{model:04}b0001.sklb")
}

async fn try_store_valid_pap(state: &CrawlState, path: &str) -> Result<bool> {
    let path = normalize_game_ref(path);
    if !path.contains('/') {
        return Ok(false);
    }
    if state.already_stored(&path) {
        return Ok(true);
    }
    if let Some(bytes) = read_optional(&state.sqpack, &path).await?
        && pap_has_records(&bytes)
    {
        state.store_asset(&path, bytes).await?;
        return Ok(true);
    }
    Ok(false)
}

fn direct_equipment_partial_sklb(mdl_path: &str) -> Option<String> {
    let rest = mdl_path.strip_prefix("chara/equipment/e")?;
    let (set, rest) = rest.split_once("/model/c")?;
    if set.len() != 4 || !set.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let (race, rest) = rest.split_once('e')?;
    if race.len() != 4 || !race.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let rest = rest.strip_prefix(set)?;
    let (kind, prefix) = match rest {
        "_met.mdl" => ("met", 'm'),
        "_top.mdl" => ("top", 't'),
        _ => return None,
    };
    Some(format!(
        "chara/human/c{race}/skeleton/{kind}/{prefix}{set}/skl_c{race}{prefix}{set}.sklb"
    ))
}

fn parse_human_face_mdl_consumer(path: &str) -> Option<EstConsumer> {
    let rest = path.strip_prefix("chara/human/c")?;
    let (race_str, rest) = rest.split_once("/obj/face/f")?;
    let (set_str, rest) = rest.split_once("/model/c")?;
    if race_str.len() != 4
        || set_str.len() != 4
        || !race_str.bytes().all(|b| b.is_ascii_digit())
        || !set_str.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    let rest = rest.strip_prefix(race_str)?.strip_prefix('f')?.strip_prefix(set_str)?;
    if rest != "_fac.mdl" {
        return None;
    }
    Some(EstConsumer {
        race: race_str.parse().ok()?,
        set: set_str.parse().ok()?,
    })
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
            let mut next = Vec::new();
            if let Some(bytes) = read_optional(&state.sqpack, &path).await? {
                if path == "chara/xls/animation/paploadtable.plt" {
                    for style in parse_plt_bt_styles(&bytes) {
                        for race in 1u8..=18 {
                            for &rel in BATTLE_POSE_PAPS {
                                next.push(Work::Raw(format!(
                                    "chara/human/c{race:02}01/animation/a0001/{style}/{rel}"
                                )));
                            }
                        }
                    }
                }
                state.store_asset(&path, bytes).await?;
            }
            Ok(next)
        }

        Work::Embedded { path, bytes } => {
            let path = normalize_game_ref(&path);
            if !state.already_stored(&path) {
                state.store_asset(&path, bytes).await?;
            }
            Ok(Vec::new())
        }

        Work::CharaAnim {
            kind,
            model,
            body,
            candidates,
        } => {
            let primary_aid = body.max(1);
            let bodies: Vec<u32> = if primary_aid == 1 {
                vec![1]
            } else {
                vec![primary_aid, 1]
            };

            // 1. Direct resident PAP candidates on the model itself (skipping 0-record stubs).
            for &pap in &candidates {
                for &aid in &bodies {
                    let path = chara_anim_path(kind, model, aid, "bt_common", pap);
                    if try_store_valid_pap(&state, &path).await? {
                        return Ok(Vec::new());
                    }
                }
            }

            // 2. Parent skeleton fallback from the model's .sklb header (e.g. m0494->m0405, d1032->d1029).
            let sklb_path = chara_sklb_path(kind, model);
            if let Some(sklb_bytes) = read_optional(&state.sqpack, &sklb_path).await? {
                for (parent_kind, parent_model) in parse_sklb_parent_skeletons(&sklb_bytes) {
                    if (parent_kind, parent_model) == (kind, model) {
                        continue;
                    }
                    for &pap in &candidates {
                        let path = chara_anim_path(parent_kind, parent_model, 1, "bt_common", pap);
                        if try_store_valid_pap(&state, &path).await? {
                            return Ok(Vec::new());
                        }
                    }
                }
            }

            // 3. paploadtable.plt redirect fallback (handles style redirects such as d1087 -> bt_swd_emp).
            if let Some(plt) = state.load_plt().await? {
                for &pap in &candidates {
                    let stem = pap.strip_suffix(".pap").unwrap_or(pap);
                    let rel = format!("resident/{stem}");
                    for &aid in &bodies {
                        if let Some((t_kind, t_model, t_aid, t_style)) =
                            plt.resolve_chara(kind, model, "bt_common", &rel, aid as u16)
                        {
                            let path =
                                chara_anim_path(t_kind, t_model, u32::from(t_aid), &t_style, pap);
                            if try_store_valid_pap(&state, &path).await? {
                                return Ok(Vec::new());
                            }
                        }
                    }
                }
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
                                    .map(|tpl| resolve_imc_vfx_path(tpl, u16::from(e.vfx_id)))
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

            let (mats, direct_sklb) = if let Some(mats) = cached_mats {
                (mats, None)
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
                (parsed, direct_equipment_partial_sklb(&path))
            };

            let mut next = Vec::with_capacity(mats.len() + usize::from(direct_sklb.is_some()));
            if let Some(sklb) = direct_sklb {
                next.push(Work::Raw(sklb));
            }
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
            } else if path.ends_with("faceskeletontemplate.est") {
                ("face", 'f')
            } else if path.ends_with("hairskeletontemplate.est") {
                ("hair", 'h')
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
    use crate::data::{ItemRecord, ItemsDoc, NpcArmorPiece, NpcRecord, PreviewSpec};

    #[test]
    fn shared_character_and_environment_assets_do_not_require_item_or_npc_seeds() {
        let work = build_seed_work(&ItemsDoc { items: vec![] }, &[]);
        for path in [
            "chara/xls/bonedeformer/human.pbd",
            "chara/common/texture/-toon.tex",
            "chara/common/texture/offscreen_reflection.tex",
            "chara/common/texture/decal_face/_decal_69.tex",
            "common/graphics/texture/-caustics.tex",
            "bgcommon/nature/cloud/texture/cloud_001.tex",
            "bgcommon/nature/cloud/texture/cloudside_070.tex",
        ] {
            assert!(work.contains(&Work::Raw(path.into())), "{path}");
        }
        for domain in ["equipment", "accessory"] {
            for race in [101, 501, 601, 704, 1404, 1801, 9104, 9204] {
                let path = format!("chara/xls/charadb/{domain}deformerparameter/c{race:04}.eqdp");
                assert!(work.contains(&Work::Raw(path.clone())), "{path}");
            }
        }
    }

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
        let work = build_seed_work(&items, &[]);
        assert!(work.contains(&Work::CharaAnim {
            kind: 3,
            model: 8324,
            body: 1,
            candidates: vec!["monster.pap"],
        }));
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
    fn seed_work_covers_humanoid_and_chara_npcs() {
        let items = ItemsDoc { items: vec![] };
        let mut cust = [0u8; 26];
        cust[0] = 2; // Elezen
        cust[1] = 1; // Female -> c0601
        cust[2] = 1; // Adult
        cust[4] = 4; // Duskwight
        cust[5] = 3; // ENpcBase 1-based Face=3 -> f0003
        cust[6] = 1; // hair h0001
        cust[24] = 4; // facepaint 4

        let mut alisaie = [0u8; 26];
        alisaie[0] = 2; // Elezen
        alisaie[1] = 1; // Female
        alisaie[2] = 4; // Child -> c0604
        alisaie[4] = 3;
        alisaie[5] = 201; // f0201
        alisaie[6] = 201; // h0201

        let npcs = vec![
            NpcRecord {
                id: 1000100,
                is_humanoid: true,
                model_chara: Some([1, 0, 1, 1]),
                customize: Some(cust),
                equipment: vec![NpcArmorPiece {
                    slot: 4,
                    model_raw: 9066 | (1 << 16),
                }],
                weapons: vec![],
            },
            NpcRecord {
                id: 1007684,
                is_humanoid: true,
                model_chara: Some([1, 0, 1, 1]),
                customize: Some(alisaie),
                equipment: vec![NpcArmorPiece {
                    slot: 4,
                    model_raw: 9059 | (1 << 16),
                }],
                weapons: vec![],
            },
            NpcRecord {
                id: 1000063,
                is_humanoid: false,
                model_chara: Some([2, 1013, 1, 1]),
                customize: None,
                equipment: vec![],
                weapons: vec![],
            },
        ];
        let work = build_seed_work(&items, &npcs);
        assert!(work.contains(&Work::Mdl {
            path: "chara/human/c0601/obj/face/f0003/model/c0601f0003_fac.mdl".into(),
            variant: Some(1),
        }));
        assert!(work.contains(&Work::Mdl {
            path: "chara/human/c0604/obj/face/f0201/model/c0604f0201_fac.mdl".into(),
            variant: Some(1),
        }));
        assert!(work.contains(&Work::Mdl {
            path: "chara/human/c0604/obj/hair/h0201/model/c0604h0201_hir.mdl".into(),
            variant: Some(1),
        }));
        assert!(work.contains(&Work::Raw(
            "chara/human/c0604/skeleton/base/b0001/skl_c0604b0001.sklb".into()
        )));
        assert!(work.contains(&Work::Raw(
            "chara/human/c0104/animation/a0001/bt_common/resident/idle.pap".into()
        )));
        assert!(work.contains(&Work::Raw(
            "chara/common/texture/decal_face/_decal_4.tex".into()
        )));
        assert!(work.iter().any(|w| matches!(
            w,
            Work::Imc { path, consumers }
                if path == "chara/equipment/e9059/e9059.imc"
                && consumers.iter().any(|c| c.models.iter().any(|m| m.contains("c0604e9059_top.mdl")))
        )));
        assert!(work.iter().any(|w| matches!(
            w,
            Work::Imc { path, .. } if path == "chara/demihuman/d1013/obj/equipment/e0001/e0001.imc"
        )));
        assert!(work.contains(&Work::CharaAnim {
            kind: 2,
            model: 1013,
            body: 1,
            candidates: vec!["idle.pap", "demihuman.pap"],
        }));
    }

    #[test]
    fn seed_work_covers_ornament_monster_npc_and_skips_w65535_sentinel() {
        let items = ItemsDoc {
            items: vec![ItemRecord {
                id: 30001,
                icon: None,
                portrait: None,
                orchestrion: None,
                preview: Some(PreviewSpec::Ornament {
                    model_chara: [3, 6007, 1, 1],
                    forms: vec![],
                }),
            }],
        };
        let npcs = vec![
            NpcRecord {
                id: 1021491,
                is_humanoid: false,
                model_chara: Some([3, 494, 2, 1]),
                customize: None,
                equipment: vec![],
                weapons: vec![],
            },
            NpcRecord {
                id: 1000125,
                is_humanoid: true,
                model_chara: Some([1, 0, 1, 1]),
                customize: None,
                equipment: vec![],
                weapons: vec![65535],
            },
        ];
        let work = build_seed_work(&items, &npcs);
        assert!(work.contains(&Work::CharaAnim {
            kind: 3,
            model: 6007,
            body: 1,
            candidates: vec!["ornament.pap"],
        }));
        assert!(work.contains(&Work::CharaAnim {
            kind: 3,
            model: 494,
            body: 2,
            candidates: vec!["monster.pap", "mount.pap"],
        }));
        assert!(!work.contains(&Work::Raw(
            "chara/weapon/w65535/skeleton/base/b0001/skl_w65535b0001.sklb".into()
        )));
    }

    #[test]
    fn pap_has_records_rejects_zero_record_stubs_and_accepts_playable_paps() {
        let mut stub = vec![0u8; 32];
        stub[0..4].copy_from_slice(b"pap ");
        stub[8..10].copy_from_slice(&0u16.to_le_bytes());
        assert!(!pap_has_records(&stub));
        assert!(!pap_has_records(b"pap "));
        assert!(!pap_has_records(&vec![0u8; 32]));

        let mut playable = vec![0u8; 66];
        playable[0..4].copy_from_slice(b"pap ");
        playable[8..10].copy_from_slice(&1u16.to_le_bytes());
        assert!(pap_has_records(&playable));
    }

    #[test]
    fn parse_sklb_parent_skeletons_handles_v1300_and_v1200_headers() {
        // V1300: m0494 -> m0405 (parent_id=405, parent_type=1 -> mc_kind=3)
        let mut v1300 = vec![0xffu8; 48];
        v1300[0..4].copy_from_slice(b"blks");
        v1300[4..8].copy_from_slice(b"0031");
        v1300[20..22].copy_from_slice(&494u16.to_le_bytes());
        v1300[22..24].copy_from_slice(&1u16.to_le_bytes());
        v1300[24..26].copy_from_slice(&405u16.to_le_bytes());
        v1300[26..28].copy_from_slice(&1u16.to_le_bytes());
        assert_eq!(parse_sklb_parent_skeletons(&v1300), vec![(3, 405)]);

        // V1300: d1032 -> d1029 (parent_id=1029, parent_type=2 -> mc_kind=2)
        let mut demi = vec![0xffu8; 48];
        demi[0..4].copy_from_slice(b"blks");
        demi[4..8].copy_from_slice(b"0031");
        demi[24..26].copy_from_slice(&1029u16.to_le_bytes());
        demi[26..28].copy_from_slice(&2u16.to_le_bytes());
        assert_eq!(parse_sklb_parent_skeletons(&demi), vec![(2, 1029)]);

        // V1200: no parents (all 0xFFFF)
        let mut v1200 = vec![0xffu8; 46];
        v1200[0..4].copy_from_slice(b"blks");
        v1200[4..8].copy_from_slice(b"0021");
        assert!(parse_sklb_parent_skeletons(&v1200).is_empty());
    }

    #[test]
    fn plt_table_resolves_chara_skeleton_and_style_redirects() {
        // Build minimal PLT with 1 entry ("bt_common", "resident/idle") and 2 skeletons:
        // - d1032 (kind=2, id=1032) -> d1029 (kind=2, id=1029, style="bt_common")
        // - d1087 (kind=2, id=1087) -> d1087 (kind=2, id=1087, style="bt_swd_emp")
        let entry_count = 1u16;
        let skel_count = 2u16;
        let skel_start = 16 + usize::from(entry_count) * 12;
        let redir_start = skel_start + usize::from(skel_count) * 0xa8;
        let redir_len = 8 * 8; // 2 blocks of 4 slots * 8 bytes
        let style_strings_offset = redir_start + redir_len;
        let styles_blob = b"bt_common\0bt_swd_emp\0";
        let pap_strings_offset = style_strings_offset + styles_blob.len();
        let paps_blob = b"resident/idle\0";

        let mut bytes = vec![0u8; pap_strings_offset + paps_blob.len()];
        bytes[0..2].copy_from_slice(&entry_count.to_le_bytes());
        bytes[2..4].copy_from_slice(&skel_count.to_le_bytes());
        bytes[8..12].copy_from_slice(&(style_strings_offset as u32).to_le_bytes());
        bytes[12..16].copy_from_slice(&(pap_strings_offset as u32).to_le_bytes());
        // Entry 0: soff=0 ("bt_common"), poff=0 ("resident/idle")
        bytes[16 + 4..16 + 8].copy_from_slice(&0u32.to_le_bytes());
        bytes[16 + 8..16 + 12].copy_from_slice(&0u32.to_le_bytes());

        // Skel 0: d1032, aid=1, base_blk=0, bitmap bit 0 set
        let s0 = skel_start;
        bytes[s0..s0 + 4].copy_from_slice(&((2u32 << 16) | 1032).to_le_bytes());
        bytes[s0 + 4..s0 + 6].copy_from_slice(&1u16.to_le_bytes());
        bytes[s0 + 6..s0 + 8].copy_from_slice(&0u16.to_le_bytes());
        bytes[s0 + 8..s0 + 12].copy_from_slice(&1u32.to_le_bytes());

        // Skel 1: d1087, aid=1, base_blk=1, bitmap bit 0 set
        let s1 = skel_start + 0xa8;
        bytes[s1..s1 + 4].copy_from_slice(&((2u32 << 16) | 1087).to_le_bytes());
        bytes[s1 + 4..s1 + 6].copy_from_slice(&1u16.to_le_bytes());
        bytes[s1 + 6..s1 + 8].copy_from_slice(&1u16.to_le_bytes());
        bytes[s1 + 8..s1 + 12].copy_from_slice(&1u32.to_le_bytes());

        // Redir slot 0 (base_blk=0, sub=0) -> d1029, aid=1, soff=0 ("bt_common")
        let r0 = redir_start;
        bytes[r0..r0 + 4].copy_from_slice(&((2u32 << 16) | 1029).to_le_bytes());
        bytes[r0 + 4..r0 + 6].copy_from_slice(&1u16.to_le_bytes());
        bytes[r0 + 6..r0 + 8].copy_from_slice(&0u16.to_le_bytes());

        // Redir slot 4 (base_blk=1, sub=0) -> d1087, aid=1, soff=10 ("bt_swd_emp")
        let r1 = redir_start + 4 * 8;
        bytes[r1..r1 + 4].copy_from_slice(&((2u32 << 16) | 1087).to_le_bytes());
        bytes[r1 + 4..r1 + 6].copy_from_slice(&1u16.to_le_bytes());
        bytes[r1 + 6..r1 + 8].copy_from_slice(&10u16.to_le_bytes());

        bytes[style_strings_offset..style_strings_offset + styles_blob.len()]
            .copy_from_slice(styles_blob);
        bytes[pap_strings_offset..pap_strings_offset + paps_blob.len()].copy_from_slice(paps_blob);

        let plt = PltTable::parse(bytes).expect("valid PLT");
        assert_eq!(
            plt.resolve_chara(2, 1032, "bt_common", "resident/idle", 1),
            Some((2, 1029, 1, "bt_common".to_owned()))
        );
        assert_eq!(
            plt.resolve_chara(2, 1087, "bt_common", "resident/idle", 1),
            Some((2, 1087, 1, "bt_swd_emp".to_owned()))
        );
        assert_eq!(
            plt.resolve_chara(2, 1013, "bt_common", "resident/idle", 1),
            None
        );
    }

    #[test]
    fn action_manifest_work_embeds_program_and_seeds_every_bundle_file() {
        let directory = tempfile::tempdir().unwrap();
        std::fs::write(
            directory.path().join("207.json"),
            serde_json::json!({
                "emote": 207,
                "programs": [{
                    "bundle": {
                        "files": {
                            "chara/action/a.tmb": "a",
                            "chara/action/b.pap": "b",
                            "chara/action/c.avfx": "c"
                        },
                        "papSkeletons": {
                            "cbem_sp23": "chara/human/c0801/skeleton/base/b0001/skl_c0801b0001.sklb"
                        }
                    }
                }]
            })
            .to_string(),
        )
        .unwrap();
        let work = build_action_work(directory.path(), "_emotes").unwrap();
        assert!(work.contains(&Work::Raw("chara/action/a.tmb".into())));
        assert!(work.contains(&Work::Raw("chara/action/b.pap".into())));
        assert!(work.contains(&Work::Raw("chara/action/c.avfx".into())));
        assert!(work.contains(&Work::Raw(
            "chara/human/c0801/skeleton/base/b0001/skl_c0801b0001.sklb".into()
        )));
        assert!(work.iter().any(|work| matches!(work, Work::Embedded { path, .. } if path == "_emotes/207.json")));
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

    #[test]
    fn seed_work_includes_motion_table_stance_paps_and_weapon_pap() {
        let items = ItemsDoc {
            items: vec![
                // #48190 圣辉飞翼 (w2701b0010v02)
                ItemRecord {
                    id: 48190,
                    icon: None,
                    portrait: None,
                    orchestrion: None,
                    preview: Some(PreviewSpec::Weapon {
                        model_main: 8590592653,
                        model_sub: None,
                    }),
                },
                // #39921 曼德维尔威严之拳 (w1601b0009v02 + e8818v01 glove)
                ItemRecord {
                    id: 39921,
                    icon: None,
                    portrait: None,
                    orchestrion: None,
                    preview: Some(PreviewSpec::Weapon {
                        model_main: 8590526017,
                        model_sub: Some(74354),
                    }),
                },
                // Regular paired daggers (w1801 + w1851)
                ItemRecord {
                    id: 1676,
                    icon: None,
                    portrait: None,
                    orchestrion: None,
                    preview: Some(PreviewSpec::Weapon {
                        model_main: 4297525001,
                        model_sub: Some(4297525051),
                    }),
                },
            ],
        };
        let work = build_seed_work(&items, &[]);

        for required in [
            "chara/xls/weapontype/attach.wtd",
            "chara/xls/weapontype/motion.wtd",
            "chara/xls/animation/paploadtable.plt",
            "chara/weapon/w2701/animation/a0001/wp_common/resident/weapon.pap",
            "chara/weapon/w1601/animation/a0001/wp_common/resident/weapon.pap",
            "chara/weapon/w1801/animation/a0001/wp_common/resident/weapon.pap",
            "chara/weapon/w1851/animation/a0001/wp_common/resident/weapon.pap",
            "chara/human/c0101/animation/a0001/bt_2ff_emp/resident/idle.pap",
            "chara/human/c0801/animation/a0001/bt_2ff_emp/emote/b_pose01_loop.pap",
            "chara/human/c0801/animation/a0001/bt_2ff_emp/emote/b_pose01_start.pap",
            "chara/human/c0101/animation/a0001/bt_2ff_emp/resident/move_a.pap",
            "chara/human/c1401/animation/a0001/bt_common/resident/move_a.pap",
            "chara/human/c1401/animation/a0001/bt_common/emote/pose01_loop.pap",
            "chara/human/c1401/animation/a0001/bt_common/emote/pose06_start.pap",
            "chara/human/c0101/animation/a0001/bt_nin_nin/resident/style1.pap",
            "chara/human/c0101/animation/a0001/bt_bld_bld/resident/style1.pap",
            "chara/human/c0101/animation/a0001/bt_wod_emp/resident/craft.pap",
            "chara/human/c0101/animation/a0001/bt_min_emp/resident/gather.pap",
            "chara/human/c0801/animation/a0001/bt_fsh_emp/resident/fishing.pap",
        ] {
            assert!(work.contains(&Work::Raw(required.into())), "missing {required}");
        }

        // Monk w1601 + e8818 routes model_sub to equipment gloves (slot 5), NOT nonexistent weapon w8818.
        assert!(!work.contains(&Work::Raw(
            "chara/weapon/w8818/skeleton/base/b0001/skl_w8818b0001.sklb".into()
        )));
        assert!(work.iter().any(|w| matches!(
            w,
            Work::Imc { path, consumers }
                if path == "chara/equipment/e8818/e8818.imc"
                && consumers.iter().any(|c| c.part_bit == 2 && c.variant == 1
                    && c.models.iter().any(|m| m == "chara/equipment/e8818/model/c1401e8818_glv.mdl"))
        )));
    }

    #[test]
    fn weapon_imc_vfx_id_at_or_above_100_falls_back_to_common_directory() {
        let tpl = "chara/weapon/w2701/obj/body/b0010/vfx/eff/vw{vfx}.avfx";
        assert_eq!(
            resolve_imc_vfx_path(tpl, 2),
            "chara/weapon/w2701/obj/body/b0010/vfx/eff/vw0002.avfx"
        );
        assert_eq!(
            resolve_imc_vfx_path(tpl, 100),
            "vfx/weapon/eff/vw0100.avfx"
        );
        assert_eq!(
            resolve_imc_vfx_path("chara/equipment/e0001/vfx/eff/ve{vfx}.avfx", 105),
            "chara/equipment/e0001/vfx/eff/ve0105.avfx"
        );
    }

    #[test]
    fn parse_plt_bt_styles_extracts_non_common_bt_styles() {
        let mut bytes = vec![0u8; 16 + 2 * 12];
        // u0 = 2 entries, u1 = 0, u2 = 0, u3 = 40 (style strings), u4 = 64
        bytes[0..2].copy_from_slice(&2u16.to_le_bytes());
        bytes[8..12].copy_from_slice(&40u32.to_le_bytes());
        bytes[12..16].copy_from_slice(&64u32.to_le_bytes());
        // entry 0: soff = 0 -> "bt_common\0"
        bytes[16 + 4..16 + 8].copy_from_slice(&0u32.to_le_bytes());
        // entry 1: soff = 10 -> "bt_9xx_emp\0"
        bytes[28 + 4..28 + 8].copy_from_slice(&10u32.to_le_bytes());
        bytes.extend_from_slice(b"bt_common\0bt_9xx_emp\0");
        assert_eq!(parse_plt_bt_styles(&bytes), vec!["bt_9xx_emp".to_string()]);
    }

    #[test]
    fn partial_sklb_rules_cover_direct_equipment_hairstyle_est_and_existing_faces() {
        assert_eq!(
            direct_equipment_partial_sklb("chara/equipment/e9105/model/c0501e9105_met.mdl")
                .as_deref(),
            Some("chara/human/c0501/skeleton/met/m9105/skl_c0501m9105.sklb")
        );
        assert_eq!(
            direct_equipment_partial_sklb("chara/equipment/e0855/model/c0101e0855_met.mdl")
                .as_deref(),
            Some("chara/human/c0101/skeleton/met/m0855/skl_c0101m0855.sklb")
        );
        assert_eq!(
            direct_equipment_partial_sklb("chara/equipment/e0123/model/c0201e0123_top.mdl")
                .as_deref(),
            Some("chara/human/c0201/skeleton/top/t0123/skl_c0201t0123.sklb")
        );
        assert_eq!(
            direct_equipment_partial_sklb("chara/equipment/e9105/model/c0501e9105_glv.mdl"),
            None
        );
        assert_eq!(
            direct_equipment_partial_sklb("chara/equipment/e9105/model/c0501e9106_met.mdl"),
            None
        );

        assert_eq!(
            parse_human_face_mdl_consumer(
                "chara/human/c0401/obj/face/f0202/model/c0401f0202_fac.mdl"
            ),
            Some(EstConsumer {
                race: 401,
                set: 202
            })
        );
        assert_eq!(
            parse_human_face_mdl_consumer(
                "chara/human/c0401/obj/hair/h0113/model/c0401h0113_hir.mdl"
            ),
            None
        );

        let items = ItemsDoc {
            items: vec![ItemRecord {
                id: 99999,
                icon: None,
                portrait: None,
                orchestrion: None,
                preview: Some(PreviewSpec::Customize {
                    feature_kind: "hairstyle".into(),
                    feature_id: 113,
                    feature_ids: vec![],
                }),
            }],
        };
        let existing = vec!["chara/human/c0401/obj/face/f0202/model/c0401f0202_fac.mdl".to_owned()];
        let work = build_seed_work_with_existing(&items, &[], &existing);

        let hair_est = work
            .iter()
            .find_map(|w| match w {
                Work::Est { path, consumers }
                    if path == "chara/xls/charadb/hairskeletontemplate.est" =>
                {
                    Some(consumers)
                }
                _ => None,
            })
            .expect("hairskeletontemplate.est consumers");
        assert!(hair_est.contains(&EstConsumer { race: 401, set: 113 }));
        assert!(hair_est.contains(&EstConsumer { race: 1801, set: 113 }));

        let face_est = work
            .iter()
            .find_map(|w| match w {
                Work::Est { path, consumers }
                    if path == "chara/xls/charadb/faceskeletontemplate.est" =>
                {
                    Some(consumers)
                }
                _ => None,
            })
            .expect("faceskeletontemplate.est consumers");
        assert!(face_est.contains(&EstConsumer { race: 401, set: 202 }));
    }
}
