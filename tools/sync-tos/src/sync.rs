use std::{collections::HashMap, env, time::Instant};

use anyhow::{Context, Result};
use futures_util::{StreamExt, stream};
use indicatif::{HumanBytes, ProgressBar};
use tracing::{Instrument, debug, info, info_span};

use crate::{
    args::Args,
    asset::{self, Asset, Payload, Policy},
    s3::{Config, RemoteObject, S3Client},
    ui::Ui,
};

#[derive(Default)]
struct Stats {
    uploads: u64,
    skipped: u64,
    raw_bytes: u64,
    wire_bytes: u64,
}

impl Stats {
    fn update_bar(&self, bar: &ProgressBar, stage: &str) {
        bar.set_position(self.uploads + self.skipped);
        bar.set_message(format!("{stage} · ↑{} ↷{}", self.uploads, self.skipped));
    }
}

async fn prepare(path: std::path::PathBuf, gzip: bool) -> Result<Payload> {
    let span = tracing::Span::current();
    tokio::task::spawn_blocking(move || span.in_scope(|| asset::prepare(&path, gzip)))
        .await
        .context("Payload worker failed")?
}

async fn process(
    asset: Asset,
    policy: Policy,
    remote: Option<&RemoteObject>,
    client: Option<&S3Client>,
    remote_prefix: &str,
    dry_run: bool,
    sent: &ProgressBar,
) -> Result<Option<(u64, u64)>> {
    let started = Instant::now();
    let payload = prepare(asset.path, policy.gzip).await?;
    debug!(
        elapsed_ms = started.elapsed().as_millis(),
        raw_bytes = payload.raw_len,
        wire_bytes = payload.data.len(),
        "Payload prepared"
    );
    if remote.is_some_and(|r| r.size == payload.data.len() as u64 && r.etag == payload.md5) {
        debug!("ETag and size match; skipped");
        return Ok(None);
    }
    if dry_run {
        sent.inc(payload.data.len() as u64);
    } else {
        let started = Instant::now();
        client
            .context("Upload requires an S3 client")?
            .put(
                &format!("{remote_prefix}{}", asset.key),
                &payload,
                policy,
                sent,
            )
            .await?;
        debug!(
            elapsed_ms = started.elapsed().as_millis(),
            "Upload completed"
        );
    }
    // Keep only counters when the future finishes; payload storage can be released immediately.
    Ok(Some((payload.raw_len, payload.data.len() as u64)))
}

pub async fn run(args: Args, ui: &Ui) -> Result<()> {
    let started = Instant::now();
    let dry_run = args.is_dry_run();
    let jobs = args.jobs.get();
    let client = if args.offline_dry_run {
        None
    } else {
        Some(S3Client::new(Config::from_env()?, jobs)?)
    };

    if let Some(key) = &args.delete {
        let key = key.trim_start_matches('/');
        asset::validate_key(key)?;
        if !dry_run {
            client
                .as_ref()
                .context("Delete requires an S3 client")?
                .delete(key)
                .await?;
        }
        info!(key, dry_run, "Delete finished");
        return Ok(());
    }
    if let [path, key] = args.put.as_slice() {
        let key = key.trim_start_matches('/');
        asset::validate_key(key)?;
        let spinner = ui.spinner("Preparing raw file");
        let payload = prepare(path.into(), false).await?;
        spinner.finish_and_clear();
        let sent = ui.bytes(dry_run);
        sent.set_message(key.to_owned());
        if dry_run {
            sent.inc(payload.data.len() as u64);
        } else {
            client
                .as_ref()
                .context("Upload requires an S3 client")?
                .put(key, &payload, Policy::raw_put(), &sent)
                .await?;
        }
        sent.finish_and_clear();
        info!(
            path,
            key,
            bytes = payload.raw_len,
            dry_run,
            elapsed_s = started.elapsed().as_secs_f64(),
            "Raw upload finished"
        );
        return Ok(());
    }

    let gzip_prefixes = args.gzip_prefixes();
    let prefix = env::var("TOS_PREFIX").unwrap_or_else(|_| "assets".to_owned());
    let prefix = prefix.trim_matches('/');
    if !prefix.is_empty() {
        asset::validate_key(prefix)?;
    }
    let remote_prefix = if prefix.is_empty() {
        String::new()
    } else {
        format!("{prefix}/")
    };
    let forced = !args.only.is_empty();
    let scanning = ui.spinner("Scanning local assets");
    let scan_started = Instant::now();
    let files = tokio::task::spawn_blocking(move || asset::collect(&args)).await??;
    scanning.finish_and_clear();
    info!(files = files.len(), jobs, dry_run, gzip_prefixes = ?gzip_prefixes,
        elapsed_s = scan_started.elapsed().as_secs_f64(), "Local scan completed");
    if files.is_empty() {
        info!("No files to sync");
        return Ok(());
    }

    let mut existing = HashMap::new();
    if !forced && let Some(client) = &client {
        let listing = ui.spinner("Listing remote objects");
        let list_started = Instant::now();
        let prefixes = asset::listing_prefixes(&files, &remote_prefix, jobs);
        info!(
            prefixes = prefixes.len(),
            bucket = client.bucket(),
            "Listing remote objects"
        );
        let mut lists = stream::iter(prefixes.into_iter().map(|prefix| {
            let listing = &listing;
            async move { client.list(&prefix, listing).await }
        }))
        .buffer_unordered(jobs);
        while let Some(result) = lists.next().await {
            existing.extend(result?);
        }
        listing.finish_and_clear();
        info!(
            objects = existing.len(),
            elapsed_s = list_started.elapsed().as_secs_f64(),
            "Remote inventory completed"
        );
    }

    let objects = ui.objects(files.len());
    let mut stats = Stats::default();
    // Existing CAS objects need neither a task nor file reads, gzip, or hashing.
    let pending: Vec<_> = files
        .into_iter()
        .filter(|file| {
            if Policy::classify(&file.key, &gzip_prefixes).immutable
                && existing.contains_key(&format!("{remote_prefix}{}", file.key))
            {
                stats.skipped += 1;
                false
            } else {
                true
            }
        })
        .collect();
    stats.update_bar(&objects, "planning");
    let planning = ui.spinner("Planning index publication order");
    let batches = tokio::task::spawn_blocking(move || asset::upload_batches(pending)).await??;
    planning.finish_and_clear();
    let sent = ui.bytes(dry_run);
    let upload_started = Instant::now();
    for (stage, batch) in batches {
        let phase_started = Instant::now();
        info!(stage, files = batch.len(), "Starting upload phase");
        stats.update_bar(&objects, &stage);
        let mut uploads = stream::iter(batch.into_iter().map(|file| {
            let remote = existing.get(&format!("{remote_prefix}{}", file.key));
            let policy = Policy::classify(&file.key, &gzip_prefixes);
            let span = info_span!("asset", key = %file.key);
            process(
                file,
                policy,
                remote,
                client.as_ref(),
                &remote_prefix,
                dry_run,
                &sent,
            )
            .instrument(span)
        }))
        .buffer_unordered(jobs);
        while let Some(result) = uploads.next().await {
            match result? {
                Some((raw_len, wire_len)) => {
                    stats.uploads += 1;
                    stats.raw_bytes += raw_len;
                    stats.wire_bytes += wire_len;
                }
                None => stats.skipped += 1,
            }
            stats.update_bar(&objects, &stage);
            sent.set_message(format!(
                "{} raw → {} payload",
                HumanBytes(stats.raw_bytes),
                HumanBytes(stats.wire_bytes)
            ));
            if (stats.uploads + stats.skipped).is_multiple_of(1000) {
                info!(
                    stage,
                    uploads = stats.uploads,
                    skipped = stats.skipped,
                    wire_bytes = stats.wire_bytes,
                    "Sync progress"
                );
            }
        }
        info!(
            stage,
            elapsed_s = phase_started.elapsed().as_secs_f64(),
            "Upload phase completed"
        );
    }
    objects.finish_and_clear();
    sent.finish_and_clear();
    info!(
        dry_run,
        uploaded = if dry_run { 0 } else { stats.uploads },
        planned = if dry_run { stats.uploads } else { 0 },
        skipped = stats.skipped,
        raw_bytes = stats.raw_bytes,
        wire_bytes = stats.wire_bytes,
        sent_bytes = sent.position(),
        payload_ratio = if stats.raw_bytes == 0 {
            0.0
        } else {
            stats.wire_bytes as f64 / stats.raw_bytes as f64
        },
        bytes_per_s = stats.wire_bytes as f64 / upload_started.elapsed().as_secs_f64().max(0.001),
        elapsed_s = started.elapsed().as_secs_f64(),
        "Sync completed"
    );
    Ok(())
}
