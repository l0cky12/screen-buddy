//! Helpers for backends that shell out to a screenshot tool.

use std::fs;
use std::io::{ErrorKind, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use image::{ImageFormat, RgbImage};

const POLL_INTERVAL: Duration = Duration::from_millis(25);

/// A scratch PNG path that is deleted on drop. It prefers `XDG_RUNTIME_DIR`
/// (private to the user) over the shared temp directory.
pub struct TempPng(PathBuf);

impl TempPng {
    pub fn new() -> Self {
        let dir = std::env::var_os("XDG_RUNTIME_DIR")
            .map(PathBuf::from)
            .filter(|dir| dir.is_dir())
            .unwrap_or_else(std::env::temp_dir);
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |elapsed| elapsed.as_nanos());
        Self(dir.join(format!("screen-buddy-{}-{nanos}.png", std::process::id())))
    }

    pub fn path(&self) -> &Path {
        &self.0
    }

    pub fn read_rgb(&self) -> Result<RgbImage, String> {
        read_png(&self.0)
    }
}

impl Drop for TempPng {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

pub fn read_png(path: &Path) -> Result<RgbImage, String> {
    let bytes =
        fs::read(path).map_err(|error| format!("could not read the screenshot: {error}"))?;
    image::load_from_memory_with_format(&bytes, ImageFormat::Png)
        .map(|image| image.to_rgb8())
        .map_err(|error| format!("could not decode the screenshot: {error}"))
}

/// Runs `program`, killing it if it outlives `timeout`. Output is discarded
/// except stderr, which is reported when the tool fails.
pub fn run(program: &str, args: &[&str], timeout: Duration) -> Result<(), String> {
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| match error.kind() {
            ErrorKind::NotFound => format!("`{program}` is not installed"),
            _ => format!("could not run `{program}`: {error}"),
        })?;

    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() >= deadline => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("`{program}` timed out"));
            }
            Ok(None) => thread::sleep(POLL_INTERVAL),
            Err(error) => return Err(format!("could not wait for `{program}`: {error}")),
        }
    };

    if status.success() {
        return Ok(());
    }
    let mut stderr = String::new();
    if let Some(mut pipe) = child.stderr.take() {
        let _ = pipe.read_to_string(&mut stderr);
    }
    Err(format!(
        "`{program}` exited with {status}: {}",
        stderr.trim()
    ))
}
