//! The webview's one path to the student's AI CLI. The TypeScript adapters (`@screen-buddy/ai`)
//! describe *what* to run; this module decides *whether* it may (only the three known CLIs, only
//! inside app-owned folders), runs it through `cli::run_until`, and owns the folders:
//!
//! - `<local app data>/profiles/<provider>`: the CLI's own sign-in and settings, never read here.
//! - `<local app data>/work/<run>`: a fresh folder per request, holding the student's
//!   attachments. Deleted when the run ends, however it ends.
//!
//! One run per profile at a time: two copies of a CLI writing the same sign-in and session files
//! at once can corrupt them, so a second request for the same provider waits its turn.

use std::collections::{HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, LazyLock, Mutex, MutexGuard, Once};
use std::time::Duration;

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::AppHandle;

use crate::cli::{self, ExitReason, Invocation, ProcessEvent};
use crate::error::AppError;
use crate::setup::{known_provider, local_dir, now_ms};

fn ai_error(message: impl Into<String>) -> AppError {
    AppError::Setup(message.into())
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// True when `candidate` is `root` or below it and never steps out with `..`.
fn inside(root: &Path, candidate: &Path) -> bool {
    candidate.starts_with(root)
        && !candidate
            .components()
            .any(|part| matches!(part, Component::ParentDir))
}

// ---------------------------------------------------------------- folders

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Dirs {
    profile_dir: String,
    work_dir: String,
}

static WORK_COUNTER: AtomicU64 = AtomicU64::new(0);
static SWEPT: Once = Once::new();

/// The provider's profile folder (created) and a fresh working folder (not yet created).
#[tauri::command]
pub fn prepare_dirs(app: AppHandle, provider: String) -> Result<Dirs, AppError> {
    let provider = known_provider(&provider)?;
    let root = local_dir(&app)?;
    let work_root = root.join("work");
    // Before this process makes its first work folder, anything in there is left over from a
    // run that crashed or was killed with the app.
    SWEPT.call_once(|| sweep(&work_root));
    let profile = root.join("profiles").join(provider);
    std::fs::create_dir_all(&profile)
        .map_err(|e| ai_error(format!("could not create the profile folder: {e}")))?;
    let work = work_root.join(format!(
        "{}-{}",
        now_ms(),
        WORK_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    Ok(Dirs {
        profile_dir: profile.to_string_lossy().into_owned(),
        work_dir: work.to_string_lossy().into_owned(),
    })
}

fn sweep(work_root: &Path) {
    for entry in std::fs::read_dir(work_root).into_iter().flatten().flatten() {
        remove_dir(&entry.path());
    }
}

/// Deletes `dir` and everything in it. Retries for a moment, because Windows keeps a file
/// locked until a process that was just killed has fully gone. True when nothing is left.
pub fn remove_dir(dir: &Path) -> bool {
    for attempt in 0..6 {
        match std::fs::remove_dir_all(dir) {
            Ok(()) => return true,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return true,
            Err(_) => std::thread::sleep(Duration::from_millis(50 << attempt)),
        }
    }
    !dir.exists()
}

/// Deletes the request's work folder when dropped, so it goes even if the run panics.
struct WorkDir(PathBuf);

impl Drop for WorkDir {
    fn drop(&mut self) {
        remove_dir(&self.0);
    }
}

// ---------------------------------------------------------------- one run per profile

/// Lets one run at a time use each profile.
#[derive(Default)]
pub struct ProfileGate {
    busy: Mutex<HashSet<String>>,
    freed: Condvar,
}

/// The right to use one profile, given back when dropped.
pub struct Turn<'a> {
    gate: &'a ProfileGate,
    profile: String,
}

impl ProfileGate {
    /// Waits until `profile` is free and takes it. `None` if `cancel` is set while waiting.
    pub fn enter(&self, profile: &str, cancel: &AtomicBool) -> Option<Turn<'_>> {
        let mut busy = lock(&self.busy);
        loop {
            if cancel.load(Ordering::SeqCst) {
                return None;
            }
            if busy.insert(profile.to_string()) {
                return Some(Turn {
                    gate: self,
                    profile: profile.to_string(),
                });
            }
            busy = match self.freed.wait_timeout(busy, Duration::from_millis(100)) {
                Ok((guard, _)) => guard,
                Err(poisoned) => poisoned.into_inner().0,
            };
        }
    }
}

impl Drop for Turn<'_> {
    fn drop(&mut self) {
        lock(&self.gate.busy).remove(&self.profile);
        self.gate.freed.notify_all();
    }
}

static GATE: LazyLock<ProfileGate> = LazyLock::new(ProfileGate::default);

// ---------------------------------------------------------------- runs

/// The cancel flag of every run in flight, by the id the webview picked for it.
static RUNS: LazyLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = LazyLock::new(Mutex::default);

/// The run's flag, created on first use. A cancel that arrives before its run starts creates
/// the flag already set, so the run never starts the CLI.
fn cancel_flag(run_id: &str) -> Arc<AtomicBool> {
    lock(&RUNS).entry(run_id.to_string()).or_default().clone()
}

fn check_invocation(
    app: &AppHandle,
    invocation: &Invocation,
    work_dir: &str,
) -> Result<PathBuf, AppError> {
    known_provider(&invocation.program)?;
    let work = PathBuf::from(work_dir);
    if !inside(&local_dir(app)?.join("work"), &work) {
        return Err(ai_error(
            "the working folder must be inside the app's work folder",
        ));
    }
    Ok(work)
}

/// Runs a request built by an adapter (`invocation(...)` or `statusInvocation(...)`) and streams
/// its output to `on_event`. Waits while another run uses the same profile. `cancel_cli` with the
/// same `run_id` stops it; so does `timeout_secs`. Either way the CLI's whole process tree is
/// killed and the work folder deleted.
#[tauri::command]
pub async fn run_cli(
    app: AppHandle,
    invocation: Invocation,
    work_dir: String,
    timeout_secs: u64,
    run_id: String,
    on_event: Channel<ProcessEvent>,
) -> Result<(), AppError> {
    let work = check_invocation(&app, &invocation, &work_dir)?;
    let cancel = cancel_flag(&run_id);
    let finished = tauri::async_runtime::spawn_blocking(move || {
        let _cleanup = WorkDir(work.clone());
        let send = |event| {
            let _ = on_event.send(event);
        };
        let Some(_turn) = GATE.enter(&invocation.program, &cancel) else {
            return send(ProcessEvent::Exit {
                code: None,
                reason: Some(ExitReason::Cancelled),
            });
        };
        let timeout = Duration::from_secs(timeout_secs.clamp(1, 900));
        cli::run_until(&invocation, &work, timeout, &cancel, send);
    })
    .await;
    lock(&RUNS).remove(&run_id);
    finished.map_err(|e| ai_error(e.to_string()))
}

/// Stops the run with this id: kills the CLI and its child processes, or keeps a queued run from
/// starting. The run's stream then ends with `{ type: "exit", reason: "cancelled" }`.
#[tauri::command]
pub fn cancel_cli(run_id: String) {
    cancel_flag(&run_id).store(true, Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::thread;
    use std::time::Instant;

    #[test]
    fn work_folders_must_stay_inside_the_app_work_folder() {
        let root = Path::new("/data/work");
        assert!(inside(root, Path::new("/data/work/123-0")));
        assert!(!inside(root, Path::new("/data/work/../profiles/claude")));
        assert!(!inside(root, Path::new("/data/work-evil/1")));
        assert!(!inside(root, Path::new("/elsewhere")));
    }

    #[test]
    fn a_second_run_on_the_same_profile_waits_for_the_first() {
        let gate = Arc::new(ProfileGate::default());
        let idle = AtomicBool::new(false);
        let first = gate.enter("codex", &idle).unwrap();
        // A different profile is not held up.
        drop(gate.enter("grok", &idle).unwrap());

        let (tx, rx) = mpsc::channel();
        let waiter = {
            let gate = gate.clone();
            thread::spawn(move || {
                let idle = AtomicBool::new(false);
                let _turn = gate.enter("codex", &idle).unwrap();
                tx.send(Instant::now()).unwrap();
            })
        };
        assert!(
            rx.recv_timeout(Duration::from_millis(300)).is_err(),
            "the second run started early"
        );
        let released = Instant::now();
        drop(first);
        let started = rx
            .recv_timeout(Duration::from_secs(2))
            .expect("the second run never started");
        assert!(started >= released);
        waiter.join().unwrap();
    }

    #[test]
    fn a_run_waiting_for_its_turn_can_be_cancelled() {
        let gate = Arc::new(ProfileGate::default());
        let _held = gate.enter("claude", &AtomicBool::new(false)).unwrap();
        let cancel = Arc::new(AtomicBool::new(false));
        let waiter = {
            let (gate, cancel) = (gate.clone(), cancel.clone());
            thread::spawn(move || gate.enter("claude", &cancel).is_none())
        };
        thread::sleep(Duration::from_millis(150));
        cancel.store(true, Ordering::SeqCst);
        assert!(
            waiter.join().unwrap(),
            "a cancelled wait must not get a turn"
        );
    }

    #[test]
    fn a_cancel_that_arrives_first_still_stops_the_run() {
        cancel_cli("early-run".into());
        assert!(cancel_flag("early-run").load(Ordering::SeqCst));
        lock(&RUNS).remove("early-run");
        assert!(!cancel_flag("fresh-run").load(Ordering::SeqCst));
        lock(&RUNS).remove("fresh-run");
    }

    #[test]
    fn removes_a_work_folder_with_everything_in_it_and_tolerates_a_missing_one() {
        let dir = std::env::temp_dir().join(format!("sb-ai-test-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("nested")).unwrap();
        std::fs::write(dir.join("nested").join("attachment-1.png"), [1, 2, 3]).unwrap();
        drop(WorkDir(dir.clone()));
        assert!(!dir.exists());
        assert!(remove_dir(&dir));
    }

    #[test]
    fn sweeps_folders_left_by_an_earlier_run() {
        let root = std::env::temp_dir().join(format!("sb-ai-sweep-{}", std::process::id()));
        for name in ["1-0", "2-1"] {
            std::fs::create_dir_all(root.join(name)).unwrap();
            std::fs::write(root.join(name).join("system.txt"), "x").unwrap();
        }
        sweep(&root);
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 0);
        let _ = std::fs::remove_dir_all(&root);
        sweep(&root); // a missing work folder is fine
    }
}
