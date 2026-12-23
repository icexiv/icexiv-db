use std::{
    collections::BTreeSet,
    fs,
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicU64, AtomicUsize, Ordering},
    },
};

use anyhow::{Context, Result, bail};
use futures_util::stream::{self, StreamExt};
use icexiv_data::tex::Tex;
use image::{
    ExtendedColorType, ImageEncoder, RgbaImage, codecs::webp::WebPEncoder, imageops::FilterType,
};
use tokio::process::Command;

use crate::{
    cas,
    sqpack::{SharedSqPack, read_optional},
    ui::Ui,
};

static ORCH_TMP_SEQ: AtomicU64 = AtomicU64::new(0);

fn decode_tex_rgba(tex_bytes: &[u8]) -> Result<RgbaImage> {
    let tex = Tex::parse(tex_bytes).context("parse TEX")?;
    let mip = tex.mip(0).context("read TEX mip 0")?;
    let w = u32::from(mip.width());
    let h = u32::from(mip.height());
    let mut rgba = mip
        .decode_rgba8(usize::MAX)
        .context("decode TEX mip 0 to RGBA8")?;
    let plane_len = (w as usize) * (h as usize) * 4;
    if rgba.len() > plane_len {
        rgba.truncate(plane_len);
    }
    RgbaImage::from_raw(w, h, rgba)
        .ok_or_else(|| anyhow::anyhow!("decoded RGBA buffer mismatch for {w}x{h}"))
}

fn encode_rgba_webp(img: RgbaImage, max_dim: Option<u32>) -> Result<Vec<u8>> {
    let w = img.width();
    let h = img.height();
    let img = if let Some(limit) = max_dim
        && (w > limit || h > limit)
    {
        let scale = (f64::from(limit) / f64::from(w)).min(f64::from(limit) / f64::from(h));
        let nw = ((f64::from(w) * scale).round() as u32).max(1);
        let nh = ((f64::from(h) * scale).round() as u32).max(1);
        image::imageops::resize(&img, nw, nh, FilterType::Lanczos3)
    } else {
        img
    };

    let mut out = Vec::new();
    WebPEncoder::new_lossless(&mut out)
        .write_image(
            img.as_raw(),
            img.width(),
            img.height(),
            ExtendedColorType::Rgba8,
        )
        .context("encode WebP")?;
    Ok(out)
}

/// Decode an FFXIV `.tex` buffer (mip 0, first surface) to lossless RGBA WebP,
/// optionally downscaling proportionally to fit within `max_dim x max_dim`.
pub fn tex_to_webp(tex_bytes: &[u8], max_dim: Option<u32>) -> Result<Vec<u8>> {
    encode_rgba_webp(decode_tex_rgba(tex_bytes)?, max_dim)
}

/// Composite FFXIV map base texture with optional multiplicative parchment mask and encode WebP.
pub fn composite_map_to_webp(
    base_bytes: &[u8],
    mask_bytes: Option<&[u8]>,
    max_dim: Option<u32>,
) -> Result<Vec<u8>> {
    let mut base = decode_tex_rgba(base_bytes).context("decode base map TEX")?;
    if let Some(mask_raw) = mask_bytes
        && let Ok(mask) = decode_tex_rgba(mask_raw)
        && mask.width() == base.width()
        && mask.height() == base.height()
    {
        for (bp, mp) in base.pixels_mut().zip(mask.pixels()) {
            bp[0] = ((u16::from(bp[0]) * u16::from(mp[0])) / 255) as u8;
            bp[1] = ((u16::from(bp[1]) * u16::from(mp[1])) / 255) as u8;
            bp[2] = ((u16::from(bp[2]) * u16::from(mp[2])) / 255) as u8;
        }
    }
    encode_rgba_webp(base, max_dim)
}

fn icon_paths(id: u32, prefer_hr1: bool) -> [String; 2] {
    let group = (id / 1000) * 1000;
    let hr1 = format!("ui/icon/{group:06}/{id:06}_hr1.tex");
    let std = format!("ui/icon/{group:06}/{id:06}.tex");
    if prefer_hr1 { [hr1, std] } else { [std, hr1] }
}

struct TexMediaSpec {
    out_dir: PathBuf,
    label: &'static str,
    prefer_hr1: bool,
    max_dim: Option<u32>,
    jobs: usize,
    force: bool,
}

async fn extract_tex_media(
    sqpack: SharedSqPack,
    ids: BTreeSet<u32>,
    spec: TexMediaSpec,
    ui: &Ui,
) -> Result<()> {
    let TexMediaSpec {
        out_dir,
        label,
        prefer_hr1,
        max_dim,
        jobs,
        force,
    } = spec;
    let total = ids.len();
    let pending: Vec<u32> = ids
        .into_iter()
        .filter(|&id| force || !out_dir.join(format!("{id}.webp")).is_file())
        .collect();
    let skipped = total - pending.len();

    let stage = ui.stage(
        label,
        Some(total as u64),
        if pending.is_empty() { 0 } else { jobs },
    );
    if skipped > 0 {
        stage.inc(skipped as u64);
    }

    if pending.is_empty() {
        stage.finish(format!("{total}/{total} · +0 ↷{skipped}"));
        tracing::info!(kind = label, extracted = 0, skipped, total, "up to date");
        return Ok(());
    }

    let extracted = Arc::new(AtomicUsize::new(0));
    let missing = Arc::new(AtomicUsize::new(0));

    let mut tasks = stream::iter(pending.into_iter().map(|id| {
        let sqpack = Arc::clone(&sqpack);
        let out_dir = out_dir.clone();
        let extracted = Arc::clone(&extracted);
        let missing = Arc::clone(&missing);
        let stage = stage.clone();
        async move {
            let _guard = stage.track(format!("{label}  {id}.webp"));
            let candidates = icon_paths(id, prefer_hr1);
            let mut found = None;
            for path in &candidates {
                if let Some(bytes) = read_optional(&sqpack, path).await? {
                    found = Some(bytes);
                    break;
                }
            }
            let Some(tex_bytes) = found else {
                let m = missing.fetch_add(1, Ordering::Relaxed) + 1;
                tracing::warn!(kind = label, id, "texture not found in SqPack");
                stage.inc(1);
                stage.set_detail(format!(
                    "+{} ↷{skipped} ?{m}",
                    extracted.load(Ordering::Relaxed)
                ));
                return Ok::<(), anyhow::Error>(());
            };

            let dest = out_dir.join(format!("{id}.webp"));
            tokio::task::spawn_blocking(move || -> Result<()> {
                let webp = tex_to_webp(&tex_bytes, max_dim)
                    .with_context(|| format!("convert {label} {id} to WebP"))?;
                cas::write_atomic(&dest, &webp)
            })
            .await
            .context("WebP worker panicked")??;

            let e = extracted.fetch_add(1, Ordering::Relaxed) + 1;
            stage.inc(1);
            stage.set_detail(format!("+{e} ↷{skipped}"));
            Ok(())
        }
    }))
    .buffer_unordered(jobs);

    while let Some(res) = tasks.next().await {
        res?;
    }
    drop(tasks);

    let ext = extracted.load(Ordering::Relaxed);
    let miss = missing.load(Ordering::Relaxed);
    stage.finish(format!("{total}/{total} · +{ext} ↷{skipped} ?{miss}"));
    tracing::info!(
        kind = label,
        extracted = ext,
        skipped,
        missing = miss,
        total,
        "media extraction complete"
    );
    Ok(())
}

pub async fn extract_icons(
    sqpack: SharedSqPack,
    assets_dir: &Path,
    ids: BTreeSet<u32>,
    jobs: usize,
    force: bool,
    ui: &Ui,
) -> Result<()> {
    extract_tex_media(
        sqpack,
        ids,
        TexMediaSpec {
            out_dir: assets_dir.join("icons"),
            label: "icons",
            prefer_hr1: true,
            max_dim: None,
            jobs,
            force,
        },
        ui,
    )
    .await
}

pub async fn extract_portraits(
    sqpack: SharedSqPack,
    assets_dir: &Path,
    ids: BTreeSet<u32>,
    jobs: usize,
    force: bool,
    ui: &Ui,
) -> Result<()> {
    extract_tex_media(
        sqpack,
        ids,
        TexMediaSpec {
            out_dir: assets_dir.join("portraits"),
            label: "portraits",
            prefer_hr1: false,
            max_dim: Some(320),
            jobs,
            force,
        },
        ui,
    )
    .await
}

pub async fn extract_maps(
    sqpack: SharedSqPack,
    assets_dir: &Path,
    tex_ids: BTreeSet<String>,
    jobs: usize,
    force: bool,
    ui: &Ui,
) -> Result<()> {
    let out_dir = assets_dir.join("maps");
    let total = tex_ids.len();
    let pending: Vec<String> = tex_ids
        .into_iter()
        .filter(|tex_id| {
            let file_key = tex_id.replace('/', "_");
            force || !out_dir.join(format!("{file_key}.webp")).is_file()
        })
        .collect();
    let skipped = total - pending.len();

    let stage = ui.stage("maps", Some(total as u64), jobs);
    stage.inc(skipped as u64);
    if pending.is_empty() {
        stage.finish(format!("{total}/{total} · ↷{skipped} cached"));
        return Ok(());
    }
    fs::create_dir_all(&out_dir).with_context(|| format!("create {}", out_dir.display()))?;

    let extracted = Arc::new(AtomicUsize::new(0));
    let missing = Arc::new(AtomicUsize::new(0));

    let mut tasks = stream::iter(pending.into_iter().map(|tex_id| {
        let sqpack = Arc::clone(&sqpack);
        let out_dir = out_dir.clone();
        let stage = stage.clone();
        let extracted = Arc::clone(&extracted);
        let missing = Arc::clone(&missing);
        async move {
            let _guard = stage.track(format!("map {tex_id}"));
            let flat = tex_id.replace('/', "");
            let base_candidates = [
                format!("ui/map/{tex_id}/{flat}_m.tex"),
                format!("ui/map/{tex_id}/{flat}_s.tex"),
            ];
            let mut base_bytes = None;
            for path in &base_candidates {
                if let Some(bytes) = read_optional(&sqpack, path).await? {
                    base_bytes = Some(bytes);
                    break;
                }
            }
            let Some(base_bytes) = base_bytes else {
                let m = missing.fetch_add(1, Ordering::Relaxed) + 1;
                tracing::warn!(tex_id = %tex_id, "map texture not found in SqPack");
                stage.inc(1);
                stage.set_detail(format!("+{} ↷{skipped} ?{m}", extracted.load(Ordering::Relaxed)));
                return Ok::<(), anyhow::Error>(());
            };
            let mask_path = format!("ui/map/{tex_id}/{flat}m_m.tex");
            let mask_bytes = read_optional(&sqpack, &mask_path).await?;

            let file_key = tex_id.replace('/', "_");
            let dest = out_dir.join(format!("{file_key}.webp"));
            tokio::task::spawn_blocking(move || -> Result<()> {
                let webp = composite_map_to_webp(&base_bytes, mask_bytes.as_deref(), Some(1024))
                    .with_context(|| format!("convert map {tex_id} to WebP"))?;
                cas::write_atomic(&dest, &webp)
            })
            .await
            .context("map WebP worker panicked")??;

            let e = extracted.fetch_add(1, Ordering::Relaxed) + 1;
            stage.inc(1);
            stage.set_detail(format!("+{e} ↷{skipped}"));
            Ok(())
        }
    }))
    .buffer_unordered(jobs);

    while let Some(res) = tasks.next().await {
        res?;
    }
    drop(tasks);

    let ext = extracted.load(Ordering::Relaxed);
    let miss = missing.load(Ordering::Relaxed);
    stage.finish(format!("{total}/{total} · +{ext} ↷{skipped} ?{miss}"));
    tracing::info!(
        kind = "maps",
        extracted = ext,
        skipped,
        missing = miss,
        total,
        "map extraction complete"
    );
    Ok(())
}

struct TempWorkDir(PathBuf);

impl TempWorkDir {
    fn new(id: u32) -> Result<Self> {
        let seq = ORCH_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir =
            std::env::temp_dir().join(format!("db-assets-orch-{}-{id}-{seq}", std::process::id()));
        fs::create_dir_all(&dir).with_context(|| format!("create temp dir {}", dir.display()))?;
        Ok(Self(dir))
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempWorkDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

pub async fn extract_orchestrion(
    sqpack: SharedSqPack,
    assets_dir: &Path,
    tracks: Vec<(u32, String)>,
    jobs: usize,
    force: bool,
    ui: &Ui,
) -> Result<()> {
    let out_dir = assets_dir.join("orchestrion");
    let total = tracks.len();
    let pending: Vec<(u32, String)> = tracks
        .into_iter()
        .filter(|(id, _)| force || !out_dir.join(format!("{id}.mp3")).is_file())
        .collect();
    let skipped = total - pending.len();

    let stage = ui.stage(
        "orchestrion",
        Some(total as u64),
        if pending.is_empty() { 0 } else { jobs },
    );
    if skipped > 0 {
        stage.inc(skipped as u64);
    }

    if pending.is_empty() {
        stage.finish(format!("{total}/{total} · +0 ↷{skipped}"));
        tracing::info!(
            kind = "orchestrion",
            extracted = 0,
            skipped,
            total,
            "up to date"
        );
        return Ok(());
    }

    let extracted = Arc::new(AtomicUsize::new(0));
    let missing = Arc::new(AtomicUsize::new(0));

    let mut tasks = stream::iter(pending.into_iter().map(|(id, scd_path)| {
        let sqpack = Arc::clone(&sqpack);
        let out_dir = out_dir.clone();
        let extracted = Arc::clone(&extracted);
        let missing = Arc::clone(&missing);
        let stage = stage.clone();
        async move {
            let _guard = stage.track(format!("mp3   {id} · {scd_path}"));
            let Some(scd_bytes) = read_optional(&sqpack, &scd_path).await? else {
                missing.fetch_add(1, Ordering::Relaxed);
                tracing::warn!(kind = "orchestrion", id, path = %scd_path, "SCD not found in SqPack");
                stage.inc(1);
                return Ok::<(), anyhow::Error>(());
            };

            let tmp = TempWorkDir::new(id)?;
            let scd_file = tmp.path().join("track.scd");
            let wav_file = tmp.path().join("track.wav");
            let mp3_file = tmp.path().join("track.mp3");

            let scd_write = scd_file.clone();
            tokio::task::spawn_blocking(move || fs::write(&scd_write, &scd_bytes))
                .await
                .context("write temp SCD panicked")?
                .with_context(|| format!("write temp SCD for orchestrion {id}"))?;

            let vgm = Command::new("vgmstream-cli")
                .arg("-o")
                .arg(&wav_file)
                .arg(&scd_file)
                .output()
                .await
                .map_err(|err| {
                    if err.kind() == std::io::ErrorKind::NotFound {
                        anyhow::anyhow!(
                            "`vgmstream-cli` not found on PATH (required to decode orchestrion SCD files)"
                        )
                    } else {
                        anyhow::Error::new(err).context("spawn vgmstream-cli")
                    }
                })?;
            if !vgm.status.success() {
                bail!(
                    "vgmstream-cli failed for orchestrion {id} ({scd_path}): {}",
                    String::from_utf8_lossy(&vgm.stderr).trim()
                );
            }

            let ff = Command::new("ffmpeg")
                .args(["-nostdin", "-loglevel", "error", "-y", "-i"])
                .arg(&wav_file)
                .args(["-c:a", "libmp3lame", "-q:a", "4"])
                .arg(&mp3_file)
                .output()
                .await
                .map_err(|err| {
                    if err.kind() == std::io::ErrorKind::NotFound {
                        anyhow::anyhow!(
                            "`ffmpeg` not found on PATH (required to encode orchestrion MP3 files)"
                        )
                    } else {
                        anyhow::Error::new(err).context("spawn ffmpeg")
                    }
                })?;
            if !ff.status.success() {
                bail!(
                    "ffmpeg failed for orchestrion {id} ({scd_path}): {}",
                    String::from_utf8_lossy(&ff.stderr).trim()
                );
            }

            let dest = out_dir.join(format!("{id}.mp3"));
            tokio::task::spawn_blocking(move || -> Result<()> {
                let mp3 = fs::read(&mp3_file)
                    .with_context(|| format!("read encoded MP3 for orchestrion {id}"))?;
                cas::write_atomic(&dest, &mp3)
            })
            .await
            .context("commit MP3 panicked")??;

            let e = extracted.fetch_add(1, Ordering::Relaxed) + 1;
            stage.inc(1);
            stage.set_detail(format!("+{e} ↷{skipped}"));
            Ok(())
        }
    }))
    .buffer_unordered(jobs);

    while let Some(res) = tasks.next().await {
        res?;
    }
    drop(tasks);

    let ext = extracted.load(Ordering::Relaxed);
    let miss = missing.load(Ordering::Relaxed);
    stage.finish(format!("{total}/{total} · +{ext} ↷{skipped} ?{miss}"));
    tracing::info!(
        kind = "orchestrion",
        extracted = ext,
        skipped,
        missing = miss,
        total,
        "media extraction complete"
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Construct a valid minimal uncompressed B8G8R8A8 2D `.tex` file.
    fn synthetic_bgra_tex(width: u16, height: u16, pixel: [u8; 4]) -> Vec<u8> {
        let mut buf = vec![0u8; 80];
        // attributes: TYPE_2D (0x0080_0000)
        buf[0..4].copy_from_slice(&0x0080_0000u32.to_le_bytes());
        // format: B8G8R8A8 (0x1450)
        buf[4..8].copy_from_slice(&0x1450u32.to_le_bytes());
        buf[8..10].copy_from_slice(&width.to_le_bytes());
        buf[10..12].copy_from_slice(&height.to_le_bytes());
        buf[12..14].copy_from_slice(&1u16.to_le_bytes()); // depth
        buf[14] = 1; // mip_count
        buf[15] = 0; // array_size
        // mip 0 offset at byte 28 = 80
        buf[28..32].copy_from_slice(&80u32.to_le_bytes());
        let bgra = [pixel[2], pixel[1], pixel[0], pixel[3]];
        for _ in 0..(usize::from(width) * usize::from(height)) {
            buf.extend_from_slice(&bgra);
        }
        buf
    }

    #[test]
    fn encodes_tex_to_webp_and_downscales_large_portraits_proportionally() {
        let tex_small = synthetic_bgra_tex(64, 32, [200, 100, 50, 255]);
        let webp_small = tex_to_webp(&tex_small, None).unwrap();
        assert_eq!(&webp_small[0..4], b"RIFF");
        assert_eq!(&webp_small[8..12], b"WEBP");
        let decoded = image::load_from_memory_with_format(&webp_small, image::ImageFormat::WebP)
            .unwrap()
            .to_rgba8();
        assert_eq!(decoded.dimensions(), (64, 32));
        assert_eq!(decoded.get_pixel(0, 0).0, [200, 100, 50, 255]);

        // Oversized 640x320 portrait downscales proportionally to 320x160.
        let tex_large = synthetic_bgra_tex(640, 320, [10, 20, 30, 180]);
        let webp_portrait = tex_to_webp(&tex_large, Some(320)).unwrap();
        let decoded_p =
            image::load_from_memory_with_format(&webp_portrait, image::ImageFormat::WebP)
                .unwrap()
                .to_rgba8();
        assert_eq!(decoded_p.dimensions(), (320, 160));
        assert_eq!(decoded_p.get_pixel(0, 0).0, [10, 20, 30, 180]);

        // Already within 320x320 stays exact size.
        let webp_small_p = tex_to_webp(&tex_small, Some(320)).unwrap();
        let decoded_sp =
            image::load_from_memory_with_format(&webp_small_p, image::ImageFormat::WebP)
                .unwrap()
                .to_rgba8();
        assert_eq!(decoded_sp.dimensions(), (64, 32));
    }

    #[test]
    fn resolves_emote_icon_sqpack_paths() {
        assert_eq!(
            icon_paths(246201, true),
            [
                "ui/icon/246000/246201_hr1.tex".to_string(),
                "ui/icon/246000/246201.tex".to_string(),
            ]
        );
    }

    #[tokio::test]
    #[ignore]
    async fn verifies_all_emote_icons_decode_from_local_sqpack() {
        let data_dir = PathBuf::from(
            std::env::var("DB_ASSETS_DATA_DIR").unwrap_or_else(|_| "../../cdn/data".to_string()),
        );
        let game_dir = PathBuf::from(
            std::env::var("DB_ASSETS_GAME_DIR")
                .unwrap_or_else(|_| "/home/azurice/LinuxGames/ffxiv/game".to_string()),
        );
        let emote_icons = crate::data::load_emote_icons(&data_dir).unwrap();
        assert_eq!(emote_icons.len(), 295, "expected 295 unique emote icons");
        let sqpack = crate::sqpack::open_sqpack(&game_dir).await.unwrap();
        let mut decoded = 0usize;
        for icon_id in &emote_icons {
            let candidates = icon_paths(*icon_id, true);
            let mut found = None;
            for path in &candidates {
                if let Some(bytes) = read_optional(&sqpack, path).await.unwrap() {
                    found = Some(bytes);
                    break;
                }
            }
            let tex = found.unwrap_or_else(|| panic!("emote icon {icon_id} missing from SqPack"));
            let webp = tex_to_webp(&tex, None)
                .unwrap_or_else(|e| panic!("emote icon {icon_id} failed to decode: {e:#}"));
            assert_eq!(&webp[0..4], b"RIFF");
            decoded += 1;
        }
        assert_eq!(decoded, 295);
        println!("Verified {decoded}/295 emote icons from {}", game_dir.display());
    }

    #[tokio::test]
    #[ignore]
    async fn verifies_all_leve_icons_decode_from_local_sqpack() {
        let data_dir = PathBuf::from(
            std::env::var("DB_ASSETS_DATA_DIR").unwrap_or_else(|_| "../../cdn/data".to_string()),
        );
        let game_dir = PathBuf::from(
            std::env::var("DB_ASSETS_GAME_DIR")
                .unwrap_or_else(|_| "/home/azurice/LinuxGames/ffxiv/game".to_string()),
        );
        let out_dir = std::env::var("DB_ASSETS_LEVE_OUT_DIR").ok().map(PathBuf::from);
        if let Some(dir) = &out_dir {
            std::fs::create_dir_all(dir).unwrap();
        }
        let leve_icons = crate::data::load_leve_icons(&data_dir).unwrap();
        assert_eq!(leve_icons.len(), 65, "expected 65 unique leve tarot core icons");
        let sqpack = crate::sqpack::open_sqpack(&game_dir).await.unwrap();
        let mut decoded = 0usize;
        let mut total_bytes = 0usize;
        for icon_id in &leve_icons {
            let candidates = icon_paths(*icon_id, true);
            let mut found = None;
            for path in &candidates {
                if let Some(bytes) = read_optional(&sqpack, path).await.unwrap() {
                    found = Some(bytes);
                    break;
                }
            }
            let tex = found.unwrap_or_else(|| panic!("leve icon {icon_id} missing from SqPack"));
            let webp = tex_to_webp(&tex, None)
                .unwrap_or_else(|e| panic!("leve icon {icon_id} failed to decode: {e:#}"));
            assert_eq!(&webp[0..4], b"RIFF");
            total_bytes += webp.len();
            if let Some(dir) = &out_dir {
                std::fs::write(dir.join(format!("{icon_id}.webp")), &webp).unwrap();
            }
            decoded += 1;
        }
        assert_eq!(decoded, 65);
        println!(
            "Verified {decoded}/65 leve icons ({:.2} MB) from {}",
            total_bytes as f64 / (1024.0 * 1024.0),
            game_dir.display()
        );
    }
}
