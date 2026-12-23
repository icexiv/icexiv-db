mod args;
mod btree;
mod cas;
mod data;
mod media;
mod ops;
mod paths;
mod shpk;
mod sqpack;
mod ui;
mod vfs;

use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};

use anyhow::{Context, Result};
use clap::Parser;

use crate::args::{Args, Command, ExtractArgs, ExtractKind, ImportActionsArgs};

fn main() -> std::process::ExitCode {
    let args = Args::parse();
    let ui = ui::Ui::new(args.no_progress);
    ui.init_tracing();

    let result = (|| -> Result<()> {
        let cancel = Arc::new(AtomicBool::new(false));
        tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()?
            .block_on(async {
                let cancel_sig = Arc::clone(&cancel);
                tokio::select! {
                    result = run(args, cancel, &ui) => result,
                    signal = tokio::signal::ctrl_c() => {
                        cancel_sig.store(true, Ordering::Relaxed);
                        signal.context("install Ctrl-C handler")?;
                        anyhow::bail!("Interrupted");
                    }
                }
            })
    })();

    match result {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(error) => {
            ui.abort();
            tracing::error!(error = %format!("{error:#}"), "db-assets failed");
            std::process::ExitCode::FAILURE
        }
    }
}

async fn run(args: Args, cancel: Arc<AtomicBool>, ui: &ui::Ui) -> Result<()> {
    match args.command {
        Command::Extract(extract) => run_extract(extract, args.jobs, ui).await,
        Command::Verify(verify) => {
            ui.begin(&format!("db-assets verify ({} workers)", args.jobs));
            let report =
                ops::run_verify(verify.assets, verify.verify_blobs, args.jobs, cancel, ui).await?;
            ui.finish(&format!(
                "{} paths · {} blobs verified",
                report.entries, report.unique_blobs
            ));
            Ok(())
        }
        Command::ImportActions(import) => run_import_actions(import, args.jobs, ui).await,
        Command::Gc(gc) => {
            ui.begin(if gc.dry_run {
                "db-assets gc (dry-run)"
            } else {
                "db-assets gc"
            });
            let report = ops::run_gc(gc.assets, gc.dry_run, ui).await?;
            ui.finish(&format!(
                "removed {} nodes · {} blobs ({})",
                report.removed_nodes,
                report.removed_blobs,
                indicatif::HumanBytes(report.reclaimed_bytes)
            ));
            Ok(())
        }
        Command::NormalizeActors(norm) => {
            ui.begin(if norm.dry_run {
                "db-assets normalize-actors (dry-run)"
            } else {
                "db-assets normalize-actors"
            });
            let report = ops::run_normalize_actors(norm.assets, norm.dry_run, ui).await?;
            ui.finish(&format!(
                "{}/{} actors synced · root {}",
                report.updated_actors,
                report.total_actors,
                &report.vfs_root[..12]
            ));
            Ok(())
        }
    }
}

async fn run_import_actions(args: ImportActionsArgs, jobs: usize, ui: &ui::Ui) -> Result<()> {
    ui.begin(&format!("db-assets import-actions ({jobs} workers)"));
    let sqpack = sqpack::open_sqpack(&args.game).await?;
    let game_version = sqpack::read_game_version(&args.game)?;
    vfs::import_action_manifests(
        sqpack,
        &args.assets,
        &args.manifests,
        &args.prefix,
        game_version,
        jobs,
        ui,
    )
    .await?;
    ui.finish("action import complete");
    Ok(())
}

async fn run_extract(args: ExtractArgs, jobs: usize, ui: &ui::Ui) -> Result<()> {
    let kinds = args.resolved_kinds();
    let need_quests = kinds.contains(&ExtractKind::Icons);
    let need_maps = kinds.contains(&ExtractKind::Maps);
    let need_npcs = kinds.contains(&ExtractKind::Vfs);

    ui.begin(&format!("db-assets extract ({jobs} workers)"));

    let load_stage = ui.stage("load", None, 0);
    load_stage.set_detail("reading data/ manifests & opening SqPack");
    let data_dir = args.data.clone();
    let (items, quests, emote_icons, leve_icons, map_tex_ids, npcs) = tokio::task::spawn_blocking(move || -> Result<_> {
        let items = data::load_items(&data_dir)?;
        let quests = if need_quests {
            Some(data::load_quests(&data_dir)?)
        } else {
            None
        };
        let emote_icons = if need_quests {
            data::load_emote_icons(&data_dir)?
        } else {
            std::collections::BTreeSet::new()
        };
        let leve_icons = if need_quests {
            data::load_leve_icons(&data_dir)?
        } else {
            std::collections::BTreeSet::new()
        };
        let map_tex_ids = if need_maps {
            Some(data::load_map_tex_ids(&data_dir)?)
        } else {
            None
        };
        let npcs = if need_npcs {
            data::load_npcs(&data_dir)?
        } else {
            Vec::new()
        };
        Ok((items, quests, emote_icons, leve_icons, map_tex_ids, npcs))
    })
    .await
    .context("data loader panicked")??;
    let sqpack = sqpack::open_sqpack(&args.game).await?;
    let quest_info = quests
        .as_ref()
        .map(|q| format!(" · {} quests", q.quests.len()))
        .unwrap_or_default();
    let emote_info = if need_quests && !emote_icons.is_empty() {
        format!(" · {} emote icons", emote_icons.len())
    } else {
        String::new()
    };
    let leve_info = if need_quests && !leve_icons.is_empty() {
        format!(" · {} leve icons", leve_icons.len())
    } else {
        String::new()
    };
    let map_info = map_tex_ids
        .as_ref()
        .map(|m| format!(" · {} maps", m.len()))
        .unwrap_or_default();
    let npc_info = if need_npcs && !npcs.is_empty() {
        format!(" · {} npcs", npcs.len())
    } else {
        String::new()
    };
    load_stage.finish(format!(
        "{} items{quest_info}{emote_info}{leve_info}{map_info}{npc_info}",
        items.items.len()
    ));

    for kind in kinds {
        match kind {
            ExtractKind::Icons => {
                let ids = data::collect_icon_ids(
                    &items,
                    quests.as_ref().unwrap(),
                    &emote_icons,
                    &leve_icons,
                );
                media::extract_icons(Arc::clone(&sqpack), &args.assets, ids, jobs, args.force, ui)
                    .await?;
            }
            ExtractKind::Portraits => {
                let ids = data::collect_portrait_ids(&items);
                media::extract_portraits(
                    Arc::clone(&sqpack),
                    &args.assets,
                    ids,
                    jobs,
                    args.force,
                    ui,
                )
                .await?;
            }
            ExtractKind::Maps => {
                media::extract_maps(
                    Arc::clone(&sqpack),
                    &args.assets,
                    map_tex_ids.as_ref().unwrap().clone(),
                    jobs,
                    args.force,
                    ui,
                )
                .await?;
            }
            ExtractKind::Orchestrion => {
                let tracks = data::collect_orchestrion_tracks(&items);
                media::extract_orchestrion(
                    Arc::clone(&sqpack),
                    &args.assets,
                    tracks,
                    jobs,
                    args.force,
                    ui,
                )
                .await?;
            }
            ExtractKind::Vfs => {
                let game_version = match &args.game_version {
                    Some(v) => v.clone(),
                    None => sqpack::read_game_version(&args.game)?,
                };
                vfs::extract_vfs(
                    Arc::clone(&sqpack),
                    &args.assets,
                    &items,
                    &npcs,
                    game_version,
                    jobs,
                    ui,
                )
                .await?;
            }
        }
    }

    ui.finish("extract complete");
    Ok(())
}
