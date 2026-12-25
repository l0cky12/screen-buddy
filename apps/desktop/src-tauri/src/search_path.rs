//! Where the app looks for programs.
//!
//! A vendor installer adds its folder to the *user* PATH in the registry. A process that was
//! already running (this app, during the first-run wizard) keeps the PATH it started with, so
//! it would not find a CLI that was installed a minute ago. `search_path` therefore reads the
//! registry PATH again on every call and appends entries the process does not already have.
//!
//! `SCREEN_BUDDY_SEARCH_PATH` replaces the whole thing. The wizard's "missing CLI" screens are
//! tested by pointing it at a folder without the CLIs, so nothing real has to be uninstalled.

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};

pub const OVERRIDE_VAR: &str = "SCREEN_BUDDY_SEARCH_PATH";

pub fn search_path() -> OsString {
    if let Some(path) = std::env::var_os(OVERRIDE_VAR) {
        return path;
    }
    let process = std::env::var_os("PATH").unwrap_or_default();
    let home =
        std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from);
    let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
    let mut extra = registry_entries();
    extra.extend(install_dirs(
        cfg!(windows),
        home.as_deref(),
        local.as_deref(),
    ));
    merge(&process, &extra)
}

/// The folders the vendor installers put their CLIs in (see `setup::installer`), searched last.
/// They catch a CLI the student installed by hand, or one whose installer could not update PATH.
/// They matter most on macOS: an app opened from Finder or the Dock gets
/// `/usr/bin:/bin:/usr/sbin:/sbin`, not the PATH the student's Terminal has. `cli::spawn_path`
/// adds that one too, when the login shell answers.
pub fn install_dirs(
    windows: bool,
    home: Option<&Path>,
    local_app_data: Option<&Path>,
) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(home) = home {
        dirs.push(home.join(".local").join("bin")); // Claude Code; Codex on macOS
        dirs.push(home.join(".grok").join("bin")); // Grok Build
    }
    if windows {
        if let Some(local) = local_app_data {
            dirs.push(
                local
                    .join("Programs")
                    .join("OpenAI")
                    .join("Codex")
                    .join("bin"),
            );
            dirs.push(local.join("Microsoft").join("WinGet").join("Links")); // winget install
        }
    } else {
        dirs.push(PathBuf::from("/opt/homebrew/bin"));
        dirs.push(PathBuf::from("/usr/local/bin"));
    }
    dirs
}

pub fn overridden() -> bool {
    std::env::var_os(OVERRIDE_VAR).is_some()
}

/// `process` first, then each `extra` entry that is not already in it (compared without case
/// on Windows, where paths are case-insensitive).
pub fn merge(process: &OsStr, extra: &[PathBuf]) -> OsString {
    let mut entries: Vec<PathBuf> = std::env::split_paths(process).collect();
    for entry in extra {
        let known = entries.iter().any(|have| same_path(have, entry));
        if !known && !entry.as_os_str().is_empty() {
            entries.push(entry.clone());
        }
    }
    std::env::join_paths(entries).unwrap_or_else(|_| process.to_os_string())
}

fn same_path(a: &std::path::Path, b: &std::path::Path) -> bool {
    let (a, b) = (a.to_string_lossy(), b.to_string_lossy());
    let (a, b) = (
        a.trim_end_matches(['\\', '/']),
        b.trim_end_matches(['\\', '/']),
    );
    if cfg!(windows) {
        a.eq_ignore_ascii_case(b)
    } else {
        a == b
    }
}

/// Reads the value of `name` out of `reg query` output, which looks like
/// `    Path    REG_EXPAND_SZ    C:\a;%USERPROFILE%\b`.
pub fn parse_reg_value(output: &str, name: &str) -> Option<String> {
    output.lines().find_map(|line| {
        let line = line.trim();
        let (first, rest) = line.split_once(char::is_whitespace)?;
        if !first.eq_ignore_ascii_case(name) {
            return None;
        }
        let rest = rest.trim_start();
        let (kind, value) = rest.split_once(char::is_whitespace)?;
        matches!(kind, "REG_SZ" | "REG_EXPAND_SZ").then(|| value.trim().to_string())
    })
}

/// Expands `%NAME%` references. Unknown names are left as they are, like `cmd` does.
pub fn expand_vars(text: &str, lookup: impl Fn(&str) -> Option<String>) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(start) = rest.find('%') {
        out.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        match after.find('%') {
            Some(end) if end > 0 => match lookup(&after[..end]) {
                Some(value) => {
                    out.push_str(&value);
                    rest = &after[end + 1..];
                }
                None => {
                    out.push('%');
                    rest = after;
                }
            },
            _ => {
                out.push('%');
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

#[cfg(windows)]
fn registry_entries() -> Vec<PathBuf> {
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    let keys = [
        r"HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\Environment",
        r"HKCU\Environment",
    ];
    let mut entries = Vec::new();
    for key in keys {
        let output = Command::new("reg")
            .args(["query", key, "/v", "Path"])
            .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
            .output();
        let Ok(output) = output else { continue };
        let text = String::from_utf8_lossy(&output.stdout);
        let Some(value) = parse_reg_value(&text, "Path") else {
            continue;
        };
        let value = expand_vars(&value, |name| std::env::var(name).ok());
        entries.extend(std::env::split_paths(&value));
    }
    entries
}

#[cfg(not(windows))]
fn registry_entries() -> Vec<PathBuf> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_value_out_of_reg_query_output() {
        let output = "\r\nHKEY_CURRENT_USER\\Environment\r\n    TEMP    REG_EXPAND_SZ    %USERPROFILE%\\tmp\r\n    Path    REG_EXPAND_SZ    C:\\Program Files\\x;%USERPROFILE%\\.local\\bin\r\n\r\n";
        assert_eq!(
            parse_reg_value(output, "Path").as_deref(),
            Some("C:\\Program Files\\x;%USERPROFILE%\\.local\\bin")
        );
        assert_eq!(parse_reg_value(output, "Nope"), None);
        assert_eq!(
            parse_reg_value(
                "ERROR: The system was unable to find the specified registry key or value.",
                "Path"
            ),
            None
        );
    }

    #[test]
    fn expands_known_variables_and_leaves_unknown_ones() {
        let lookup = |name: &str| (name == "USERPROFILE").then(|| "C:\\Users\\sam".to_string());
        assert_eq!(
            expand_vars("%USERPROFILE%\\bin;%NOPE%\\x;100%", lookup),
            "C:\\Users\\sam\\bin;%NOPE%\\x;100%"
        );
    }

    #[test]
    fn appends_only_entries_the_process_does_not_have() {
        let sep = if cfg!(windows) { ';' } else { ':' };
        let process = OsString::from(format!("/a{sep}/b"));
        let extra = vec![PathBuf::from("/b/"), PathBuf::from("/c"), PathBuf::new()];
        let merged = merge(&process, &extra);
        let parts: Vec<PathBuf> = std::env::split_paths(&merged).collect();
        assert_eq!(
            parts,
            vec![
                PathBuf::from("/a"),
                PathBuf::from("/b"),
                PathBuf::from("/c")
            ]
        );
    }

    #[test]
    fn knows_where_each_vendor_installs_on_each_os() {
        let home = Path::new("/home/sam");
        let local = Path::new("/local");
        let windows = install_dirs(true, Some(home), Some(local));
        assert!(windows.contains(&home.join(".local").join("bin")));
        assert!(windows.contains(&home.join(".grok").join("bin")));
        assert!(windows.contains(
            &local
                .join("Programs")
                .join("OpenAI")
                .join("Codex")
                .join("bin")
        ));
        assert!(!windows.iter().any(|d| d.starts_with("/opt")));
        let mac = install_dirs(false, Some(home), None);
        assert_eq!(
            mac[..2],
            [
                home.join(".local").join("bin"),
                home.join(".grok").join("bin")
            ]
        );
        assert!(mac.contains(&PathBuf::from("/opt/homebrew/bin")));
        assert_eq!(install_dirs(true, None, None), Vec::<PathBuf>::new());
    }

    #[test]
    fn the_search_path_includes_the_install_folders() {
        if overridden() {
            return;
        }
        let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).unwrap();
        let expected = Path::new(&home).join(".grok").join("bin");
        assert!(std::env::split_paths(&search_path()).any(|d| same_path(&d, &expected)));
    }

    #[cfg(windows)]
    #[test]
    fn the_registry_path_has_system_folders_after_expansion() {
        let entries = registry_entries();
        assert!(entries.iter().any(|e| e
            .to_string_lossy()
            .to_ascii_lowercase()
            .ends_with("system32")));
        assert!(!entries.iter().any(|e| e.to_string_lossy().contains('%')));
    }
}
