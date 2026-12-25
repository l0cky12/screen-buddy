//! Starts a local AI CLI for one request. The TypeScript adapters in `@screen-buddy/ai`
//! describe the process (`Invocation`); this module runs it in a fresh working folder and
//! streams its output. It never reads or stores credentials: each CLI signs itself in.

use std::collections::HashMap;
use std::ffi::{OsStr, OsString};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use base64::Engine;
use serde::{Deserialize, Serialize};

use crate::search_path::search_path;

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

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ProcessEvent {
    Stdout { chunk: String },
    Stderr { chunk: String },
    Exit { code: Option<i32> },
    SpawnFailed { detail: String },
}

/// Finds `program` the way a shell would, including `.exe`/`.cmd` shims on Windows. GUI apps
/// launched from Explorer inherit PATH from the registry, which is why the first-run wizard
/// calls this rather than trusting a terminal's PATH.
pub fn resolve(program: &str) -> Option<PathBuf> {
    resolve_in(program, &search_path())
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

/// Runs `invocation` in `work_dir` (created if needed) and reports every event to `emit`.
/// Kills the child after `timeout`. Always ends with `Exit` or `SpawnFailed`.
pub fn run(
    invocation: &Invocation,
    work_dir: &Path,
    timeout: Duration,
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
    process.env("PATH", search_path());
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

    let deadline = Instant::now() + timeout;
    let mut open = true;
    loop {
        match rx.recv_timeout(Duration::from_millis(100)) {
            Ok(event) => emit(event),
            Err(mpsc::RecvTimeoutError::Disconnected) => open = false,
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
        if !open {
            break;
        }
        if Instant::now() > deadline {
            let _ = child.kill();
            emit(ProcessEvent::Stderr {
                chunk: format!("\n[screen-buddy] killed after {timeout:?}\n"),
            });
            break;
        }
    }
    let code = child.wait().ok().and_then(|status| status.code());
    emit(ProcessEvent::Exit { code });
}

#[cfg(test)]
mod tests {
    use super::*;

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

    fn collect(invocation: &Invocation) -> (String, Vec<ProcessEvent>) {
        let dir = std::env::temp_dir().join(format!("sb-cli-test-{}", std::process::id()));
        let mut events = Vec::new();
        run(invocation, &dir, Duration::from_secs(20), |e| {
            events.push(e)
        });
        let stdout = events
            .iter()
            .filter_map(|e| match e {
                ProcessEvent::Stdout { chunk } => Some(chunk.as_str()),
                _ => None,
            })
            .collect();
        (stdout, events)
    }

    #[test]
    fn writes_files_runs_in_the_work_dir_and_reports_exit() {
        let script = if cfg!(windows) {
            "type note.txt & exit /b 3"
        } else {
            "cat note.txt; exit 3"
        };
        let (stdout, events) = collect(&shell(script));
        assert_eq!(stdout.trim(), "hi");
        assert_eq!(events.last(), Some(&ProcessEvent::Exit { code: Some(3) }));
    }

    #[test]
    fn reports_a_missing_program_without_panicking() {
        let mut invocation = shell("");
        invocation.program = "screen-buddy-no-such-cli".into();
        let (_, events) = collect(&invocation);
        assert!(matches!(
            events.as_slice(),
            [ProcessEvent::SpawnFailed { .. }]
        ));
    }

    #[test]
    fn refuses_file_names_that_leave_the_work_dir() {
        let mut invocation = shell("");
        invocation.files[0].name = "../escape.txt".into();
        let (_, events) = collect(&invocation);
        assert!(matches!(
            events.as_slice(),
            [ProcessEvent::SpawnFailed { .. }]
        ));
    }
}
