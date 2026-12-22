use std::path::PathBuf;

use clap::{Parser, Subcommand, ValueEnum};

fn default_jobs() -> usize {
    std::thread::available_parallelism()
        .map(usize::from)
        .unwrap_or(4)
}

#[derive(Parser, Debug)]
#[command(
    name = "db-assets",
    about = "Extract, verify, and garbage-collect FFXIV game assets for icexiv-db"
)]
pub struct Args {
    /// Number of parallel worker jobs
    #[arg(short = 'j', long, global = true, default_value_t = default_jobs(), value_parser = parse_jobs)]
    pub jobs: usize,

    /// Disable interactive progress bars
    #[arg(long, global = true)]
    pub no_progress: bool,

    #[command(subcommand)]
    pub command: Command,
}

fn parse_jobs(raw: &str) -> Result<usize, String> {
    let n: usize = raw
        .parse()
        .map_err(|_| format!("invalid job count: {raw}"))?;
    if n == 0 {
        return Err("job count must be at least 1".into());
    }
    Ok(n)
}

#[derive(Subcommand, Debug)]
pub enum Command {
    /// Extract game assets from local FFXIV SqPack archives using data/{items,quests}.json
    Extract(ExtractArgs),

    /// Verify manifest.json, CoW B+Tree index integrity, and reachable blobs
    Verify(VerifyArgs),

    /// Import exported _emotes/*.json (or _actions/*.json) manifests and their game resources
    ImportActions(ImportActionsArgs),

    /// Remove unreachable index nodes and blobs not referenced by manifest.json
    Gc(GcArgs),

    /// Normalize default try-on actor eye colors (sync customize[15] l_eye_color to customize[9] r_eye_color) in VFS _actors.json
    NormalizeActors(NormalizeActorsArgs),
}

#[derive(ValueEnum, Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ExtractKind {
    Icons,
    Portraits,
    Maps,
    Orchestrion,
    Vfs,
}

impl ExtractKind {
    pub const ALL: [Self; 5] = [
        Self::Icons,
        Self::Portraits,
        Self::Maps,
        Self::Orchestrion,
        Self::Vfs,
    ];
}

#[derive(clap::Args, Debug)]
pub struct ExtractArgs {
    /// Local FFXIV installation directory (containing game/sqpack/ or sqpack/)
    #[arg(long)]
    pub game: PathBuf,

    /// Directory containing icexiv.sqlite
    #[arg(long, default_value = "cdn/data")]
    pub data: PathBuf,

    /// Output assets directory
    #[arg(long, default_value = "cdn/assets")]
    pub assets: PathBuf,

    /// Override gameVersion recorded in manifest.json (default: read from game/ffxivgame.ver)
    #[arg(long)]
    pub game_version: Option<String>,

    /// Asset kinds to extract (default: all)
    #[arg(long, value_enum, num_args = 1..)]
    pub kinds: Option<Vec<ExtractKind>>,

    /// Re-extract existing media files even if already present on disk
    #[arg(long)]
    pub force: bool,
}

impl ExtractArgs {
    pub fn resolved_kinds(&self) -> Vec<ExtractKind> {
        let Some(kinds) = &self.kinds else {
            return ExtractKind::ALL.to_vec();
        };
        let mut out = Vec::new();
        for &kind in kinds {
            if !out.contains(&kind) {
                out.push(kind);
            }
        }
        out
    }
}

#[derive(clap::Args, Debug)]
pub struct ImportActionsArgs {
    /// Local FFXIV installation directory (containing game/sqpack/ or sqpack/)
    #[arg(long)]
    pub game: PathBuf,

    /// Directory containing exported emote/action *.json manifests
    #[arg(long, default_value = "sources/emotes")]
    pub manifests: PathBuf,

    /// VFS virtual directory prefix for embedded manifests (e.g. "_emotes" or "_actions")
    #[arg(long, default_value = "_emotes")]
    pub prefix: String,

    /// Output assets directory
    #[arg(long, default_value = "cdn/assets")]
    pub assets: PathBuf,
}

#[derive(clap::Args, Debug)]
pub struct VerifyArgs {
    /// Path to assets directory
    #[arg(long, default_value = "cdn/assets")]
    pub assets: PathBuf,

    /// Verify SHA-256 content hashes of every reachable blob in parallel
    #[arg(long)]
    pub verify_blobs: bool,
}

#[derive(clap::Args, Debug)]
pub struct GcArgs {
    /// Path to assets directory
    #[arg(long, default_value = "cdn/assets")]
    pub assets: PathBuf,

    /// Report unreachable files without deleting anything
    #[arg(long)]
    pub dry_run: bool,
}

#[derive(clap::Args, Debug)]
pub struct NormalizeActorsArgs {
    /// Path to assets directory
    #[arg(long, default_value = "cdn/assets")]
    pub assets: PathBuf,

    /// Report actors that would be updated without modifying VFS
    #[arg(long)]
    pub dry_run: bool,
}
