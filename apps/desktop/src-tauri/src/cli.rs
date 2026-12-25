//! Starts a local AI CLI for one request. The TypeScript adapters in `@screen-buddy/ai`
//! describe the process (`Invocation`); this module runs it in a fresh working folder and
//! streams its output. It never reads or stores credentials: each CLI signs itself in.
//!
//! A run ends one of three ways: the CLI exits, the caller cancels, or the time limit passes.
//! The last two kill the CLI *and every process it started* (a Windows job object, a Unix process
//! group), so a cancelled answer never keeps a model call or a tool running in the background.

use std::collections::HashMap;
use std::ffi::{OsStr, OsString};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use base64::Engine;
use serde::{Deserialize, Serialize};

use crate::search_path::{self, search_path};

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct InvocationFile {
    pub name: String,
    /// Base64, because the invocation crosses IPC and JSON.
    pub base64: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Invocation {
    pub program: String,
    pub args: Vec<String>,
    pub stdin: Option<String>,
    /// Removed from the inherited environment before `env` is applied.
    #[serde(default, rename = "envRemove")]
    pub env_remove: Vec<String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
    #[serde(default)]
    pub files: Vec<InvocationFile>,
}

/// Why this module ended a process instead of the process exiting by itself.
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ExitReason {
    Timeout,
    Cancelled,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ProcessEvent {
    Stdout {
        chunk: String,
    },
    Stderr {
        chunk: String,
    },
    Exit {
        code: Option<i32>,
        #[serde(skip_serializing_if = "Option::is_none")]
        reason: Option<ExitReason>,
    },
    SpawnFailed {
        detail: String,
    },
}

/// How often the run loop checks for a cancel, the deadline and the child's exit.
const POLL: Duration = Duration::from_millis(50);
/// How long output may keep coming after the CLI itself exited, from a child it left running.
const LINGER: Duration = Duration::from_secs(2);

/// The PATH a CLI is looked up in and started with: `search_path()`, plus on macOS the login
/// shell's PATH. An app opened from Finder gets only `/usr/bin:/bin:/usr/sbin:/sbin`, while the
/// vendor installers add their folders in the shell's startup files.
pub fn spawn_path() -> OsString {
    let path = search_path();
    if cfg!(target_os = "macos") && !search_path::overridden() {
        search_path::merge(&path, &login_entries())
    } else {
        path
    }
}

/// Finds `program` the way a shell would, including `.exe`/`.cmd` shims on Windows. GUI apps
/// launched from Explorer inherit PATH from the registry, which is why the first-run wizard
/// calls this rather than trusting a terminal's PATH.
pub fn resolve(program: &str) -> Option<PathBuf> {
    resolve_in(program, &spawn_path())
}

/// `resolve` against an explicit PATH. `program` may also be an absolute path.
pub fn resolve_in(program: &str, path: &OsStr) -> Option<PathBuf> {
    let direct = Path::new(program);
    if direct.is_absolute() && direct.is_file() {
        return Some(direct.to_path_buf());
    }
    let extensions: Vec<OsString> = if cfg!(windows) {
        let pathext = std::env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into());
        pathext
            .split(';')
            .filter(|e| !e.is_empty())
            .map(OsString::from)
            .collect()
    } else {
        vec![OsString::new()]
    };
    std::env::split_paths(path).find_map(|dir| {
        extensions.iter().find_map(|ext| {
            let mut name = OsString::from(program);
            name.push(ext);
            let candidate = dir.join(name);
            candidate.is_file().then_some(candidate)
        })
    })
}

// ---------------------------------------------------------------- macOS login shell

const PATH_MARK: &str = "__SCREEN_BUDDY_PATH__";
/// Startup files change when a vendor installer runs, so the answer is only kept for a minute.
const LOGIN_PATH_TTL: Duration = Duration::from_secs(60);
static LOGIN_PATH: Mutex<Option<(Instant, Vec<PathBuf>)>> = Mutex::new(None);

/// The login shell's PATH entries plus the folders the vendors' macOS installers use, in case
/// the shell could not be asked (no `$SHELL`, or a startup file that hangs).
fn login_entries() -> Vec<PathBuf> {
    let mut cache = LOGIN_PATH
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some((at, entries)) = cache.as_ref() {
        if at.elapsed() < LOGIN_PATH_TTL {
            return entries.clone();
        }
    }
    let shell = std::env::var_os("SHELL").unwrap_or_else(|| "/bin/zsh".into());
    let mut entries: Vec<PathBuf> = login_shell_path(Path::new(&shell), Duration::from_secs(5))
        .map(|path| std::env::split_paths(&path).collect())
        .unwrap_or_default();
    if let Some(home) = std::env::var_os("HOME") {
        // Claude Code and Codex install to ~/.local/bin, Grok to ~/.grok/bin.
        entries.extend([".local/bin", ".grok/bin"].map(|dir| Path::new(&home).join(dir)));
    }
    entries.extend(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from));
    *cache = Some((Instant::now(), entries.clone()));
    entries
}

/// Asks `shell` for the PATH a new Terminal window would get. Gives up after `timeout`: a
/// startup file can wait for input or start something that never exits.
pub fn login_shell_path(shell: &Path, timeout: Duration) -> Option<String> {
    let script = format!("printf '{PATH_MARK}%s{PATH_MARK}' \"$PATH\"");
    let mut child = Command::new(shell)
        .args(["-l", "-i", "-c", &script])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut stdout = child.stdout.take()?;
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        // Stops at the second marker, not at end of file: a startup file may leave a background
        // process holding stdout open.
        let (mut seen, mut buffer) = (Vec::new(), [0u8; 4096]);
        while let Ok(n) = stdout.read(&mut buffer) {
            if n == 0 {
                break;
            }
            seen.extend_from_slice(&buffer[..n]);
            if let Some(path) = parse_marked_path(&String::from_utf8_lossy(&seen)) {
                let _ = tx.send(path.to_string());
                return;
            }
        }
    });
    let path = rx.recv_timeout(timeout).ok();
    let _ = child.kill();
    let _ = child.wait();
    path
}

/// The text between the two markers, ignoring whatever the startup files printed around it.
pub fn parse_marked_path(output: &str) -> Option<&str> {
    let start = output.find(PATH_MARK)? + PATH_MARK.len();
    let length = output[start..].find(PATH_MARK)?;
    Some(&output[start..start + length]).filter(|path| !path.is_empty())
}

// ---------------------------------------------------------------- process tree

#[cfg(windows)]
mod tree {
    use std::os::windows::io::AsRawHandle;
    use std::process::{Child, Command};

    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    pub fn prepare(_: &mut Command) {}

    /// A job object holding the CLI. Every process it starts joins the job, and closing the job
    /// (when the run ends, or when this app dies) kills whatever is still in it.
    pub struct Tree {
        job: Option<HANDLE>,
        pid: u32,
    }

    impl Tree {
        pub fn adopt(child: &Child) -> Self {
            // SAFETY: plain Win32 calls on handles this function owns; `info` outlives the call
            // that reads it.
            let job = unsafe {
                CreateJobObjectW(None, PCWSTR::null()).ok().and_then(|job| {
                    let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
                    info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                    let joined = SetInformationJobObject(
                        job,
                        JobObjectExtendedLimitInformation,
                        std::ptr::from_ref(&info).cast(),
                        std::mem::size_of_val(&info) as u32,
                    )
                    .and_then(|()| AssignProcessToJobObject(job, HANDLE(child.as_raw_handle())));
                    if joined.is_ok() {
                        Some(job)
                    } else {
                        let _ = CloseHandle(job);
                        None
                    }
                })
            };
            Self {
                job,
                pid: child.id(),
            }
        }

        pub fn kill(&self, child: &mut Child) {
            match self.job {
                // SAFETY: `job` is open until `drop`.
                Some(job) => unsafe {
                    let _ = TerminateJobObject(job, 1);
                },
                // No job (assigning can fail inside some sandboxes): walk the tree by parent id.
                None => {
                    use std::os::windows::process::CommandExt;
                    let _ = Command::new("taskkill")
                        .args(["/T", "/F", "/PID", &self.pid.to_string()])
                        .creation_flags(0x0800_0000)
                        .output();
                }
            }
            let _ = child.kill();
        }
    }

    impl Drop for Tree {
        fn drop(&mut self) {
            if let Some(job) = self.job.take() {
                // SAFETY: closed exactly once.
                unsafe {
                    let _ = CloseHandle(job);
                }
            }
        }
    }
}

#[cfg(unix)]
mod tree {
    use std::process::{Child, Command, Stdio};

    /// The CLI leads a new process group, which its children join.
    pub fn prepare(command: &mut Command) {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }

    pub struct Tree {
        group: u32,
    }

    impl Tree {
        pub fn adopt(child: &Child) -> Self {
            Self { group: child.id() }
        }

        pub fn kill(&self, child: &mut Child) {
            let program = if std::path::Path::new("/bin/kill").is_file() {
                "/bin/kill"
            } else {
                "kill"
            };
            let _ = Command::new(program)
                .args(["-s", "KILL", "--", &format!("-{}", self.group)])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
            let _ = child.kill();
        }
    }
}

// ---------------------------------------------------------------- run

fn command(executable: &Path) -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(executable);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW: a release build has no console, so each console child would
        // otherwise flash a terminal window at the student.
        command.creation_flags(0x0800_0000);
    }
    tree::prepare(&mut command);
    command
}

fn pump(
    mut reader: impl Read + Send + 'static,
    wrap: fn(String) -> ProcessEvent,
    tx: mpsc::Sender<ProcessEvent>,
) {
    thread::spawn(move || {
        let mut buffer = [0u8; 8192];
        let mut pending = Vec::new();
        while let Ok(n) = reader.read(&mut buffer) {
            if n == 0 {
                break;
            }
            pending.extend_from_slice(&buffer[..n]);
            // Only forward complete UTF-8; a code point can straddle two reads.
            let valid = match std::str::from_utf8(&pending) {
                Ok(_) => pending.len(),
                Err(error) => error.valid_up_to(),
            };
            if valid > 0 {
                let text = String::from_utf8_lossy(&pending[..valid]).into_owned();
                pending.drain(..valid);
                if tx.send(wrap(text)).is_err() {
                    return;
                }
            }
        }
        if !pending.is_empty() {
            let _ = tx.send(wrap(String::from_utf8_lossy(&pending).into_owned()));
        }
    });
}

/// `run_until` with no way to cancel.
pub fn run(
    invocation: &Invocation,
    work_dir: &Path,
    timeout: Duration,
    emit: impl FnMut(ProcessEvent),
) {
    run_until(invocation, work_dir, timeout, &AtomicBool::new(false), emit);
}

/// Runs `invocation` in `work_dir` (created if needed) and reports every event to `emit`.
/// Setting `cancel`, or passing `timeout`, kills the process tree. Always ends with `Exit` or
/// `SpawnFailed`; `Exit.reason` says when this function ended the process.
pub fn run_until(
    invocation: &Invocation,
    work_dir: &Path,
    timeout: Duration,
    cancel: &AtomicBool,
    mut emit: impl FnMut(ProcessEvent),
) {
    let fail = |detail: String| ProcessEvent::SpawnFailed { detail };
    let Some(executable) = resolve(&invocation.program) else {
        return emit(fail(format!("{} is not on PATH", invocation.program)));
    };
    if let Err(error) = std::fs::create_dir_all(work_dir) {
        return emit(fail(format!(
            "could not create the working folder: {error}"
        )));
    }
    for file in &invocation.files {
        let name = Path::new(&file.name);
        if name.components().count() != 1 || name.file_name().is_none() {
            return emit(fail(format!("unsafe file name {:?}", file.name)));
        }
        let bytes = match base64::engine::general_purpose::STANDARD.decode(&file.base64) {
            Ok(bytes) => bytes,
            Err(error) => return emit(fail(format!("bad file data for {}: {error}", file.name))),
        };
        if let Err(error) = std::fs::write(work_dir.join(name), bytes) {
            return emit(fail(format!("could not write {}: {error}", file.name)));
        }
    }

    let mut process = command(&executable);
    // The child sees the same PATH the app searched, including entries a vendor installer
    // added after this app started.
    process.env("PATH", spawn_path());
    for name in &invocation.env_remove {
        process.env_remove(name);
    }
    let mut child = match process
        .args(&invocation.args)
        .envs(&invocation.env)
        .current_dir(work_dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
    {
        Ok(child) => child,
        Err(error) => {
            return emit(fail(format!(
                "could not start {}: {error}",
                executable.display()
            )))
        }
    };
    let tree = tree::Tree::adopt(&child);

    let (tx, rx) = mpsc::channel();
    pump(
        child.stdout.take().expect("piped"),
        |chunk| ProcessEvent::Stdout { chunk },
        tx.clone(),
    );
    pump(
        child.stderr.take().expect("piped"),
        |chunk| ProcessEvent::Stderr { chunk },
        tx,
    );
    let mut stdin = child.stdin.take().expect("piped");
    let input = invocation.stdin.clone().unwrap_or_default();
    // Write on a thread: a large stdin can fill the pipe before the child starts reading.
    thread::spawn(move || {
        let _ = stdin.write_all(input.as_bytes());
    });

    let (status, reason, pipes_open) = watch(&mut child, &rx, timeout, cancel, &mut emit);
    if reason.is_some() || pipes_open {
        // Cancelled, out of time, or the CLI exited and left a child holding its output open.
        tree.kill(&mut child);
    }
    if reason == Some(ExitReason::Timeout) {
        emit(ProcessEvent::Stderr {
            chunk: format!("\n[screen-buddy] killed after {timeout:?}\n"),
        });
    }
    let code = status
        .or_else(|| child.wait().ok())
        .and_then(|status| status.code());
    drop(tree);
    emit(ProcessEvent::Exit { code, reason });
}

/// Forwards output until the run is over. Returns the exit status if the child exited, why the
/// run was stopped if it was, and whether something still holds the output pipes open.
fn watch(
    child: &mut Child,
    rx: &mpsc::Receiver<ProcessEvent>,
    timeout: Duration,
    cancel: &AtomicBool,
    emit: &mut impl FnMut(ProcessEvent),
) -> (Option<std::process::ExitStatus>, Option<ExitReason>, bool) {
    let deadline = Instant::now() + timeout;
    let (mut open, mut status, mut exited_at) = (true, None, None::<Instant>);
    loop {
        if open {
            match rx.recv_timeout(POLL) {
                Ok(event) => emit(event),
                Err(mpsc::RecvTimeoutError::Disconnected) => open = false,
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
        } else {
            thread::sleep(POLL);
        }
        if status.is_none() {
            status = child.try_wait().ok().flatten();
            if status.is_some() {
                exited_at = Some(Instant::now());
            }
        }
        if status.is_some() && (!open || exited_at.is_some_and(|at| at.elapsed() > LINGER)) {
            return (status, None, open);
        }
        if cancel.load(Ordering::SeqCst) {
            return (status, Some(ExitReason::Cancelled), open);
        }
        if Instant::now() >= deadline {
            return (status, Some(ExitReason::Timeout), open);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    fn shell(script: &str) -> Invocation {
        let (program, flag) = if cfg!(windows) {
            ("cmd", "/C")
        } else {
            ("sh", "-c")
        };
        Invocation {
            program: program.into(),
            args: vec![flag.into(), script.into()],
            stdin: None,
            env_remove: Vec::new(),
            env: HashMap::new(),
            files: vec![InvocationFile {
                name: "note.txt".into(),
                base64: "aGk=".into(),
            }],
        }
    }

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("sb-cli-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    fn stdout_of(events: &[ProcessEvent]) -> String {
        events
            .iter()
            .filter_map(|e| match e {
                ProcessEvent::Stdout { chunk } => Some(chunk.as_str()),
                _ => None,
            })
            .collect()
    }

    /// `name` is unique per test: tests run at once, and each clears its folder first.
    fn collect(name: &str, invocation: &Invocation) -> (String, Vec<ProcessEvent>) {
        let mut events = Vec::new();
        run(invocation, &scratch(name), Duration::from_secs(20), |e| {
            events.push(e)
        });
        (stdout_of(&events), events)
    }

    #[test]
    fn writes_files_runs_in_the_work_dir_and_reports_exit() {
        let script = if cfg!(windows) {
            "type note.txt & exit /b 3"
        } else {
            "cat note.txt; exit 3"
        };
        let (stdout, events) = collect("files", &shell(script));
        assert_eq!(stdout.trim(), "hi");
        assert_eq!(
            events.last(),
            Some(&ProcessEvent::Exit {
                code: Some(3),
                reason: None
            })
        );
    }

    #[test]
    fn reports_a_missing_program_without_panicking() {
        let mut invocation = shell("");
        invocation.program = "screen-buddy-no-such-cli".into();
        let (_, events) = collect("missing", &invocation);
        assert!(matches!(
            events.as_slice(),
            [ProcessEvent::SpawnFailed { .. }]
        ));
    }

    #[test]
    fn refuses_file_names_that_leave_the_work_dir() {
        let mut invocation = shell("");
        invocation.files[0].name = "../escape.txt".into();
        let (_, events) = collect("escape", &invocation);
        assert!(matches!(
            events.as_slice(),
            [ProcessEvent::SpawnFailed { .. }]
        ));
    }

    #[test]
    fn serializes_the_exit_reason_only_when_this_module_ended_the_process() {
        let plain = serde_json::to_string(&ProcessEvent::Exit {
            code: Some(0),
            reason: None,
        })
        .unwrap();
        assert_eq!(plain, r#"{"type":"exit","code":0}"#);
        let killed = serde_json::to_string(&ProcessEvent::Exit {
            code: None,
            reason: Some(ExitReason::Timeout),
        })
        .unwrap();
        assert_eq!(killed, r#"{"type":"exit","code":null,"reason":"timeout"}"#);
    }

    #[test]
    fn finds_the_path_between_the_markers_whatever_the_startup_files_print() {
        let output = format!("Welcome!\n{PATH_MARK}/opt/homebrew/bin:/usr/bin{PATH_MARK}\nbye");
        assert_eq!(
            parse_marked_path(&output),
            Some("/opt/homebrew/bin:/usr/bin")
        );
        assert_eq!(parse_marked_path(&format!("{PATH_MARK}{PATH_MARK}")), None);
        assert_eq!(parse_marked_path(&format!("{PATH_MARK}/usr/bin")), None);
        assert_eq!(parse_marked_path("no markers"), None);
    }

    #[cfg(unix)]
    #[test]
    fn asks_a_login_shell_for_its_path() {
        let path = login_shell_path(Path::new("/bin/sh"), Duration::from_secs(10)).expect("a PATH");
        assert!(path.split(':').any(|dir| dir.ends_with("bin")), "{path}");
        assert!(login_shell_path(Path::new("/no/such/shell"), Duration::from_secs(1)).is_none());
    }

    // ------------------------------------------------------------ a fake CLI

    /// A stand-in CLI: prints a line, starts a long-running child of its own (writing the child's
    /// process id to `child.pid` in the work dir), then sleeps or exits as `mode` says.
    ///   sleep       - keeps running, so only a cancel or the time limit ends it
    ///   exit N      - exits with code N at once, leaving its child behind
    fn fake_cli(dir: &Path, mode: &str) -> Invocation {
        std::fs::create_dir_all(dir).unwrap();
        let (program, args) = if cfg!(windows) {
            let script = dir.join("fake-cli.ps1");
            std::fs::write(
                &script,
                r#"param([string]$Mode, [int]$Code = 0)
$child = Start-Process -FilePath ping.exe -ArgumentList '-n', '120', '127.0.0.1' -WindowStyle Hidden -PassThru
Set-Content -Path child.pid -Value $child.Id -NoNewline
[Console]::Out.WriteLine('{"type":"started"}')
[Console]::Out.Flush()
if ($Mode -eq 'sleep') { Start-Sleep -Seconds 120 }
exit $Code
"#,
            )
            .unwrap();
            let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
            let powershell =
                Path::new(&root).join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
            let mut args: Vec<String> = [
                "-NoLogo",
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
            ]
            .map(String::from)
            .to_vec();
            args.push(script.to_string_lossy().into_owned());
            args.extend(mode.split(' ').map(String::from));
            (powershell.to_string_lossy().into_owned(), args)
        } else {
            let script = dir.join("fake-cli.sh");
            std::fs::write(
                &script,
                "sleep 120 &\nprintf %s $! > child.pid\necho '{\"type\":\"started\"}'\nif [ \"$1\" = sleep ]; then sleep 120; fi\nexit \"${2:-0}\"\n",
            )
            .unwrap();
            let mut args = vec![script.to_string_lossy().into_owned()];
            args.extend(mode.split(' ').map(String::from));
            ("/bin/sh".to_string(), args)
        };
        Invocation {
            program,
            args,
            stdin: None,
            env_remove: Vec::new(),
            env: HashMap::new(),
            files: Vec::new(),
        }
    }

    fn alive(pid: u32) -> bool {
        if cfg!(windows) {
            let out = Command::new("tasklist")
                .args(["/FI", &format!("PID eq {pid}"), "/NH", "/FO", "CSV"])
                .output()
                .unwrap();
            String::from_utf8_lossy(&out.stdout).contains(&format!("\"{pid}\""))
        } else {
            // A killed process stays in the table as a zombie (`Z`) until its parent reaps it,
            // and PID 1 in a container often never does. Any other state is still running.
            let out = Command::new("ps")
                .args(["-o", "stat=", "-p", &pid.to_string()])
                .output()
                .unwrap();
            let state = String::from_utf8_lossy(&out.stdout);
            !state.trim().is_empty() && !state.trim().starts_with('Z')
        }
    }

    fn child_pid(dir: &Path) -> u32 {
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            if let Some(pid) = std::fs::read_to_string(dir.join("child.pid"))
                .ok()
                .and_then(|s| s.trim().parse().ok())
            {
                return pid;
            }
            assert!(
                Instant::now() < deadline,
                "the fake CLI never wrote child.pid"
            );
            thread::sleep(Duration::from_millis(50));
        }
    }

    /// The child is gone, give or take the moment the OS takes to tear it down.
    fn assert_gone(pid: u32) {
        let deadline = Instant::now() + Duration::from_secs(5);
        while alive(pid) {
            assert!(Instant::now() < deadline, "process {pid} outlived the run");
            thread::sleep(Duration::from_millis(100));
        }
    }

    fn run_fake(
        name: &str,
        mode: &str,
        timeout: Duration,
        cancel: Arc<AtomicBool>,
    ) -> (PathBuf, Vec<ProcessEvent>, Duration) {
        let dir = scratch(name);
        let invocation = fake_cli(&dir, mode);
        let started = Instant::now();
        let mut events = Vec::new();
        run_until(&invocation, &dir, timeout, &cancel, |e| events.push(e));
        (dir, events, started.elapsed())
    }

    #[test]
    fn a_timeout_kills_the_fake_cli_and_its_child() {
        let (dir, events, took) =
            run_fake("timeout", "sleep", Duration::from_secs(4), Arc::default());
        assert!(stdout_of(&events).contains("started"), "{events:?}");
        assert!(
            matches!(
                events.last(),
                Some(ProcessEvent::Exit {
                    reason: Some(ExitReason::Timeout),
                    ..
                })
            ),
            "{events:?}"
        );
        assert!(events.iter().any(
            |e| matches!(e, ProcessEvent::Stderr { chunk } if chunk.contains("killed after"))
        ));
        assert!(took < Duration::from_secs(10), "took {took:?}");
        assert_gone(child_pid(&dir));
    }

    #[test]
    fn a_cancel_kills_the_fake_cli_and_its_child_at_once() {
        let cancel = Arc::new(AtomicBool::new(false));
        let dir = scratch("cancel");
        let invocation = fake_cli(&dir, "sleep");
        let mut events = Vec::new();
        let mut cancelled_at = None;
        run_until(&invocation, &dir, Duration::from_secs(60), &cancel, |e| {
            if matches!(&e, ProcessEvent::Stdout { chunk } if chunk.contains("started")) {
                cancel.store(true, Ordering::SeqCst);
                cancelled_at = Some(Instant::now());
            }
            events.push(e);
        });
        let stopped_in = cancelled_at
            .expect("the fake CLI printed its first line")
            .elapsed();
        assert!(
            matches!(
                events.last(),
                Some(ProcessEvent::Exit {
                    reason: Some(ExitReason::Cancelled),
                    ..
                })
            ),
            "{events:?}"
        );
        assert!(
            stopped_in < Duration::from_secs(3),
            "stopping took {stopped_in:?}"
        );
        assert_gone(child_pid(&dir));
    }

    #[test]
    fn reports_the_fake_clis_exit_code_and_cleans_up_what_it_left_running() {
        let (dir, events, took) =
            run_fake("exit", "exit 7", Duration::from_secs(60), Arc::default());
        assert_eq!(
            events.last(),
            Some(&ProcessEvent::Exit {
                code: Some(7),
                reason: None
            }),
            "{events:?}"
        );
        // The left-behind child holds the output pipes open, so the run waits LINGER and then ends.
        assert!(took < Duration::from_secs(15), "took {took:?}");
        assert_gone(child_pid(&dir));
    }

    #[test]
    fn a_cancel_before_the_start_still_ends_with_one_exit() {
        let (_, events, took) = run_fake(
            "early",
            "sleep",
            Duration::from_secs(60),
            Arc::new(AtomicBool::new(true)),
        );
        assert!(matches!(
            events.last(),
            Some(ProcessEvent::Exit {
                reason: Some(ExitReason::Cancelled),
                ..
            })
        ));
        assert_eq!(
            events
                .iter()
                .filter(|e| matches!(e, ProcessEvent::Exit { .. }))
                .count(),
            1
        );
        assert!(took < Duration::from_secs(10), "took {took:?}");
    }
}
