//! The study workspace window and its files.
//!
//! Topics live under `<local app data>/workspace` (layout in `packages/workspace/src/store.ts`).
//! The commands here back the TypeScript `FileSystemPort`: the webview names a path relative to
//! that folder, and this module refuses any path the store would never make, so a webview bug
//! cannot read or write outside the workspace.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use serde::{Serialize, Serializer};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

pub const WORKSPACE: &str = "workspace";

#[derive(Debug, thiserror::Error)]
pub enum WorkspaceError {
    /// The TypeScript port maps this one to `null`.
    #[error("not_found")]
    NotFound,
    #[error("refused path {0:?}")]
    BadPath(String),
    #[error("{0}")]
    Request(&'static str),
    #[error("{0}")]
    Setup(String),
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    Tauri(#[from] tauri::Error),
}

impl Serialize for WorkspaceError {
    fn serialize<S: Serializer>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_string())
    }
}

type Result<T> = std::result::Result<T, WorkspaceError>;

/// Opens the workspace window, or shows and focuses it when it is already open.
pub fn open(app: &AppHandle) -> Result<()> {
    if let Some(window) = app.get_webview_window(WORKSPACE) {
        window.show()?;
        window.set_focus()?;
        return Ok(());
    }
    WebviewWindowBuilder::new(app, WORKSPACE, WebviewUrl::App("workspace.html".into()))
        .title("Screen Buddy")
        .inner_size(1280.0, 800.0)
        .min_inner_size(960.0, 640.0)
        .center()
        // Tauri's own drop handler swallows file drops on Windows. Turning it off lets the page's
        // HTML drag and drop receive the dropped files, and lets topics be dragged to reorder.
        .disable_drag_drop_handler()
        .build()?;
    Ok(())
}

/// Async because building a window from a synchronous command can deadlock on Windows.
#[tauri::command]
pub async fn open_workspace(app: AppHandle) -> Result<()> {
    open(&app)
}

/// Opens the setup wizard from the workspace, so a student can add an AI or sign in again.
/// When the wizard is already open it is brought to the front instead.
#[tauri::command]
pub async fn open_setup(app: AppHandle) -> Result<()> {
    if let Some(window) = app.get_webview_window(crate::setup::SETUP) {
        window.show()?;
        window.set_focus()?;
        return Ok(());
    }
    crate::setup::open_wizard(&app).map_err(|error| WorkspaceError::Setup(error.to_string()))
}

/// Opens the workspace from a window event handler, where building a window directly can
/// deadlock on Windows.
pub fn open_later(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let _ = open(&app);
    });
}

/// Joins a store path such as `topics/<id>/files/<hash>.png` onto `root`. Every part must be a
/// plain name of letters, digits, `-`, `_` and `.`, so `..`, absolute paths, drive letters and
/// backslashes are all refused.
pub fn resolve(root: &Path, path: &str) -> Result<PathBuf> {
    let plain = |part: &str| {
        !part.is_empty()
            && part != "."
            && part != ".."
            && part
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    };
    if path.len() > 512 || !path.split('/').all(plain) {
        return Err(WorkspaceError::BadPath(path.chars().take(80).collect()));
    }
    Ok(path
        .split('/')
        .fold(root.to_path_buf(), |dir, part| dir.join(part)))
}

fn missing(error: &std::io::Error) -> bool {
    error.kind() == std::io::ErrorKind::NotFound
}

pub fn read_text(root: &Path, path: &str) -> Result<Option<String>> {
    match std::fs::read_to_string(resolve(root, path)?) {
        Ok(text) => Ok(Some(text)),
        Err(error) if missing(&error) => Ok(None),
        Err(error) => Err(error.into()),
    }
}

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Writes a temp file beside the target, flushes it, then renames it over the target, so a crash
/// leaves either the old file or the new one. `rename` replaces an existing file on Windows too.
pub fn write_atomic(root: &Path, path: &str, bytes: &[u8]) -> Result<()> {
    let target = resolve(root, path)?;
    let dir = target
        .parent()
        .ok_or(WorkspaceError::Request("no parent folder"))?;
    std::fs::create_dir_all(dir)?;
    let temp = dir.join(format!(
        ".{}.{}-{}.tmp",
        target
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("file"),
        std::process::id(),
        TEMP_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    let written = (|| {
        let mut file = std::fs::File::create(&temp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        std::fs::rename(&temp, &target)
    })();
    if written.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    Ok(written?)
}

pub fn read_bytes(root: &Path, path: &str) -> Result<Vec<u8>> {
    std::fs::read(resolve(root, path)?).map_err(|error| {
        if missing(&error) {
            WorkspaceError::NotFound
        } else {
            error.into()
        }
    })
}

pub fn write_bytes(root: &Path, path: &str, bytes: &[u8]) -> Result<()> {
    let target = resolve(root, path)?;
    if let Some(dir) = target.parent() {
        std::fs::create_dir_all(dir)?;
    }
    Ok(std::fs::write(target, bytes)?)
}

/// Names in a folder, sorted, skipping the temp files `write_atomic` may leave after a crash.
pub fn list(root: &Path, path: &str) -> Result<Vec<String>> {
    let entries = match std::fs::read_dir(resolve(root, path)?) {
        Ok(entries) => entries,
        Err(error) if missing(&error) => return Ok(Vec::new()),
        Err(error) => return Err(error.into()),
    };
    let mut names = Vec::new();
    for entry in entries {
        let name = entry?.file_name().to_string_lossy().into_owned();
        if !(name.starts_with('.') && name.ends_with(".tmp")) {
            names.push(name);
        }
    }
    names.sort();
    Ok(names)
}

pub fn remove_tree(root: &Path, path: &str) -> Result<()> {
    let target = resolve(root, path)?;
    let removed = if target.is_dir() {
        std::fs::remove_dir_all(&target)
    } else {
        std::fs::remove_file(&target)
    };
    match removed {
        Err(error) if !missing(&error) => Err(error.into()),
        _ => Ok(()),
    }
}

fn root(app: &AppHandle) -> Result<PathBuf> {
    Ok(app.path().app_local_data_dir()?.join("workspace"))
}

// The commands are async so file work runs off the main thread and never freezes a window.

#[tauri::command]
pub async fn workspace_read_text(app: AppHandle, path: String) -> Result<Option<String>> {
    read_text(&root(&app)?, &path)
}

#[tauri::command]
pub async fn workspace_write_text(app: AppHandle, path: String, text: String) -> Result<()> {
    write_atomic(&root(&app)?, &path, text.as_bytes())
}

/// Answers with the raw bytes (an `ArrayBuffer` in the webview), not a JSON array of numbers.
#[tauri::command]
pub async fn workspace_read_bytes(app: AppHandle, path: String) -> Result<Response> {
    Ok(Response::new(read_bytes(&root(&app)?, &path)?))
}

/// Takes the raw bytes as the request body and the path in a `path` header.
#[tauri::command]
pub async fn workspace_write_bytes(app: AppHandle, request: Request<'_>) -> Result<()> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(WorkspaceError::Request("expected raw bytes"));
    };
    let path = request
        .headers()
        .get("path")
        .and_then(|value| value.to_str().ok())
        .ok_or(WorkspaceError::Request("missing path header"))?;
    write_bytes(&root(&app)?, path, bytes)
}

#[tauri::command]
pub async fn workspace_list(app: AppHandle, path: String) -> Result<Vec<String>> {
    list(&root(&app)?, &path)
}

#[tauri::command]
pub async fn workspace_remove_tree(app: AppHandle, path: String) -> Result<()> {
    remove_tree(&root(&app)?, &path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root() -> PathBuf {
        static N: AtomicU64 = AtomicU64::new(0);
        let dir = std::env::temp_dir().join(format!(
            "sb-workspace-test-{}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn accepts_only_paths_the_store_makes() {
        let root = Path::new("/data/workspace");
        for good in [
            "workspace.json",
            "topics",
            "topics/2f1c7a3e-9d7b-4c1e-8f00-1a2b3c4d5e6f/topic.json",
            "topics/2f1c7a3e-9d7b-4c1e-8f00-1a2b3c4d5e6f/files/ab12.png",
        ] {
            assert!(resolve(root, good).unwrap().starts_with(root), "{good}");
        }
        for bad in [
            "",
            "..",
            "../secrets.txt",
            "topics/../../x",
            "topics/./x",
            "/etc/passwd",
            "C:/Windows",
            "topics\\x",
            "topics//x",
            "topics/x/",
            "topics/naïve",
            "topics/a b",
        ] {
            assert!(resolve(root, bad).is_err(), "{bad:?}");
        }
        assert!(resolve(root, &"a/".repeat(300)).is_err());
    }

    #[test]
    fn reads_back_text_and_bytes_and_reports_missing_files() {
        let root = temp_root();
        assert_eq!(read_text(&root, "a/b.json").unwrap(), None);
        write_atomic(&root, "a/b.json", br#"{"x":1}"#).unwrap();
        write_atomic(&root, "a/b.json", br#"{"x":2}"#).unwrap();
        assert_eq!(
            read_text(&root, "a/b.json").unwrap().as_deref(),
            Some(r#"{"x":2}"#)
        );
        assert!(matches!(
            read_bytes(&root, "a/c/d.bin"),
            Err(WorkspaceError::NotFound)
        ));
        write_bytes(&root, "a/c/d.bin", &[1, 2, 3]).unwrap();
        assert_eq!(read_bytes(&root, "a/c/d.bin").unwrap(), vec![1, 2, 3]);
        assert_eq!(list(&root, "a").unwrap(), vec!["b.json", "c"]);
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn lists_children_hides_temp_files_and_removes_trees_idempotently() {
        let root = temp_root();
        assert!(list(&root, "topics").unwrap().is_empty());
        write_atomic(&root, "topics/one/topic.json", b"{}").unwrap();
        write_bytes(&root, "topics/two/files/x.png", &[9]).unwrap();
        std::fs::write(root.join("topics").join(".topic.json.1-1.tmp"), b"half").unwrap();
        assert_eq!(list(&root, "topics").unwrap(), vec!["one", "two"]);
        remove_tree(&root, "topics/one").unwrap();
        remove_tree(&root, "topics/one").unwrap();
        remove_tree(&root, "topics/two/files/x.png").unwrap();
        assert_eq!(list(&root, "topics").unwrap(), vec!["two"]);
        assert!(list(&root, "topics/two/files").unwrap().is_empty());
        assert_eq!(read_text(&root, "topics/one/topic.json").unwrap(), None);
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn serializes_errors_as_plain_strings_the_port_can_match() {
        assert_eq!(
            serde_json::to_string(&WorkspaceError::NotFound).unwrap(),
            r#""not_found""#
        );
    }
}
