use std::{
    io::IsTerminal,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use indicatif::{MultiProgress, ProgressBar, ProgressDrawTarget, ProgressState, ProgressStyle};
use tracing_indicatif::writer::IndicatifWriter;
use tracing_subscriber::{EnvFilter, prelude::*};

const MAX_VISIBLE_LEAVES: usize = 6;
const LEAF_REFRESH_INTERVAL: Duration = Duration::from_millis(50);
const SPINNER_TICKS: &[&str] = &["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

#[derive(Clone)]
pub struct Ui {
    multi: MultiProgress,
    root: Arc<Mutex<Option<RootBars>>>,
    hidden: bool,
}

struct RootBars {
    header: ProgressBar,
    total: ProgressBar,
    started: Instant,
}

impl Ui {
    pub fn new(no_progress: bool) -> Self {
        let hidden = no_progress || !std::io::stderr().is_terminal();
        let target = if hidden {
            ProgressDrawTarget::hidden()
        } else {
            ProgressDrawTarget::stderr_with_hz(12)
        };
        Self {
            multi: MultiProgress::with_draw_target(target),
            root: Arc::new(Mutex::new(None)),
            hidden,
        }
    }

    pub fn init_tracing(&self) {
        tracing_subscriber::registry()
            .with(EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")))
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

    /// Start the `nh`-style tree: a header at the top and a pinned overall bar at the bottom.
    pub fn begin(&self, title: &str) {
        if self.hidden {
            return;
        }
        let header = self.multi.add(ProgressBar::new_spinner());
        header.set_style(
            ProgressStyle::with_template("{prefix:.bold.cyan} {msg:.bold} {elapsed_precise:.dim}")
                .unwrap(),
        );
        header.set_prefix("┏━");
        header.set_message(title.to_owned());
        header.enable_steady_tick(Duration::from_millis(200));

        let total = self.multi.add(ProgressBar::new(0));
        total.set_style(total_bar_style());
        total.set_prefix("┗━");
        total.enable_steady_tick(Duration::from_millis(100));

        *self.root.lock().unwrap_or_else(|e| e.into_inner()) = Some(RootBars {
            header,
            total,
            started: Instant::now(),
        });
    }

    /// Open a tree branch stage inserted right above the pinned bottom total bar.
    pub fn stage(&self, name: &str, total: Option<u64>, max_workers: usize) -> Stage {
        let started = Instant::now();
        let total_bar = self
            .root
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .map(|r| r.total.clone());

        let bar = if let Some(ref tb) = total_bar {
            self.multi
                .insert_before(tb, ProgressBar::new(total.unwrap_or(0)))
        } else {
            self.multi.add(ProgressBar::new(total.unwrap_or(0)))
        };

        if let Some(len) = total {
            bar.set_style(
                ProgressStyle::with_template(
                    "┣━ {spinner:.cyan} {prefix:<11.bold} {human_pos}/{human_len} {msg:.dim}",
                )
                .unwrap()
                .tick_strings(SPINNER_TICKS),
            );
            if let Some(ref tb) = total_bar {
                tb.inc_length(len);
                tb.set_message(name.to_owned());
            }
        } else {
            bar.set_style(
                ProgressStyle::with_template("┣━ {spinner:.cyan} {prefix:<11.bold} {msg:.dim}")
                    .unwrap()
                    .tick_strings(SPINNER_TICKS),
            );
            if let Some(ref tb) = total_bar {
                tb.set_message(name.to_owned());
            }
        }
        bar.set_prefix(name.to_owned());
        bar.enable_steady_tick(Duration::from_millis(80));

        let leaves = if !self.hidden && max_workers > 0 {
            Some(Arc::new(LeafPool {
                multi: self.multi.clone(),
                total_bar: total_bar.clone(),
                visible: max_workers.min(MAX_VISIBLE_LEAVES),
                allow_overflow: max_workers > MAX_VISIBLE_LEAVES,
                state: Mutex::new(LeafState {
                    bars: Vec::new(),
                    active: Vec::new(),
                    last_draw: Instant::now() - LEAF_REFRESH_INTERVAL,
                }),
            }))
        } else {
            None
        };

        Stage {
            name: name.to_owned(),
            bar,
            total_bar,
            leaves,
            started,
        }
    }

    /// Finish the tree cleanly, keeping the completed summary tree visible on screen.
    pub fn finish(&self, summary: &str) {
        let root = self.root.lock().unwrap_or_else(|e| e.into_inner()).take();
        if let Some(r) = root {
            let elapsed = format_elapsed(r.started.elapsed());
            r.header.set_style(
                ProgressStyle::with_template("{prefix:.bold.cyan} {msg:.bold}").unwrap(),
            );
            r.header.finish();

            r.total
                .set_style(ProgressStyle::with_template("┗━ {prefix:.bold.green} {msg}").unwrap());
            r.total.set_prefix("✓");
            r.total
                .finish_with_message(format!("{summary} ({elapsed})"));
        }
    }

    /// Abort/clear the tree on error or Ctrl-C so error logs render cleanly.
    pub fn abort(&self) {
        let _ = self.root.lock().unwrap_or_else(|e| e.into_inner()).take();
        let _ = self.multi.clear();
    }
}

#[derive(Clone)]
pub struct Stage {
    name: String,
    bar: ProgressBar,
    total_bar: Option<ProgressBar>,
    leaves: Option<Arc<LeafPool>>,
    started: Instant,
}

struct LeafPool {
    multi: MultiProgress,
    total_bar: Option<ProgressBar>,
    visible: usize,
    allow_overflow: bool,
    state: Mutex<LeafState>,
}

struct LeafState {
    bars: Vec<ProgressBar>,
    active: Vec<Option<String>>,
    last_draw: Instant,
}

pub struct TaskGuard {
    pool: Option<Arc<LeafPool>>,
    slot: usize,
}

impl Stage {
    pub fn inc(&self, delta: u64) {
        self.bar.inc(delta);
        if let Some(ref tb) = self.total_bar {
            tb.inc(delta);
        }
    }

    pub fn inc_length(&self, delta: u64) {
        self.bar.inc_length(delta);
        if let Some(ref tb) = self.total_bar {
            tb.inc_length(delta);
        }
    }

    pub fn set_detail(&self, msg: impl Into<String>) {
        self.bar.set_message(msg.into());
    }

    /// Track a currently active unit of work as a child leaf under this stage.
    pub fn track(&self, label: impl Into<String>) -> TaskGuard {
        let Some(ref pool) = self.leaves else {
            return TaskGuard {
                pool: None,
                slot: 0,
            };
        };
        let label = label.into();
        let slot = {
            let mut st = pool.state.lock().unwrap_or_else(|e| e.into_inner());
            let idx = if let Some(pos) = st.active.iter().position(Option::is_none) {
                st.active[pos] = Some(label);
                pos
            } else {
                st.active.push(Some(label));
                st.active.len() - 1
            };
            pool.maybe_redraw(&mut st, false);
            idx
        };
        TaskGuard {
            pool: Some(Arc::clone(pool)),
            slot,
        }
    }

    /// Collapse worker leaves and lock this branch as completed (`┣━ ✓ ...`).
    pub fn finish(self, summary: impl Into<String>) {
        if let Some(pool) = self.leaves {
            pool.clear_all();
        }
        let elapsed = format_elapsed(self.started.elapsed());
        self.bar
            .set_style(ProgressStyle::with_template("┣━ {prefix:.green} {msg}").unwrap());
        self.bar.set_prefix("✓");
        self.bar.finish_with_message(format!(
            "{:<11} {} ({})",
            self.name,
            summary.into(),
            elapsed
        ));
    }

    pub fn cancel(self) {
        if let Some(pool) = self.leaves {
            pool.clear_all();
        }
        self.bar.finish_and_clear();
    }
}

impl Drop for TaskGuard {
    fn drop(&mut self) {
        if let Some(ref pool) = self.pool {
            let mut st = pool.state.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(entry) = st.active.get_mut(self.slot) {
                *entry = None;
            }
            pool.maybe_redraw(&mut st, false);
        }
    }
}

impl LeafPool {
    fn clear_all(&self) {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        for leaf in st.bars.drain(..) {
            leaf.finish_and_clear();
        }
    }

    fn maybe_redraw(&self, st: &mut LeafState, force: bool) {
        let now = Instant::now();
        if !force && now.duration_since(st.last_draw) < LEAF_REFRESH_INTERVAL {
            return;
        }
        st.last_draw = now;

        let live: Vec<&str> = st.active.iter().filter_map(|s| s.as_deref()).collect();
        let total_live = live.len();
        let shown = total_live.min(self.visible);
        let overflow = total_live.saturating_sub(shown);
        let has_overflow = overflow > 0 && self.allow_overflow;
        let needed = shown + usize::from(has_overflow);

        while st.bars.len() < needed {
            let leaf = if let Some(ref tb) = self.total_bar {
                self.multi.insert_before(tb, ProgressBar::new_spinner())
            } else {
                self.multi.add(ProgressBar::new_spinner())
            };
            leaf.set_style(ProgressStyle::with_template("{msg}").unwrap());
            st.bars.push(leaf);
        }
        while st.bars.len() > needed {
            if let Some(leaf) = st.bars.pop() {
                leaf.finish_and_clear();
            }
        }

        for (i, bar) in st.bars.iter().enumerate() {
            if i < shown {
                let is_last = i + 1 == shown && !has_overflow;
                let branch = if is_last { "└─" } else { "├─" };
                let text = truncate_middle(live[i], 76);
                bar.set_message(format!("┃  {branch} {text}"));
            } else if has_overflow {
                bar.set_message(format!("┃  └─ … +{overflow} more active"));
            }
        }
    }
}

fn total_bar_style() -> ProgressStyle {
    ProgressStyle::with_template(
        "{prefix:.bold.cyan} {wide_bar:.cyan/blue} {human_pos}/{human_len} ({percent}%) {rate} ETA {eta} · {msg:.cyan}",
    )
    .unwrap()
    .progress_chars("━━─")
    .with_key("rate", |state: &ProgressState, out: &mut dyn std::fmt::Write| {
        let _ = write!(out, "{:.0}/s", state.per_sec());
    })
}

fn format_elapsed(d: Duration) -> String {
    let secs = d.as_secs_f64();
    if secs < 60.0 {
        format!("{secs:.1}s")
    } else {
        let mins = (secs / 60.0).floor() as u64;
        let rem = secs - (mins as f64) * 60.0;
        format!("{mins}m{rem:04.1}s")
    }
}

fn truncate_middle(s: &str, max_chars: usize) -> String {
    let count = s.chars().count();
    if count <= max_chars {
        return s.to_owned();
    }
    let keep = max_chars.saturating_sub(1);
    let head = keep / 2;
    let tail = keep - head;
    let start: String = s.chars().take(head).collect();
    let end: String = s.chars().skip(count - tail).collect();
    format!("{start}…{end}")
}
