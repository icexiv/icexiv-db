use std::{
    collections::HashMap,
    fs, io,
    path::{Path, PathBuf},
    sync::{Arc, RwLock},
};

use anyhow::{Context, Result, bail};
use icexiv_data::sqpack::{
    Error as SqPackError, PackSource, SqPack,
    local::{Local, LocalFile},
};

/// Wrapper around `icexiv_data::sqpack::local::Local` that caches both opened container
/// handles and confirmed absent container names for the duration of a run.
///
/// Without negative caching, every missing resource probe in `SqPack::read` performs up to
/// 512 blocking `open()`/`canonicalize()` syscalls. Caching container opens eliminates that
/// overhead while keeping `icexiv-data`'s exact validation and positioned-I/O guarantees.
pub struct CachedLocal {
    inner: Local,
    cache: RwLock<HashMap<String, Option<LocalFile>>>,
}

impl CachedLocal {
    pub async fn new(sqpack_dir: impl AsRef<Path>) -> io::Result<Self> {
        let inner = Local::new(sqpack_dir).await?;
        Ok(Self {
            inner,
            cache: RwLock::new(HashMap::new()),
        })
    }
}

impl PackSource for CachedLocal {
    type Error = io::Error;
    type File = LocalFile;

    async fn open(&self, file: &str) -> io::Result<Option<LocalFile>> {
        if let Some(hit) = self
            .cache
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .get(file)
            .cloned()
        {
            return Ok(hit);
        }
        let opened = self.inner.open(file).await?;
        self.cache
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .insert(file.to_owned(), opened.clone());
        Ok(opened)
    }
}

pub type SharedSqPack = Arc<SqPack<CachedLocal>>;

/// Resolve `<game>/game` vs `<game>` directly so callers can pass either the FFXIV install
/// root or its `game/` subdirectory.
pub fn resolve_game_dir(dir: &Path) -> PathBuf {
    if dir.join("game/sqpack").is_dir() {
        dir.join("game")
    } else {
        dir.to_path_buf()
    }
}

pub fn read_game_version(game_dir: &Path) -> Result<String> {
    let path = resolve_game_dir(game_dir).join("ffxivgame.ver");
    let raw = fs::read_to_string(&path)
        .with_context(|| format!("read FFXIV version from {}", path.display()))?;
    let version = raw.trim();
    if version.is_empty() {
        bail!("{} is empty", path.display());
    }
    Ok(version.to_owned())
}

pub async fn open_sqpack(game_dir: &Path) -> Result<SharedSqPack> {
    let sqpack_dir = resolve_game_dir(game_dir).join("sqpack");
    let source = CachedLocal::new(&sqpack_dir)
        .await
        .with_context(|| format!("open SqPack directory {}", sqpack_dir.display()))?;
    // Keep all parsed index tables cached without an artificial cap (using `usize::MAX / 2`
    // avoids integer overflow on `used + size` inside `icexiv_data::sqpack::SqPack`).
    Ok(Arc::new(
        SqPack::new(source).with_index_cache(Some(usize::MAX / 2)),
    ))
}

/// Read a resource from SqPack, mapping confirmed absence (`MissingResource`) to `Ok(None)`.
pub async fn read_optional(sqpack: &SqPack<CachedLocal>, path: &str) -> Result<Option<Vec<u8>>> {
    match sqpack.read(path).await {
        Ok(bytes) => Ok(Some(bytes)),
        Err(SqPackError::MissingResource(_)) => Ok(None),
        Err(err) => Err(err).with_context(|| format!("read SqPack resource {path}")),
    }
}
