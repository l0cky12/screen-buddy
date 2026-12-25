//! First-run wizard host: finds the AI CLIs, installs missing ones, opens each CLI's own
//! sign-in in a visible console and runs requests for the wizard.
//!
//! The app never sees a credential. Each CLI keeps its sign-in in an app-owned profile folder
//! (`<local app data>/profiles/<provider>`, see `AiProvider.profile` in `@screen-buddy/ai`), and
//! the webview only ever receives process output.
//!
//! The webview describes *what* to run (`Invocation`, built by the TypeScript adapters). This
//! module decides *whether* it may: only the three known CLIs, only inside app-owned folders.

use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::cli::{self, Invocation, ProcessEvent};
use crate::error::AppError;
use crate::{app_windows, desktop, panel, search_path};

pub const SETUP: &str = "setup";
const PROVIDERS: [&str; 3] = ["claude", "codex", "grok"];
const MARKER: &str = "setup-complete.txt";
const LOG: &str = "setup-log.txt";

/// Set to `1` to open the wizard even after it was completed once.
const FORCE_VAR: &str = "SCREEN_BUDDY_SETUP";
/// Set to `1` to never open the wizard (developers running `npm run desktop`).
const SKIP_VAR: &str = "SCREEN_BUDDY_SKIP_SETUP";
/// Set to `1` to make `install_cli` print what it would run instead of running it.
const DRY_RUN_VAR: &str = "SCREEN_BUDDY_DRY_RUN_INSTALL";

fn flag(name: &str) -> bool {
    std::env::var(name).is_ok_and(|value| value == "1")
}

fn setup_error(message: impl Into<String>) -> AppError {
    AppError::Setup(message.into())
}

fn known_provider(id: &str) -> Result<&'static str, AppError> {
    PROVIDERS
        .iter()
        .find(|known| **known == id)
        .copied()
        .ok_or_else(|| setup_error(format!("unknown AI provider {id:?}")))
}

fn local_dir(app: &AppHandle) -> Result<PathBuf, AppError> {
    // Local, not roaming: the profile folders hold each CLI's sign-in.
    Ok(app.path().app_local_data_dir()?)
}

/// True when `candidate` is `root` or below it and never steps out with `..`.
fn inside(root: &Path, candidate: &Path) -> bool {
    candidate.starts_with(root)
        && !candidate
            .components()
            .any(|part| matches!(part, Component::ParentDir))
}

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

/// `2026-12-24T18:51:03.120Z`, without a date library.
fn iso(ms: u128) -> String {
    let seconds = (ms / 1000) as i64;
    let (days, rest) = (seconds.div_euclid(86_400), seconds.rem_euclid(86_400));
    // Howard Hinnant's civil_from_days.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let day_of_era = z.rem_euclid(146_097);
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let mp = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
        rest / 3600,
        rest % 3600 / 60,
        rest % 60,
        ms % 1000
    )
}

// ---------------------------------------------------------------- first run

/// The wizard opens on the first launch, or whenever `SCREEN_BUDDY_SETUP=1` or `--setup` is set.
pub fn needs_wizard(app: &AppHandle) -> bool {
    if flag(SKIP_VAR) {
        return false;
    }
    if flag(FORCE_VAR) || std::env::args().any(|arg| arg == "--setup") {
        return true;
    }
    local_dir(app)
        .map(|dir| !dir.join(MARKER).exists())
        .unwrap_or(false)
}

/// Opens the wizard in its own window and keeps the Buddy window and the floating pill out of the
/// way until it closes.
pub fn open_wizard(app: &AppHandle) -> Result<(), AppError> {
    panel::set_visible(app, false)?;
    app_windows::hide_main(app)?;
    desktop::broadcast(app);
    WebviewWindowBuilder::new(app, SETUP, WebviewUrl::App("setup.html".into()))
        .title("Set up Screen Buddy")
        .inner_size(780.0, 700.0)
        .min_inner_size(600.0, 560.0)
        .center()
        .build()?;
    let _ = append_log(app, "wizard opened");
    Ok(())
}

/// Brings the pill and the Buddy window back when the wizard window goes away, however it went.
pub fn wizard_closed(app: &AppHandle) {
    if let Err(error) = panel::set_visible(app, true).and(app_windows::open_main(app)) {
        eprintln!("screen-buddy: could not bring the app back after setup: {error}");
    }
    desktop::broadcast(app);
}

fn append_log(app: &AppHandle, step: &str) -> Result<(), AppError> {
    use std::io::Write;
    let dir = local_dir(app)?;
    std::fs::create_dir_all(&dir).map_err(|e| setup_error(e.to_string()))?;
    let step: String = step.chars().filter(|c| !c.is_control()).take(200).collect();
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join(LOG))
        .map_err(|e| setup_error(e.to_string()))?;
    writeln!(file, "{} {step}", iso(now_ms())).map_err(|e| setup_error(e.to_string()))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupMode {
    /// `install_cli` only prints what it would run.
    dry_run_install: bool,
    /// Detection looks in `SCREEN_BUDDY_SEARCH_PATH` instead of the real PATH.
    search_path_overridden: bool,
    data_dir: String,
}

#[tauri::command]
pub fn setup_mode(app: AppHandle) -> Result<SetupMode, AppError> {
    Ok(SetupMode {
        dry_run_install: flag(DRY_RUN_VAR),
        search_path_overridden: search_path::overridden(),
        data_dir: local_dir(&app)?.to_string_lossy().into_owned(),
    })
}

/// One line in `<local app data>/setup-log.txt`, for timing a run from the outside.
#[tauri::command]
pub fn log_step(app: AppHandle, step: String) -> Result<(), AppError> {
    append_log(&app, &step)
}

#[tauri::command]
pub fn finish_setup(app: AppHandle) -> Result<(), AppError> {
    let dir = local_dir(&app)?;
    std::fs::create_dir_all(&dir).map_err(|e| setup_error(e.to_string()))?;
    std::fs::write(dir.join(MARKER), iso(now_ms())).map_err(|e| setup_error(e.to_string()))?;
    let _ = append_log(&app, "setup finished");
    if let Some(window) = app.get_webview_window(SETUP) {
        window.close()?;
    }
    Ok(())
}

// ---------------------------------------------------------------- detect

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum DetectState {
    /// Found on PATH and printed a version.
    Installed,
    /// Not found on PATH.
    Missing,
    /// Found, but running it failed.
    Broken,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Detection {
    pub state: DetectState,
    pub path: Option<String>,
    /// Raw stdout of the version command. The adapter's `version.parse` reads it.
    pub output: String,
    pub detail: Option<String>,
    pub elapsed_ms: u64,
}

/// Finds `program` and runs `args` (the adapter's version arguments).
pub fn detect(program: &str, args: &[String]) -> Detection {
    let started = Instant::now();
    let elapsed = || started.elapsed().as_millis() as u64;
    let Some(path) = cli::resolve(program) else {
        return Detection {
            state: DetectState::Missing,
            path: None,
            output: String::new(),
            detail: Some(format!("{program} is not on PATH")),
            elapsed_ms: elapsed(),
        };
    };
    let invocation = Invocation {
        program: program.into(),
        args: args.to_vec(),
        stdin: None,
        env_remove: Vec::new(),
        env: HashMap::new(),
        files: Vec::new(),
    };
    let scratch = std::env::temp_dir().join("screen-buddy-detect");
    let (mut stdout, mut stderr, mut code, mut failed) = (String::new(), String::new(), None, None);
    cli::run(
        &invocation,
        &scratch,
        Duration::from_secs(30),
        |event| match event {
            ProcessEvent::Stdout { chunk } => stdout.push_str(&chunk),
            ProcessEvent::Stderr { chunk } => stderr.push_str(&chunk),
            ProcessEvent::Exit { code: exit } => code = exit,
            ProcessEvent::SpawnFailed { detail } => failed = Some(detail),
        },
    );
    let ok = failed.is_none() && code == Some(0) && !stdout.trim().is_empty();
    Detection {
        state: if ok {
            DetectState::Installed
        } else {
            DetectState::Broken
        },
        path: Some(path.to_string_lossy().into_owned()),
        output: stdout,
        detail: (!ok)
            .then(|| failed.unwrap_or_else(|| format!("exit code {code:?}: {}", stderr.trim()))),
        elapsed_ms: elapsed(),
    }
}

#[derive(Debug, serde::Deserialize)]
pub struct VersionCheck {
    pub provider: String,
    pub args: Vec<String>,
}

#[derive(Serialize)]
pub struct ProviderDetection {
    pub provider: String,
    #[serde(flatten)]
    pub detection: Detection,
}

/// Checks every provider at once; each check is a separate process.
#[tauri::command]
pub async fn detect_clis(checks: Vec<VersionCheck>) -> Result<Vec<ProviderDetection>, AppError> {
    let checks = checks
        .into_iter()
        .map(|check| known_provider(&check.provider).map(|provider| (provider, check.args)))
        .collect::<Result<Vec<_>, _>>()?;
    tauri::async_runtime::spawn_blocking(move || {
        std::thread::scope(|scope| {
            let handles: Vec<_> = checks
                .iter()
                .map(|(provider, args)| scope.spawn(move || (*provider, detect(provider, args))))
                .collect();
            handles
                .into_iter()
                .filter_map(|handle| handle.join().ok())
                .map(|(provider, detection)| ProviderDetection {
                    provider: provider.into(),
                    detection,
                })
                .collect()
        })
    })
    .await
    .map_err(|e| setup_error(e.to_string()))
}

// ---------------------------------------------------------------- folders and requests

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Dirs {
    profile_dir: String,
    work_dir: String,
}

static WORK_COUNTER: AtomicU64 = AtomicU64::new(0);

/// The provider's profile folder (created) and a fresh working folder (not yet created).
#[tauri::command]
pub fn prepare_dirs(app: AppHandle, provider: String) -> Result<Dirs, AppError> {
    let provider = known_provider(&provider)?;
    let root = local_dir(&app)?;
    let profile = root.join("profiles").join(provider);
    std::fs::create_dir_all(&profile)
        .map_err(|e| setup_error(format!("could not create the profile folder: {e}")))?;
    let work = root.join("work").join(format!(
        "{}-{}",
        now_ms(),
        WORK_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    Ok(Dirs {
        profile_dir: profile.to_string_lossy().into_owned(),
        work_dir: work.to_string_lossy().into_owned(),
    })
}

fn check_invocation(
    app: &AppHandle,
    invocation: &Invocation,
    work_dir: &str,
) -> Result<PathBuf, AppError> {
    known_provider(&invocation.program)?;
    let work = PathBuf::from(work_dir);
    if !inside(&local_dir(app)?.join("work"), &work) {
        return Err(setup_error(
            "the working folder must be inside the app's work folder",
        ));
    }
    Ok(work)
}

/// Runs a request built by an adapter's `invocation(...)` and streams its output to `on_event`.
/// The working folder is deleted afterwards: it holds the student's attachments.
#[tauri::command]
pub async fn run_cli(
    app: AppHandle,
    invocation: Invocation,
    work_dir: String,
    timeout_secs: u64,
    on_event: Channel<ProcessEvent>,
) -> Result<(), AppError> {
    let work = check_invocation(&app, &invocation, &work_dir)?;
    tauri::async_runtime::spawn_blocking(move || {
        let timeout = Duration::from_secs(timeout_secs.clamp(1, 900));
        cli::run(&invocation, &work, timeout, |event| {
            let _ = on_event.send(event);
        });
        let _ = std::fs::remove_dir_all(&work);
    })
    .await
    .map_err(|e| setup_error(e.to_string()))
}

// ---------------------------------------------------------------- sign in

const SIGN_IN_FAILURE_NOTE: &str =
    "echo. & echo Something went wrong. Press any key to close this window. & pause >nul & exit 1";

/// The raw command line for `cmd.exe`: a visible console window that runs the sign-in, waits
/// for it, and stays open (with a note) only when the CLI reports a failure.
fn console_command_line(executable: &Path, args: &[String]) -> Result<String, AppError> {
    let executable = executable.to_string_lossy();
    if executable.contains(['"', '%', '^', '\r', '\n']) {
        return Err(setup_error(
            "the CLI path has characters that cannot be put in a command line",
        ));
    }
    let safe = |arg: &String| {
        !arg.is_empty()
            && arg
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "-_.=".contains(c))
    };
    if !args.iter().all(safe) {
        return Err(setup_error(
            "unexpected characters in the sign-in arguments",
        ));
    }
    let inner = format!(
        "\"{executable}\" {} & if errorlevel 1 ({SIGN_IN_FAILURE_NOTE})",
        args.join(" ")
    );
    Ok(format!(
        "/S /C \"start \"Screen Buddy sign-in\" /wait cmd /S /C \"{inner}\"\""
    ))
}

#[derive(Serialize)]
pub struct ConsoleExit {
    pub code: Option<i32>,
}

/// Opens a visible console window running the CLI's own sign-in and returns when it closes.
/// The sign-in is the vendor's: a browser opens, the student approves, the CLI writes the
/// sign-in into the profile folder named in `invocation.env`. This app reads none of it.
#[tauri::command]
pub async fn start_sign_in(
    app: AppHandle,
    invocation: Invocation,
) -> Result<ConsoleExit, AppError> {
    known_provider(&invocation.program)?;
    let executable = cli::resolve(&invocation.program)
        .ok_or_else(|| setup_error(format!("{} is not installed", invocation.program)))?;
    let line = console_command_line(&executable, &invocation.args)?;
    let home = local_dir(&app)?;
    let _ = append_log(
        &app,
        &format!("sign-in console opened for {}", invocation.program),
    );
    let result =
        tauri::async_runtime::spawn_blocking(move || open_console(&line, &invocation, &home))
            .await
            .map_err(|e| setup_error(e.to_string()))??;
    let _ = append_log(
        &app,
        &format!("sign-in console closed with {:?}", result.code),
    );
    Ok(result)
}

#[cfg(windows)]
fn open_console(line: &str, invocation: &Invocation, home: &Path) -> Result<ConsoleExit, AppError> {
    use std::os::windows::process::CommandExt;

    let comspec =
        std::env::var_os("ComSpec").unwrap_or_else(|| r"C:\Windows\System32\cmd.exe".into());
    let _ = std::fs::create_dir_all(home);
    let mut command = std::process::Command::new(comspec);
    command.raw_arg(line);
    // This cmd.exe stays hidden; the `start` inside it opens the visible console.
    command.creation_flags(0x0800_0000);
    command.env("PATH", search_path::search_path());
    for name in &invocation.env_remove {
        command.env_remove(name);
    }
    let status = command
        .envs(&invocation.env)
        .current_dir(home)
        .status()
        .map_err(|e| setup_error(format!("could not open the sign-in window: {e}")))?;
    Ok(ConsoleExit {
        code: status.code(),
    })
}

#[cfg(not(windows))]
fn open_console(_: &str, _: &Invocation, _: &Path) -> Result<ConsoleExit, AppError> {
    Err(setup_error(
        "the sign-in window is only wired up on Windows",
    ))
}

// ---------------------------------------------------------------- install

/// One vendor's official, no-admin Windows installer.
pub struct Installer {
    /// PowerShell run with `-Command`.
    pub script: &'static str,
    pub env: &'static [(&'static str, &'static str)],
}

/// Official commands, checked 2026-12-24. Each installs under the student's own profile, needs
/// no administrator rights and no Node.js, and adds its folder to the *user* PATH.
///
/// - Claude Code, native installer: <https://code.claude.com/docs/en/setup> ("Windows
///   PowerShell": `irm https://claude.ai/install.ps1 | iex`). Downloads `claude.exe`, verifies
///   its checksum, runs `claude install`, which puts the launcher in `%USERPROFILE%\.local\bin`.
/// - OpenAI Codex, standalone installer: <https://github.com/openai/codex> README, "Windows":
///   `powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"`;
///   also <https://learn.chatgpt.com/docs/codex/cli>. Installs to
///   `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin`. `CODEX_NON_INTERACTIVE=1` stops it asking
///   questions, which nobody can answer in a hidden window.
/// - xAI Grok Build: <https://github.com/xai-org/grok-build> README, "Windows PowerShell":
///   `irm https://x.ai/cli/install.ps1 | iex`. Installs to `%USERPROFILE%\.grok\bin`.
pub fn installer(provider: &str) -> Result<Installer, AppError> {
    Ok(match known_provider(provider)? {
        "claude" => Installer {
            script: "irm https://claude.ai/install.ps1 | iex",
            env: &[],
        },
        "codex" => Installer {
            script: "irm https://chatgpt.com/codex/install.ps1 | iex",
            env: &[("CODEX_NON_INTERACTIVE", "1")],
        },
        _ => Installer {
            script: "irm https://x.ai/cli/install.ps1 | iex",
            env: &[],
        },
    })
}

fn powershell() -> String {
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    let path = Path::new(&root).join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    if path.is_file() {
        path.to_string_lossy().into_owned()
    } else {
        "powershell".into()
    }
}

/// Runs the vendor's installer for `provider` and streams its output.
#[tauri::command]
pub async fn install_cli(
    app: AppHandle,
    provider: String,
    on_event: Channel<ProcessEvent>,
) -> Result<(), AppError> {
    let installer = installer(&provider)?;
    let _ = append_log(&app, &format!("install started for {provider}"));
    let dry_run = flag(DRY_RUN_VAR);
    tauri::async_runtime::spawn_blocking(move || {
        if dry_run {
            let _ = on_event.send(ProcessEvent::Stdout {
                chunk: format!("[dry run] would run: {}\n", installer.script),
            });
            std::thread::sleep(Duration::from_millis(1500));
            let _ = on_event.send(ProcessEvent::Exit { code: Some(0) });
            return;
        }
        let invocation = Invocation {
            program: powershell(),
            args: [
                "-NoLogo",
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                // The installers print their own progress; hiding PowerShell's keeps it quick.
                &format!(
                    "$ProgressPreference='SilentlyContinue'; {}",
                    installer.script
                ),
            ]
            .map(String::from)
            .to_vec(),
            stdin: None,
            env_remove: Vec::new(),
            env: installer
                .env
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect(),
            files: Vec::new(),
        };
        let scratch = std::env::temp_dir().join("screen-buddy-install");
        cli::run(&invocation, &scratch, Duration::from_secs(900), |event| {
            let _ = on_event.send(event);
        });
    })
    .await
    .map_err(|e| setup_error(e.to_string()))?;
    let _ = append_log(&app, &format!("install ended for {provider}"));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_three_known_clis_are_allowed() {
        for id in PROVIDERS {
            assert!(known_provider(id).is_ok());
        }
        assert!(known_provider("cmd").is_err());
        assert!(known_provider("../claude").is_err());
        assert!(known_provider("").is_err());
    }

    #[test]
    fn work_folders_must_stay_inside_the_app_work_folder() {
        let root = Path::new("/data/work");
        assert!(inside(root, Path::new("/data/work/123-0")));
        assert!(!inside(root, Path::new("/data/work/../profiles/claude")));
        assert!(!inside(root, Path::new("/data/work-evil/1")));
        assert!(!inside(root, Path::new("/elsewhere")));
    }

    #[test]
    fn formats_timestamps_as_utc_iso() {
        assert_eq!(iso(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso(1_000_000_000_123), "2001-09-09T01:46:40.123Z");
        assert_eq!(iso(1_782_345_678_000), "2026-06-25T00:01:18.000Z");
        assert_eq!(iso(951_782_400_000), "2000-02-29T00:00:00.000Z");
    }

    #[test]
    fn every_installer_is_a_plain_https_download_that_needs_no_admin() {
        for id in PROVIDERS {
            let installer = installer(id).unwrap();
            assert!(installer.script.starts_with("irm https://"), "{id}");
            assert!(installer.script.ends_with("| iex"), "{id}");
            assert!(
                !installer.script.to_ascii_lowercase().contains("runas"),
                "{id}"
            );
        }
    }

    #[test]
    fn a_missing_cli_is_reported_not_raised() {
        let detection = detect("screen-buddy-no-such-cli", &["--version".into()]);
        assert_eq!(detection.state, DetectState::Missing);
        assert!(detection.path.is_none());
    }

    #[test]
    fn an_installed_cli_reports_its_version_output() {
        let (program, args) = if cfg!(windows) {
            ("cmd", ["/C", "echo 1.2.3"])
        } else {
            ("sh", ["-c", "echo 1.2.3"])
        };
        let detection = detect(program, &args.map(String::from));
        assert_eq!(detection.state, DetectState::Installed);
        assert_eq!(detection.output.trim(), "1.2.3");
    }

    #[test]
    fn a_cli_that_fails_is_broken() {
        let (program, args) = if cfg!(windows) {
            ("cmd", ["/C", "exit 5"])
        } else {
            ("sh", ["-c", "exit 5"])
        };
        let detection = detect(program, &args.map(String::from));
        assert_eq!(detection.state, DetectState::Broken);
        assert!(detection.detail.unwrap().contains("Some(5)"));
    }

    #[test]
    fn builds_a_console_command_line_for_cmd() {
        let line = console_command_line(
            Path::new(r"C:\Users\sam smith\.local\bin\claude.exe"),
            &["auth".into(), "login".into()],
        )
        .unwrap();
        assert!(line.starts_with("/S /C \"start \"Screen Buddy sign-in\" /wait cmd /S /C \"\"C:\\Users\\sam smith\\.local\\bin\\claude.exe\" auth login & if errorlevel 1 ("));
        assert!(line.ends_with("exit 1)\"\""));
    }

    #[test]
    fn refuses_sign_in_arguments_that_could_run_something_else() {
        let exe = Path::new(r"C:\bin\codex.exe");
        assert!(console_command_line(exe, &["login & calc".into()]).is_err());
        assert!(console_command_line(exe, &["%PATH%".into()]).is_err());
        assert!(console_command_line(Path::new(r#"C:\a"b\codex.exe"#), &["login".into()]).is_err());
    }
}
