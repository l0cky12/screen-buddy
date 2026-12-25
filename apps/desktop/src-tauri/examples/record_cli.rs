//! Records real CLI transcripts for the `@screen-buddy/ai` contract tests, through the same
//! `cli::run` the app uses.
//!
//!   cargo run --example record_cli -- <plan.json> <out-dir> [provider-scenario ...]
//!
//! `packages/ai/scripts/fixtures.mts plan` writes the plan from the TypeScript adapters, including
//! the sign-in checks (`status-signed-in`, `status-signed-out`) that `status()` runs.
//! Env values and arguments may use two placeholders:
//!   {EMPTY_DIR}  a fresh empty folder, to run a CLI with no sign-in
//!   {STUB_URL}   a local server that answers every request with HTTP 429, so the real CLI
//!                prints its own rate-limit error. It never logs or stores request headers.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use screen_buddy_lib::cli::{self, Invocation, ProcessEvent};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
struct Entry {
    provider: String,
    scenario: String,
    #[serde(rename = "workDir")]
    work_dir: PathBuf,
    stub: Option<String>,
    invocation: Invocation,
}

#[derive(Serialize)]
struct Recording {
    provider: String,
    scenario: String,
    #[serde(rename = "durationMs")]
    duration_ms: u128,
    #[serde(rename = "exitCode")]
    exit_code: Option<i32>,
    #[serde(rename = "spawnFailed")]
    spawn_failed: Option<String>,
    stdout: String,
    stderr: String,
    #[serde(rename = "stubRequests")]
    stub_requests: Vec<String>,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// The 429 each vendor's backend sends when a subscription is out of quota, as far as the
/// CLI's own error handling reveals it. Only the status and body shape matter here.
fn stub_response(kind: &str) -> (String, String) {
    let reset = now() + 3600;
    match kind {
        "anthropic" => (
            format!(
                "content-type: application/json\r\nretry-after: 3600\r\nanthropic-ratelimit-unified-status: rejected\r\nanthropic-ratelimit-unified-reset: {reset}\r\nrequest-id: req_stub\r\n"
            ),
            r#"{"type":"error","error":{"type":"rate_limit_error","message":"This request would exceed your account's rate limit. Please try again later."}}"#.into(),
        ),
        "codex" => (
            "content-type: application/json\r\n".into(),
            format!(
                r#"{{"error":{{"type":"usage_limit_reached","message":"The usage limit has been reached","plan_type":"plus","resets_at":{reset},"resets_in_seconds":3600}}}}"#
            ),
        ),
        _ => (
            "content-type: application/json\r\nretry-after: 3600\r\n".into(),
            r#"{"code":"rate_limit_exceeded","error":"Too many requests. Please try again later."}"#.into(),
        ),
    }
}

fn serve(stream: TcpStream, kind: String, log: std::sync::mpsc::Sender<String>) {
    let mut reader = BufReader::new(match stream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    });
    let mut writer = stream;
    loop {
        let mut request_line = String::new();
        if reader.read_line(&mut request_line).unwrap_or(0) == 0 {
            return;
        }
        let mut length = 0usize;
        loop {
            let mut header = String::new();
            if reader.read_line(&mut header).unwrap_or(0) == 0 {
                return;
            }
            if header == "\r\n" || header == "\n" {
                break;
            }
            // Only the length is read. Authorization and every other header are dropped.
            if let Some(value) = header.to_ascii_lowercase().strip_prefix("content-length:") {
                length = value.trim().parse().unwrap_or(0);
            }
        }
        let mut body = vec![0u8; length];
        if reader.read_exact(&mut body).is_err() {
            return;
        }
        let path = request_line
            .split_whitespace()
            .take(2)
            .collect::<Vec<_>>()
            .join(" ");
        let _ = log.send(path.split('?').next().unwrap_or_default().to_string());
        let (headers, body) = stub_response(&kind);
        let response = format!(
            "HTTP/1.1 429 Too Many Requests\r\n{headers}content-length: {}\r\n\r\n{body}",
            body.len()
        );
        if writer.write_all(response.as_bytes()).is_err() {
            return;
        }
    }
}

fn start_stub(kind: &str) -> (String, std::sync::mpsc::Receiver<String>) {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind stub");
    let url = format!("http://{}", listener.local_addr().expect("addr"));
    let (tx, rx) = std::sync::mpsc::channel();
    let kind = kind.to_string();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let (kind, tx) = (kind.clone(), tx.clone());
            std::thread::spawn(move || serve(stream, kind, tx));
        }
    });
    (url, rx)
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [plan, out, only @ ..] = args.as_slice() else {
        eprintln!("usage: record_cli <plan.json> <out-dir> [provider-scenario ...]");
        std::process::exit(2);
    };
    let entries: Vec<Entry> =
        serde_json::from_str(&std::fs::read_to_string(plan).expect("read plan"))
            .expect("parse plan");
    std::fs::create_dir_all(out).expect("create out dir");

    for mut entry in entries {
        let key = format!("{}-{}", entry.provider, entry.scenario);
        if !only.is_empty() && !only.contains(&key) {
            continue;
        }
        let empty = std::env::temp_dir().join(format!("sb-empty-{key}-{}", now()));
        std::fs::create_dir_all(&empty).expect("empty dir");
        let stub = entry.stub.as_deref().map(start_stub);
        let fill = |value: &str| {
            let value = value.replace("{EMPTY_DIR}", &empty.to_string_lossy());
            match &stub {
                Some((url, _)) => value.replace("{STUB_URL}", url),
                None => value,
            }
        };
        let env: HashMap<String, String> = entry
            .invocation
            .env
            .iter()
            .map(|(k, v)| (k.clone(), fill(v)))
            .collect();
        entry.invocation.env = env;
        entry.invocation.args = entry.invocation.args.iter().map(|a| fill(a)).collect();
        let _ = std::fs::remove_dir_all(&entry.work_dir);

        eprintln!("recording {key} ...");
        let started = Instant::now();
        let mut recording = Recording {
            provider: entry.provider.clone(),
            scenario: entry.scenario.clone(),
            duration_ms: 0,
            exit_code: None,
            spawn_failed: None,
            stdout: String::new(),
            stderr: String::new(),
            stub_requests: Vec::new(),
        };
        cli::run(
            &entry.invocation,
            &entry.work_dir,
            Duration::from_secs(240),
            |event| match event {
                ProcessEvent::Stdout { chunk } => recording.stdout.push_str(&chunk),
                ProcessEvent::Stderr { chunk } => recording.stderr.push_str(&chunk),
                ProcessEvent::Exit { code, .. } => recording.exit_code = code,
                ProcessEvent::SpawnFailed { detail } => recording.spawn_failed = Some(detail),
            },
        );
        recording.duration_ms = started.elapsed().as_millis();
        if let Some((_, rx)) = &stub {
            recording.stub_requests = rx.try_iter().collect();
        }
        eprintln!(
            "  exit {:?} in {} ms",
            recording.exit_code, recording.duration_ms
        );
        let path = PathBuf::from(out).join(format!("{key}.json"));
        std::fs::write(
            path,
            serde_json::to_string_pretty(&recording).expect("json"),
        )
        .expect("write recording");
        let _ = std::fs::remove_dir_all(&empty);
    }
}
