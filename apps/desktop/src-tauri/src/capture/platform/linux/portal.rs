//! Capture through the `org.freedesktop.portal.Screenshot` D-Bus API (GNOME,
//! KDE and other desktops, Wayland or X11). The portal answers asynchronously
//! with a `Response` signal, so `gdbus monitor` is started first to catch it.
//!
//! The portal captures every monitor, so the result is cropped to the captured
//! monitor, and it may ask the user for permission the first time.

use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use image::RgbImage;

use super::crop_to_monitor;
use super::tools;
use crate::monitor::MonitorGeometry;

const DESTINATION: &str = "org.freedesktop.portal.Desktop";
const MONITOR_READY_TIMEOUT: Duration = Duration::from_secs(3);
const CALL_TIMEOUT_SECONDS: &str = "5";
/// Long enough for a first-use permission dialog.
const RESPONSE_TIMEOUT: Duration = Duration::from_secs(20);

/// Kills the `gdbus monitor` child when the capture ends.
struct SignalMonitor {
    child: Child,
    lines: Receiver<String>,
}

impl SignalMonitor {
    fn start() -> Result<Self, String> {
        let mut child = Command::new("gdbus")
            .args(["monitor", "--session", "--dest", DESTINATION])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| format!("could not run `gdbus`: {error}"))?;
        let stdout = child.stdout.take().ok_or("`gdbus monitor` has no output")?;
        let (sender, lines) = mpsc::channel();
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if sender.send(line).is_err() {
                    break;
                }
            }
        });
        let monitor = Self { child, lines };
        // The first line ("Monitoring signals ...") means the match rule is installed.
        monitor
            .lines
            .recv_timeout(MONITOR_READY_TIMEOUT)
            .map_err(|_| {
                "`gdbus monitor` did not start (is the session bus running?)".to_owned()
            })?;
        Ok(monitor)
    }

    /// Waits for the `Response` signal of the request at `handle`.
    fn wait_for_response(&self, handle: &str) -> Result<PathBuf, String> {
        let deadline = Instant::now() + RESPONSE_TIMEOUT;
        loop {
            let remaining = deadline.saturating_duration_since(Instant::now());
            let line = self
                .lines
                .recv_timeout(remaining)
                .map_err(|error| match error {
                    RecvTimeoutError::Timeout => "the portal did not answer in time".to_owned(),
                    RecvTimeoutError::Disconnected => {
                        "`gdbus monitor` stopped unexpectedly".to_owned()
                    }
                })?;
            if let Some(response) = parse_response(&line, handle) {
                return response;
            }
        }
    }
}

impl Drop for SignalMonitor {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn request_token() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_nanos());
    format!("screen_buddy_{}_{nanos}", std::process::id())
}

/// Starts the request and returns the object path its response will use.
fn start_request(token: &str) -> Result<String, String> {
    let options = format!("{{'handle_token': <'{token}'>, 'interactive': <false>}}");
    let output = Command::new("gdbus")
        .args([
            "call",
            "--session",
            "--dest",
            DESTINATION,
            "--timeout",
            CALL_TIMEOUT_SECONDS,
            "--object-path",
            "/org/freedesktop/portal/desktop",
            "--method",
            "org.freedesktop.portal.Screenshot.Screenshot",
            "",
            &options,
        ])
        .stdin(Stdio::null())
        .stderr(Stdio::piped())
        .output()
        .map_err(|error| format!("could not run `gdbus`: {error}"))?;
    if !output.status.success() {
        return Err(format!(
            "the Screenshot portal call failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    parse_request_handle(&String::from_utf8_lossy(&output.stdout))
        .ok_or_else(|| "the portal returned no request handle".to_owned())
}

pub fn capture(geometry: &MonitorGeometry) -> Result<RgbImage, String> {
    let monitor = SignalMonitor::start()?;
    let handle = start_request(&request_token())?;
    let path = monitor.wait_for_response(&handle)?;

    let image = tools::read_png(&path);
    // The portal saved this file just for us (usually under ~/Pictures).
    let _ = std::fs::remove_file(&path);
    Ok(crop_to_monitor(image?, geometry))
}

/// `(objectpath '/org/freedesktop/portal/desktop/request/1_42/token',)` -> the path.
fn parse_request_handle(output: &str) -> Option<String> {
    let start = output.find('\'')? + 1;
    let end = start + output[start..].find('\'')?;
    let path = &output[start..end];
    path.starts_with('/').then(|| path.to_owned())
}

/// Parses one `gdbus monitor` line such as
/// `/org/.../request/1_42/token: org.freedesktop.portal.Request.Response (uint32 0, {'uri': <'file:///tmp/a.png'>})`.
/// Returns `None` for lines about other requests or signals.
fn parse_response(line: &str, handle: &str) -> Option<Result<PathBuf, String>> {
    let rest = line.strip_prefix(handle)?.strip_prefix(": ")?;
    let rest = rest.strip_prefix("org.freedesktop.portal.Request.Response (uint32 ")?;
    let (code, details) = rest.split_once(',')?;
    Some(match code.trim() {
        "0" => uri_from_details(details)
            .and_then(|uri| file_uri_to_path(&uri))
            .ok_or_else(|| "the portal response had no usable file".to_owned()),
        "1" => Err("the screenshot request was cancelled".to_owned()),
        other => Err(format!(
            "the portal refused the screenshot (response {other})"
        )),
    })
}

fn uri_from_details(details: &str) -> Option<String> {
    let marker = "'uri': <'";
    let start = details.find(marker)? + marker.len();
    let end = start + details[start..].find('\'')?;
    Some(details[start..end].to_owned())
}

fn file_uri_to_path(uri: &str) -> Option<PathBuf> {
    let encoded = uri.strip_prefix("file://")?;
    let mut bytes = Vec::with_capacity(encoded.len());
    let mut input = encoded.bytes();
    while let Some(byte) = input.next() {
        if byte == b'%' {
            let high = hex_value(input.next()?)?;
            let low = hex_value(input.next()?)?;
            bytes.push(high << 4 | low);
        } else {
            bytes.push(byte);
        }
    }
    let path = String::from_utf8(bytes).ok()?;
    path.starts_with('/').then(|| PathBuf::from(path))
}

fn hex_value(digit: u8) -> Option<u8> {
    char::from(digit).to_digit(16).map(|value| value as u8)
}

#[cfg(test)]
mod tests {
    use super::*;

    const HANDLE: &str = "/org/freedesktop/portal/desktop/request/1_42/tok";

    #[test]
    fn reads_the_request_handle_from_the_call_output() {
        let output = format!("(objectpath '{HANDLE}',)\n");
        assert_eq!(parse_request_handle(&output).as_deref(), Some(HANDLE));
        assert_eq!(parse_request_handle("()"), None);
    }

    #[test]
    fn reads_a_successful_response() {
        let line = format!(
            "{HANDLE}: org.freedesktop.portal.Request.Response (uint32 0, {{'uri': <'file:///home/me/Pictures/Screen%20shot.png'>}})"
        );
        assert_eq!(
            parse_response(&line, HANDLE),
            Some(Ok(PathBuf::from("/home/me/Pictures/Screen shot.png")))
        );
    }

    #[test]
    fn reports_a_cancelled_request() {
        let line =
            format!("{HANDLE}: org.freedesktop.portal.Request.Response (uint32 1, @a{{sv}} {{}})");
        assert!(
            matches!(parse_response(&line, HANDLE), Some(Err(message)) if message.contains("cancelled"))
        );
    }

    #[test]
    fn ignores_other_requests_and_signals() {
        let line = "/org/freedesktop/portal/desktop/request/1_43/other: org.freedesktop.portal.Request.Response (uint32 0, {})";
        assert_eq!(parse_response(line, HANDLE), None);
        assert_eq!(
            parse_response("Monitoring signals from all objects", HANDLE),
            None
        );
    }

    #[test]
    fn rejects_non_file_uris() {
        assert_eq!(file_uri_to_path("https://example.com/a.png"), None);
        assert_eq!(file_uri_to_path("file://relative.png"), None);
    }
}
