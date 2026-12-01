use std::{io::IsTerminal, time::Duration};

use indicatif::{MultiProgress, ProgressBar, ProgressDrawTarget, ProgressState, ProgressStyle};
use tracing_indicatif::writer::IndicatifWriter;
use tracing_subscriber::{EnvFilter, prelude::*};

pub struct Ui {
    multi: MultiProgress,
}

impl Ui {
    pub fn new(hidden: bool) -> Self {
        let target = if hidden {
            ProgressDrawTarget::hidden()
        } else {
            ProgressDrawTarget::stderr_with_hz(10)
        };
        Self {
            multi: MultiProgress::with_draw_target(target),
        }
    }

    pub fn init_tracing(&self) {
        tracing_subscriber::registry()
            .with(
                EnvFilter::try_from_default_env()
                    .unwrap_or_else(|_| EnvFilter::new("info,hyper=warn,reqwest=warn")),
            )
            .with(
                tracing_subscriber::fmt::layer()
                    .with_target(false)
                    .with_ansi(std::io::stderr().is_terminal())
                    .with_writer(IndicatifWriter::<tracing_indicatif::writer::Stderr>::new(
                        self.multi.clone(),
                    )),
            )
            .init();
    }

    pub fn spinner(&self, message: &str) -> ProgressBar {
        let bar = self.multi.add(ProgressBar::new_spinner());
        bar.set_style(
            ProgressStyle::with_template("{spinner:.cyan} {elapsed_precise} {msg}").unwrap(),
        );
        bar.set_message(message.to_owned());
        bar.enable_steady_tick(Duration::from_millis(100));
        bar
    }

    pub fn objects(&self, count: usize) -> ProgressBar {
        let bar = self.multi.add(ProgressBar::new(count as u64));
        bar.set_style(
            ProgressStyle::with_template(
                "{elapsed_precise} {wide_bar:.cyan/blue} {human_pos}/{human_len} {rate} ETA {eta} {msg}",
            )
            .unwrap()
            .with_key("rate", |state: &ProgressState, out: &mut dyn std::fmt::Write| {
                let _ = write!(out, "{:.0}/s", state.per_sec());
            }),
        );
        bar.enable_steady_tick(Duration::from_millis(100));
        bar
    }

    pub fn bytes(&self, dry_run: bool) -> ProgressBar {
        let bar = self.multi.add(ProgressBar::new_spinner());
        bar.set_style(
            ProgressStyle::with_template(
                "{spinner:.green} {prefix} {bytes} · {bytes_per_sec} {msg}",
            )
            .unwrap(),
        );
        bar.set_prefix(if dry_run { "planned" } else { "sent" });
        bar.enable_steady_tick(Duration::from_millis(100));
        bar
    }

    pub fn clear(&self) {
        let _ = self.multi.clear();
    }
}
