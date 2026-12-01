mod args;
mod asset;
mod s3;
mod sync;
mod ui;

use anyhow::{Context, Result};
use clap::Parser;

fn main() -> std::process::ExitCode {
    // Load before starting runtime threads; exported environment values take precedence.
    let dotenv = dotenvy::from_path(".env");
    let args = args::Args::parse();
    let ui = ui::Ui::new(args.no_progress);
    ui.init_tracing();
    let result = (|| -> Result<()> {
        match dotenv {
            Ok(()) => {}
            Err(dotenvy::Error::Io(err)) if err.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => {
                anyhow::bail!("Could not load .env; check file permissions and dotenv syntax")
            }
        }
        tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()?
            .block_on(async {
                tokio::select! {
                    result = sync::run(args, &ui) => result,
                    signal = tokio::signal::ctrl_c() => {
                        signal.context("Install Ctrl-C handler")?;
                        anyhow::bail!("Sync interrupted");
                    }
                }
            })
    })();
    ui.clear();
    match result {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(error) => {
            tracing::error!(error = %format!("{error:#}"), "sync-tos failed");
            std::process::ExitCode::FAILURE
        }
    }
}
