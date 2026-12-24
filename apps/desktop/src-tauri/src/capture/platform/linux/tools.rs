//! Helpers for backends that shell out to a screenshot tool.

use std::fs;
use std::io::ErrorKind;
use std::os::unix::fs::FileExt;
use std::path::Path;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use image::{ImageFormat, RgbImage};

const POLL_INTERVAL: Duration = Duration::from_millis(25);

pub fn temp_png() -> Result<tempfile::NamedTempFile, String> {
    tempfile::Builder::new()
        .prefix("screen-buddy-")
        .suffix(".png")
        .tempfile()
        .map_err(|error| format!("could not create a temporary screenshot: {error}"))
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
    // A pipe can fill while we wait for the child. An anonymous file also
    // lets us read only the first part of a failure without waiting for EOF.
    let diagnostics = tempfile::tempfile().map_err(|error| error.to_string())?;
    let stderr = diagnostics.try_clone().map_err(|error| error.to_string())?;
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(stderr)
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
    let mut buffer = [0; 1024];
    let count = diagnostics.read_at(&mut buffer, 0).unwrap_or(0);
    let stderr = String::from_utf8_lossy(&buffer[..count]);
    Err(format!(
        "`{program}` exited with {status}: {}",
        stderr.trim()
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn large_diagnostics_do_not_block_a_successful_capture() {
        run(
            "sh",
            &["-c", "head -c 1048576 /dev/zero >&2"],
            Duration::from_secs(2),
        )
        .unwrap();
    }

    #[test]
    fn failed_tools_report_a_bounded_message_even_with_invalid_utf8() {
        let error = run(
            "sh",
            &[
                "-c",
                r"printf 'capture failed\377' >&2; head -c 16384 /dev/zero >&2; exit 1",
            ],
            Duration::from_secs(2),
        )
        .unwrap_err();
        assert!(error.contains("capture failed"));
        assert!(error.len() < 4096);
    }

    #[test]
    fn timed_out_tools_are_stopped() {
        let error = run("sleep", &["20"], Duration::from_millis(50)).unwrap_err();
        assert!(error.contains("timed out"));
    }
}
