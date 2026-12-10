use std::{num::NonZeroUsize, path::PathBuf};

use clap::{Parser, ValueEnum};

#[derive(Clone, Copy, Debug, PartialEq, Eq, ValueEnum)]
pub enum Kind {
    Blobs,
    Index,
    Icons,
    Portraits,
    Maps,
    Orchestrion,
    Manifest,
}

impl Kind {
    pub fn prefix(self) -> &'static str {
        match self {
            Self::Blobs => "blobs",
            Self::Index => "index",
            Self::Icons => "icons",
            Self::Portraits => "portraits",
            Self::Maps => "maps",
            Self::Orchestrion => "orchestrion",
            Self::Manifest => "manifest.json",
        }
    }
}

#[derive(Debug, Parser)]
#[command(
    version,
    about = "Sync game assets to Volcengine TOS (S3 Signature V4)"
)]
pub struct Args {
    #[arg(long, default_value = "cdn/assets")]
    pub assets_dir: PathBuf,
    #[arg(long, num_args = 1.., value_enum,
        default_values = ["blobs", "index", "icons", "portraits", "maps", "orchestrion", "manifest"],
        conflicts_with_all = ["put", "delete", "only"])]
    pub kinds: Vec<Kind>,
    /// Override prefixes compressed with deterministic gzip (repeatable).
    #[arg(long = "gzip-prefix", conflicts_with = "no_gzip")]
    pub gzip_prefixes: Vec<String>,
    #[arg(long)]
    pub no_gzip: bool,
    /// Force upload specific relative paths, without listing remote objects.
    #[arg(long, num_args = 1.., conflicts_with_all = ["put", "delete", "limit"])]
    pub only: Vec<String>,
    /// Upload a raw file with application/octet-stream and Cache-Control: no-store.
    #[arg(long, num_args = 2, value_names = ["LOCAL_FILE", "REMOTE_KEY"],
        conflicts_with_all = ["delete", "limit"])]
    pub put: Vec<String>,
    /// Delete one exact object key (TOS_PREFIX is not applied).
    #[arg(long, value_name = "REMOTE_KEY", conflicts_with = "limit")]
    pub delete: Option<String>,
    #[arg(long)]
    pub limit: Option<usize>,
    /// Maximum concurrent uploads, payload preparations, and listing requests.
    #[arg(long, default_value = "16")]
    pub jobs: NonZeroUsize,
    /// Compare remote metadata and prepare payloads without modifying TOS.
    #[arg(long)]
    pub dry_run: bool,
    /// Prepare payloads without credentials or any network access; implies dry-run.
    #[arg(long)]
    pub offline_dry_run: bool,
    /// Hide terminal progress bars (tracing logs remain enabled).
    #[arg(long)]
    pub no_progress: bool,
}

impl Args {
    pub fn is_dry_run(&self) -> bool {
        self.dry_run || self.offline_dry_run
    }

    pub fn gzip_prefixes(&self) -> Vec<String> {
        if self.no_gzip {
            Vec::new()
        } else if self.gzip_prefixes.is_empty() {
            vec!["blobs/".into(), "index/".into(), "manifest.json".into()]
        } else {
            self.gzip_prefixes.clone()
        }
    }
}
