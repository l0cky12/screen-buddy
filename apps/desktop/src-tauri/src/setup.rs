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
use std::ffi::OsStr;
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
    /// `windows`, `macos` or `linux`: which install commands and sign-in window to describe.
    os: &'static str,
}

#[tauri::command]
pub fn setup_mode(app: AppHandle) -> Result<SetupMode, AppError> {
    Ok(SetupMode {
        dry_run_install: flag(DRY_RUN_VAR),
        search_path_overridden: search_path::overridden(),
        data_dir: local_dir(&app)?.to_string_lossy().into_owned(),
        os: std::env::consts::OS,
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

#[derive(Debug, Serialize)]
pub struct Found {
    pub provider: &'static str,
    pub path: Option<String>,
}

/// Where each CLI is, by file checks against one PATH lookup and without running anything. This
/// is what the wizard's cards wait for. Running `--version` took 3 to 17 s inside the app on the
/// first run (Phase 0, finding 2), so `detect_clis` runs afterwards and only adds detail.
pub fn find_in(path: &OsStr) -> Vec<Found> {
    PROVIDERS
        .iter()
        .map(|&provider| Found {
            provider,
            path: cli::resolve_in(provider, path).map(|found| found.to_string_lossy().into_owned()),
        })
        .collect()
}

#[tauri::command]
pub async fn find_clis() -> Result<Vec<Found>, AppError> {
    tauri::async_runtime::spawn_blocking(|| find_in(&search_path::search_path()))
        .await
        .map_err(|e| setup_error(e.to_string()))
}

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
#[cfg_attr(not(windows), allow(dead_code))]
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

/// A bash script for Terminal.app that runs the sign-in with the profile environment, records
/// its exit code in `done` (also when the student closes the window), and keeps the window open
/// with a note only when the CLI reports a failure.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn terminal_script(
    executable: &Path,
    invocation: &Invocation,
    path: &OsStr,
    home: &Path,
    done: &Path,
) -> Result<String, AppError> {
    let quote = |text: &str| format!("'{}'", text.replace('\'', r"'\''"));
    let env_name = |name: &str| {
        let mut chars = name.chars();
        chars
            .next()
            .is_some_and(|c| c.is_ascii_alphabetic() || c == '_')
            && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
    };
    let names = invocation.env_remove.iter().chain(invocation.env.keys());
    if let Some(bad) = names.into_iter().find(|name| !env_name(name)) {
        return Err(setup_error(format!(
            "unexpected environment variable name {bad:?}"
        )));
    }
    let mut env: Vec<_> = invocation.env.iter().collect();
    env.sort();
    let mut script = vec!["#!/bin/bash".to_string()];
    script.push(format!(
        "trap {} EXIT",
        quote(&format!("echo $? > {}", quote(&done.to_string_lossy())))
    ));
    script.push("trap 'exit 129' HUP".into());
    script.push(format!("cd {}", quote(&home.to_string_lossy())));
    if !invocation.env_remove.is_empty() {
        script.push(format!("unset {}", invocation.env_remove.join(" ")));
    }
    script.push(format!("export PATH={}", quote(&path.to_string_lossy())));
    for (name, value) in env {
        script.push(format!("export {name}={}", quote(value)));
    }
    let args: Vec<String> = invocation.args.iter().map(|arg| quote(arg)).collect();
    script.push(
        format!(
            "{} {}",
            quote(&executable.to_string_lossy()),
            args.join(" ")
        )
        .trim_end()
        .to_string(),
    );
    script.push("status=$?".into());
    script.push(
        "if [ \"$status\" -ne 0 ]; then echo; echo 'Something went wrong. Press Return to close this window.'; read -r _; fi"
            .into(),
    );
    script.push("exit \"$status\"".into());
    Ok(script.join("\n") + "\n")
}

#[derive(Serialize)]
pub struct ConsoleExit {
    pub code: Option<i32>,
}

/// Opens a visible console window running the CLI's own sign-in and returns when it closes.
/// The sign-in is the vendor's: a browser opens, the student approves, the CLI writes the
/// sign-in into the profile folder named in `invocation.env`. This app reads none of it.
///
/// The exit code is a hint only: closing the window also counts as an exit, so the wizard asks
/// the CLI whether it is signed in afterwards.
#[tauri::command]
pub async fn start_sign_in(
    app: AppHandle,
    invocation: Invocation,
) -> Result<ConsoleExit, AppError> {
    known_provider(&invocation.program)?;
    let executable = cli::resolve(&invocation.program)
        .ok_or_else(|| setup_error(format!("{} is not installed", invocation.program)))?;
    let home = local_dir(&app)?;
    let _ = append_log(
        &app,
        &format!("sign-in console opened for {}", invocation.program),
    );
    let result =
        tauri::async_runtime::spawn_blocking(move || open_console(&executable, &invocation, &home))
            .await
            .map_err(|e| setup_error(e.to_string()))??;
    let _ = append_log(
        &app,
        &format!("sign-in console closed with {:?}", result.code),
    );
    Ok(result)
}

#[cfg(target_os = "macos")]
fn open_console(
    executable: &Path,
    invocation: &Invocation,
    home: &Path,
) -> Result<ConsoleExit, AppError> {
    use std::os::unix::fs::PermissionsExt;

    let folder = home.join("sign-in");
    std::fs::create_dir_all(&folder).map_err(|e| setup_error(e.to_string()))?;
    let script = folder.join(format!("{}.command", invocation.program));
    let done = folder.join(format!("{}.exit", invocation.program));
    let _ = std::fs::remove_file(&done);
    let text = terminal_script(
        executable,
        invocation,
        &search_path::search_path(),
        home,
        &done,
    )?;
    std::fs::write(&script, text).map_err(|e| setup_error(e.to_string()))?;
    std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o700))
        .map_err(|e| setup_error(e.to_string()))?;
    let opened = std::process::Command::new("/usr/bin/open")
        .args(["-a", "Terminal"])
        .arg(&script)
        .status()
        .map_err(|e| setup_error(format!("could not open Terminal: {e}")))?;
    if !opened.success() {
        return Err(setup_error(format!("could not open Terminal ({opened})")));
    }
    // Terminal keeps running after the script ends, so wait for the script's own exit note.
    let deadline = Instant::now() + Duration::from_secs(15 * 60);
    while Instant::now() < deadline {
        if let Ok(text) = std::fs::read_to_string(&done) {
            if !text.trim().is_empty() {
                return Ok(ConsoleExit {
                    code: text.trim().parse().ok(),
                });
            }
        }
        std::thread::sleep(Duration::from_millis(500));
    }
    Ok(ConsoleExit { code: None })
}

#[cfg(windows)]
fn open_console(
    executable: &Path,
    invocation: &Invocation,
    home: &Path,
) -> Result<ConsoleExit, AppError> {
    use std::os::windows::process::CommandExt;

    let line = console_command_line(executable, &invocation.args)?;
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

#[cfg(not(any(windows, target_os = "macos")))]
fn open_console(_: &Path, _: &Invocation, _: &Path) -> Result<ConsoleExit, AppError> {
    Err(setup_error(
        "the sign-in window is only wired up on Windows and macOS",
    ))
}

// ---------------------------------------------------------------- install

/// Which family of vendor installers applies. macOS and Linux share the `curl | sh` scripts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Os {
    Windows,
    Unix,
}

impl Os {
    pub const CURRENT: Os = if cfg!(windows) { Os::Windows } else { Os::Unix };
}

/// Where the student pastes a command by hand.
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
pub enum Shell {
    PowerShell,
    #[serde(rename = "Command Prompt")]
    CommandPrompt,
    Terminal,
}

#[derive(Debug, Clone, Serialize)]
pub struct Alternative {
    pub shell: Shell,
    pub command: &'static str,
}

/// One vendor's official, no-admin installer, and what the wizard offers when the app cannot
/// run it (a school laptop that blocks PowerShell downloads, a proxy, antivirus).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Installer {
    /// What the app runs: with PowerShell `-Command` on Windows, `/bin/bash -c` elsewhere. The
    /// manual fallback shows this same line first.
    pub command: &'static str,
    pub shell: Shell,
    #[serde(skip)]
    pub env: &'static [(&'static str, &'static str)],
    /// Other official routes, tried by hand.
    pub alternatives: Vec<Alternative>,
    /// The vendor's own install page.
    pub page: &'static str,
}

const NON_INTERACTIVE: &[(&str, &str)] = &[("CODEX_NON_INTERACTIVE", "1")];

/// Official commands, checked 2026-12-24. Each installs under the student's own home folder and
/// needs no administrator rights and no Node.js.
///
/// - Claude Code: <https://code.claude.com/docs/en/setup>. Windows PowerShell
///   `irm https://claude.ai/install.ps1 | iex` (launcher in `%USERPROFILE%\.local\bin`); Windows
///   CMD `curl ... install.cmd`, which needs no PowerShell at all; WinGet
///   `winget install Anthropic.ClaudeCode`; macOS `curl -fsSL https://claude.ai/install.sh | bash`
///   (`~/.local/bin`).
/// - OpenAI Codex: <https://github.com/openai/codex> README. Windows
///   `irm https://chatgpt.com/codex/install.ps1 | iex` (`%LOCALAPPDATA%\Programs\OpenAI\Codex\bin`);
///   macOS `curl -fsSL https://chatgpt.com/codex/install.sh | sh` (`~/.local/bin`). Setting
///   `CODEX_INSTALLER_USE_RELEASES_OPENAI_COM=false` downloads from GitHub instead, for networks that
///   block releases.openai.com. `CODEX_NON_INTERACTIVE=1` stops it asking questions, which nobody can
///   answer in a hidden window.
/// - xAI Grok Build: <https://github.com/xai-org/grok-build> README. Windows
///   `irm https://x.ai/cli/install.ps1 | iex` (`%USERPROFILE%\.grok\bin`); macOS
///   `curl -fsSL https://x.ai/cli/install.sh | bash` (`~/.grok/bin`).
pub fn installer(provider: &str, os: Os) -> Result<Installer, AppError> {
    use Shell::*;
    let alt = |shell, command| Alternative { shell, command };
    Ok(match (known_provider(provider)?, os) {
        ("claude", Os::Windows) => Installer {
            command: "irm https://claude.ai/install.ps1 | iex",
            shell: PowerShell,
            env: &[],
            alternatives: vec![
                alt(
                    CommandPrompt,
                    "curl -fsSL https://claude.ai/install.cmd -o install.cmd && install.cmd && del install.cmd",
                ),
                alt(PowerShell, "winget install Anthropic.ClaudeCode"),
            ],
            page: "https://code.claude.com/docs/en/setup",
        },
        ("claude", Os::Unix) => Installer {
            command: "curl -fsSL https://claude.ai/install.sh | bash",
            shell: Terminal,
            env: &[],
            alternatives: vec![],
            page: "https://code.claude.com/docs/en/setup",
        },
        ("codex", Os::Windows) => Installer {
            command: "irm https://chatgpt.com/codex/install.ps1 | iex",
            shell: PowerShell,
            env: NON_INTERACTIVE,
            alternatives: vec![alt(
                PowerShell,
                "$env:CODEX_INSTALLER_USE_RELEASES_OPENAI_COM='false'; irm https://chatgpt.com/codex/install.ps1 | iex",
            )],
            page: "https://github.com/openai/codex",
        },
        ("codex", Os::Unix) => Installer {
            command: "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
            shell: Terminal,
            env: NON_INTERACTIVE,
            alternatives: vec![alt(
                Terminal,
                "curl -fsSL https://chatgpt.com/codex/install.sh | CODEX_INSTALLER_USE_RELEASES_OPENAI_COM=false sh",
            )],
            page: "https://github.com/openai/codex",
        },
        (_, Os::Windows) => Installer {
            command: "irm https://x.ai/cli/install.ps1 | iex",
            shell: PowerShell,
            env: &[],
            alternatives: vec![],
            page: "https://github.com/xai-org/grok-build",
        },
        (_, Os::Unix) => Installer {
            command: "curl -fsSL https://x.ai/cli/install.sh | bash",
            shell: Terminal,
            env: &[],
            alternatives: vec![],
            page: "https://github.com/xai-org/grok-build",
        },
    })
}

fn system32(program: &str) -> String {
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    let path = Path::new(&root).join("System32").join(program);
    if path.is_file() {
        path.to_string_lossy().into_owned()
    } else {
        program.rsplit(['\\', '/']).next().unwrap_or(program).into()
    }
}

/// The process that runs `installer.command` without a window.
fn install_invocation(installer: &Installer, os: Os) -> Invocation {
    let (program, args) = match os {
        Os::Windows => (
            system32(r"WindowsPowerShell\v1.0\powershell.exe"),
            vec![
                "-NoLogo".into(),
                "-NoProfile".into(),
                "-NonInteractive".into(),
                "-ExecutionPolicy".into(),
                "Bypass".into(),
                "-Command".into(),
                // The installers print their own progress; hiding PowerShell's keeps it quick.
                format!(
                    "$ProgressPreference='SilentlyContinue'; {}",
                    installer.command
                ),
            ],
        ),
        // `pipefail`: a failed download must fail the install, not feed an empty script to sh.
        Os::Unix => (
            "/bin/bash".into(),
            vec![
                "-c".into(),
                format!("set -o pipefail; {}", installer.command),
            ],
        ),
    };
    Invocation {
        program,
        args,
        stdin: None,
        env_remove: Vec::new(),
        env: installer
            .env
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect(),
        files: Vec::new(),
    }
}

/// Runs the vendor's installer for `provider` and streams its output.
#[tauri::command]
pub async fn install_cli(
    app: AppHandle,
    provider: String,
    on_event: Channel<ProcessEvent>,
) -> Result<(), AppError> {
    let installer = installer(&provider, Os::CURRENT)?;
    let _ = append_log(&app, &format!("install started for {provider}"));
    let dry_run = flag(DRY_RUN_VAR);
    tauri::async_runtime::spawn_blocking(move || {
        if dry_run {
            let _ = on_event.send(ProcessEvent::Stdout {
                chunk: format!("[dry run] would run: {}\n", installer.command),
            });
            std::thread::sleep(Duration::from_millis(1500));
            let _ = on_event.send(ProcessEvent::Exit { code: Some(0) });
            return;
        }
        let invocation = install_invocation(&installer, Os::CURRENT);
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

/// What the manual fallback shows: the same command the app runs, the vendor's other routes and
/// its install page.
#[tauri::command]
pub fn install_options(provider: String) -> Result<Installer, AppError> {
    installer(&provider, Os::CURRENT)
}

/// The vendor terms the sign-in screen summarizes (wording and dates: docs/phase0/terms.md).
pub fn terms_page(provider: &str) -> Result<&'static str, AppError> {
    Ok(match known_provider(provider)? {
        "claude" => "https://www.anthropic.com/legal/consumer-terms",
        "codex" => "https://openai.com/policies/terms-of-use/",
        _ => "https://spacexsi.com/legal/x-subscription-terms-of-service",
    })
}

#[derive(Debug, Clone, Copy, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Page {
    Terms,
    Install,
}

/// Opens a vendor page in the student's browser. The webview names a provider and a kind of
/// page, never a URL, so it cannot open anything else.
#[tauri::command]
pub fn open_link(provider: String, page: Page) -> Result<(), AppError> {
    let url = match page {
        Page::Terms => terms_page(&provider)?,
        Page::Install => installer(&provider, Os::CURRENT)?.page,
    };
    let opener = if cfg!(windows) {
        "explorer"
    } else if cfg!(target_os = "macos") {
        "/usr/bin/open"
    } else {
        "xdg-open"
    };
    // explorer.exe exits 1 even when it opened the page, so only a failure to start counts.
    std::process::Command::new(opener)
        .arg(url)
        .spawn()
        .map(drop)
        .map_err(|e| setup_error(format!("could not open the browser: {e}")))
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
            let windows = installer(id, Os::Windows).unwrap();
            assert!(windows.command.starts_with("irm https://"), "{id}");
            assert!(windows.command.ends_with("| iex"), "{id}");
            assert_eq!(windows.shell, Shell::PowerShell);
            let unix = installer(id, Os::Unix).unwrap();
            assert!(unix.command.starts_with("curl -fsSL https://"), "{id}");
            assert!(
                unix.command.ends_with("| bash") || unix.command.ends_with("| sh"),
                "{id}"
            );
            assert_eq!(unix.shell, Shell::Terminal);
            let every = [&windows, &unix].into_iter().flat_map(|i| {
                std::iter::once(i.command).chain(i.alternatives.iter().map(|a| a.command))
            });
            for command in every {
                let lower = command.to_ascii_lowercase();
                assert!(
                    !lower.contains("runas") && !lower.contains("sudo"),
                    "{command}"
                );
                assert!(!lower.contains("http://"), "{command}");
            }
            assert!(
                windows.page.starts_with("https://")
                    && terms_page(id).unwrap().starts_with("https://")
            );
        }
    }

    #[test]
    fn claude_has_a_route_that_needs_no_powershell() {
        // School laptops often block PowerShell downloads but allow curl from Command Prompt.
        let claude = installer("claude", Os::Windows).unwrap();
        assert!(claude
            .alternatives
            .iter()
            .any(|a| a.shell == Shell::CommandPrompt));
    }

    #[test]
    fn install_commands_run_hidden_and_fail_on_a_failed_download() {
        let windows = install_invocation(&installer("codex", Os::Windows).unwrap(), Os::Windows);
        assert!(windows
            .program
            .to_ascii_lowercase()
            .ends_with("powershell.exe"));
        assert!(windows.args.contains(&"-NonInteractive".to_string()));
        assert_eq!(
            windows.env.get("CODEX_NON_INTERACTIVE").map(String::as_str),
            Some("1")
        );
        let unix = install_invocation(&installer("grok", Os::Unix).unwrap(), Os::Unix);
        assert_eq!(unix.program, "/bin/bash");
        assert!(unix.args[1].starts_with("set -o pipefail; curl -fsSL https://x.ai/"));
    }

    #[test]
    fn the_installer_json_has_what_the_manual_screen_shows() {
        let json = serde_json::to_value(installer("claude", Os::Windows).unwrap()).unwrap();
        assert_eq!(json["shell"], "PowerShell");
        assert_eq!(json["alternatives"][0]["shell"], "Command Prompt");
        assert!(json["page"].as_str().unwrap().starts_with("https://"));
        assert!(json.get("env").is_none());
    }

    #[test]
    fn finds_clis_by_file_checks_alone() {
        let dir = std::env::temp_dir().join(format!("sb-find-{}", now_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = if cfg!(windows) { "codex.cmd" } else { "codex" };
        std::fs::write(dir.join(name), "").unwrap();
        let found = find_in(dir.as_os_str());
        let _ = std::fs::remove_dir_all(&dir);
        let paths: Vec<_> = found
            .iter()
            .map(|f| (f.provider, f.path.is_some()))
            .collect();
        assert_eq!(paths, [("claude", false), ("codex", true), ("grok", false)]);
    }

    #[test]
    fn the_terminal_script_quotes_everything_and_records_the_exit() {
        let invocation = Invocation {
            program: "claude".into(),
            args: vec!["auth".into(), "login".into()],
            stdin: None,
            env_remove: vec!["ANTHROPIC_API_KEY".into()],
            env: HashMap::from([(
                "CLAUDE_CONFIG_DIR".into(),
                "/Users/sam o'neil/p/claude".into(),
            )]),
            files: Vec::new(),
        };
        let script = terminal_script(
            Path::new("/Users/sam o'neil/.local/bin/claude"),
            &invocation,
            OsStr::new("/usr/bin:/bin"),
            Path::new("/Users/sam o'neil/data"),
            Path::new("/Users/sam o'neil/data/sign-in/claude.exit"),
        )
        .unwrap();
        assert!(script.contains("unset ANTHROPIC_API_KEY\n"));
        assert!(script.contains("export CLAUDE_CONFIG_DIR='/Users/sam o'\\''neil/p/claude'\n"));
        assert!(script.contains("'/Users/sam o'\\''neil/.local/bin/claude' 'auth' 'login'\n"));
        assert!(script.contains("trap 'exit 129' HUP"));
        assert!(script
            .lines()
            .nth(1)
            .unwrap()
            .starts_with("trap 'echo $? > "));

        let mut bad = invocation.clone();
        bad.env.insert("X; rm -rf ~".into(), "1".into());
        assert!(terminal_script(
            Path::new("/c"),
            &bad,
            OsStr::new(""),
            Path::new("/"),
            Path::new("/d")
        )
        .is_err());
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
