//! Native help for `@screen-buddy/visuals`: narration with the computer's own voice, and reading
//! the picture Codex saved for an art request. Video frames are drawn and encoded in the webview,
//! so nothing here runs model output.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};

use base64::Engine;
use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::error::AppError;

const MAX_LINES: usize = 12;
const MAX_LINE_CHARS: usize = 600;
const MAX_IMAGE_BYTES: u64 = 50 * 1024 * 1024;

fn visuals_error(message: impl Into<String>) -> AppError {
    AppError::Setup(message.into())
}

/// Trims each line and drops control characters. The text reaches a voice engine, never a shell.
pub fn clean_lines(lines: &[String]) -> Result<Vec<String>, AppError> {
    if lines.is_empty() || lines.len() > MAX_LINES {
        return Err(visuals_error(format!(
            "narration needs 1 to {MAX_LINES} lines"
        )));
    }
    lines
        .iter()
        .map(|line| {
            let clean: String = line
                .chars()
                .map(|c| if c.is_control() { ' ' } else { c })
                .collect();
            let clean = clean.trim().to_string();
            if clean.is_empty() || clean.chars().count() > MAX_LINE_CHARS {
                Err(visuals_error(format!(
                    "each narration line needs 1 to {MAX_LINE_CHARS} characters"
                )))
            } else {
                Ok(clean)
            }
        })
        .collect()
}

static SCRATCH: AtomicU64 = AtomicU64::new(0);

/// A fresh folder in the temp directory, removed when dropped.
struct Scratch(PathBuf);

impl Scratch {
    fn new() -> Result<Self, AppError> {
        let name = format!(
            "screen-buddy-voice-{}-{}",
            std::process::id(),
            SCRATCH.fetch_add(1, Ordering::Relaxed)
        );
        let dir = std::env::temp_dir().join(name);
        std::fs::create_dir_all(&dir)
            .map_err(|e| visuals_error(format!("could not make a temp folder: {e}")))?;
        Ok(Self(dir))
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn clip_name(index: usize) -> String {
    format!("line{index:02}.wav")
}

/// Windows: System.Speech (SAPI) with the student's default voice. The spike measured it at rate 1.
#[cfg(windows)]
const SAPI_SCRIPT: &str = r#"param([Parameter(Mandatory)][string]$Json, [Parameter(Mandatory)][string]$OutDir)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$lines = @(Get-Content -Raw -Encoding UTF8 $Json | ConvertFrom-Json | ForEach-Object { $_ })
$voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
  $voice.Rate = 1
  for ($i = 0; $i -lt $lines.Count; $i++) {
    $voice.SetOutputToWaveFile((Join-Path $OutDir ('line{0:D2}.wav' -f $i)))
    $voice.Speak([string]$lines[$i])
    $voice.SetOutputToNull()
  }
} finally { $voice.Dispose() }
"#;

#[cfg(windows)]
fn speak_into(lines: &[String], dir: &Path) -> Result<(), AppError> {
    use std::os::windows::process::CommandExt;
    let script = dir.join("speak.ps1");
    let json = dir.join("lines.json");
    std::fs::write(&script, SAPI_SCRIPT).map_err(|e| visuals_error(e.to_string()))?;
    std::fs::write(
        &json,
        serde_json::to_vec(lines).map_err(|e| visuals_error(e.to_string()))?,
    )
    .map_err(|e| visuals_error(e.to_string()))?;
    let output = Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
        ])
        .arg(&script)
        .arg("-Json")
        .arg(&json)
        .arg("-OutDir")
        .arg(dir)
        .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
        .output()
        .map_err(|e| visuals_error(format!("could not start the Windows voice: {e}")))?;
    if !output.status.success() {
        return Err(visuals_error(format!(
            "the Windows voice failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        )));
    }
    Ok(())
}

/// macOS: the built-in `say`, reading each line from a file so no text is ever an argument.
/// Untested: no Mac was available for this workstream.
#[cfg(target_os = "macos")]
fn speak_into(lines: &[String], dir: &Path) -> Result<(), AppError> {
    for (i, line) in lines.iter().enumerate() {
        let input = dir.join(format!("line{i:02}.txt"));
        std::fs::write(&input, line).map_err(|e| visuals_error(e.to_string()))?;
        let output = Command::new("/usr/bin/say")
            .arg("--file-format=WAVE")
            .arg("--data-format=LEI16@22050")
            .arg("-o")
            .arg(dir.join(clip_name(i)))
            .arg("-f")
            .arg(&input)
            .output()
            .map_err(|e| visuals_error(format!("could not start the Mac voice: {e}")))?;
        if !output.status.success() {
            return Err(visuals_error(format!(
                "the Mac voice failed: {}",
                String::from_utf8_lossy(&output.stderr).trim()
            )));
        }
    }
    Ok(())
}

#[cfg(not(any(windows, target_os = "macos")))]
fn speak_into(_lines: &[String], _dir: &Path) -> Result<(), AppError> {
    Err(visuals_error(
        "narration is only available on Windows and macOS",
    ))
}

/// Speaks each line into its own WAV and returns the files' bytes, in order.
pub fn speak(lines: &[String]) -> Result<Vec<Vec<u8>>, AppError> {
    let lines = clean_lines(lines)?;
    let scratch = Scratch::new()?;
    speak_into(&lines, &scratch.0)?;
    (0..lines.len())
        .map(|i| {
            std::fs::read(scratch.0.join(clip_name(i))).map_err(|e| {
                visuals_error(format!("the voice made no clip for line {}: {e}", i + 1))
            })
        })
        .collect()
}

/// One base64 WAV per narration line. `@screen-buddy/visuals` measures them to plan the video.
#[tauri::command]
pub async fn synthesize_speech(lines: Vec<String>) -> Result<Vec<String>, AppError> {
    let clips = tauri::async_runtime::spawn_blocking(move || speak(&lines))
        .await
        .map_err(|e| visuals_error(e.to_string()))??;
    Ok(clips
        .iter()
        .map(|clip| base64::engine::general_purpose::STANDARD.encode(clip))
        .collect())
}

// ---------------------------------------------------------------- pictures

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratedImage {
    base64: String,
    media_type: &'static str,
    width: u32,
    height: u32,
}

/// Codex thread ids are UUIDs. Anything else could step outside the profile folder.
pub fn valid_thread_id(id: &str) -> bool {
    let parts: Vec<&str> = id.split('-').collect();
    parts.len() == 5
        && parts
            .iter()
            .zip([8, 4, 4, 4, 12])
            .all(|(part, len)| part.len() == len && part.bytes().all(|b| b.is_ascii_hexdigit()))
}

fn media_type(path: &Path) -> Option<&'static str> {
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        _ => None,
    }
}

/// The most recently written PNG or JPEG in `dir`.
pub fn newest_image(dir: &Path) -> Result<(PathBuf, &'static str), AppError> {
    let entries = std::fs::read_dir(dir)
        .map_err(|_| visuals_error("Codex saved no picture for this request"))?;
    entries
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_ok_and(|t| t.is_file()))
        .filter_map(|entry| {
            let path = entry.path();
            let kind = media_type(&path)?;
            let modified = entry.metadata().and_then(|m| m.modified()).ok()?;
            Some((modified, path, kind))
        })
        .max_by_key(|(modified, ..)| *modified)
        .map(|(_, path, kind)| (path, kind))
        .ok_or_else(|| visuals_error("Codex saved no picture for this request"))
}

/// Reads the picture and removes the thread's folder: the picture now lives in the topic.
pub fn take_image(folder: &Path) -> Result<GeneratedImage, AppError> {
    let (path, media_type) = newest_image(folder)?;
    let size = std::fs::metadata(&path)
        .map_err(|e| visuals_error(e.to_string()))?
        .len();
    if size == 0 || size > MAX_IMAGE_BYTES {
        return Err(visuals_error("the picture is empty or too large"));
    }
    let bytes = std::fs::read(&path).map_err(|e| visuals_error(e.to_string()))?;
    let (width, height) = image::ImageReader::new(std::io::Cursor::new(&bytes))
        .with_guessed_format()
        .map_err(|e| visuals_error(e.to_string()))?
        .into_dimensions()
        .map_err(|_| visuals_error("the picture could not be read"))?;
    let _ = std::fs::remove_dir_all(folder);
    Ok(GeneratedImage {
        base64: base64::engine::general_purpose::STANDARD.encode(bytes),
        media_type,
        width,
        height,
    })
}

/// Codex writes generated pictures to `$CODEX_HOME/generated_images/<thread_id>/`. CODEX_HOME is the
/// app-owned profile that `setup::prepare_dirs` makes: `<local app data>/profiles/codex`.
#[tauri::command]
pub fn take_generated_image(app: AppHandle, thread_id: String) -> Result<GeneratedImage, AppError> {
    if !valid_thread_id(&thread_id) {
        return Err(visuals_error("not a Codex thread id"));
    }
    let folder = app
        .path()
        .app_local_data_dir()?
        .join("profiles")
        .join("codex")
        .join("generated_images")
        .join(&thread_id);
    take_image(&folder)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_folder(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("sb-visuals-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn png(width: u32, height: u32) -> Vec<u8> {
        let mut out = Vec::new();
        image::RgbImage::new(width, height)
            .write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Png)
            .unwrap();
        out
    }

    #[cfg_attr(not(windows), allow(dead_code))]
    fn wav_seconds(bytes: &[u8]) -> f64 {
        assert_eq!(&bytes[0..4], b"RIFF");
        let mut at = 12;
        let mut byte_rate = 0u32;
        while at + 8 <= bytes.len() {
            let len = u32::from_le_bytes(bytes[at + 4..at + 8].try_into().unwrap()) as usize;
            match &bytes[at..at + 4] {
                b"fmt " => {
                    byte_rate = u32::from_le_bytes(bytes[at + 16..at + 20].try_into().unwrap())
                }
                b"data" => return len.min(bytes.len() - at - 8) as f64 / byte_rate as f64,
                _ => {}
            }
            at += 8 + len + len % 2;
        }
        panic!("no data chunk");
    }

    #[test]
    fn narration_lines_are_checked_and_cleaned() {
        assert_eq!(
            clean_lines(&["  Hello\tthere.\n".into()]).unwrap(),
            vec!["Hello there."]
        );
        assert!(clean_lines(&[]).is_err());
        assert!(clean_lines(&["   ".into()]).is_err());
        assert!(clean_lines(&vec!["Hi.".to_string(); MAX_LINES + 1]).is_err());
        assert!(clean_lines(&["x".repeat(MAX_LINE_CHARS + 1)]).is_err());
    }

    #[test]
    fn only_uuid_thread_ids_are_accepted() {
        assert!(valid_thread_id("01a2abb7-6bdf-7982-a0dd-3d444c102e83"));
        for bad in [
            "",
            "..",
            "../profiles",
            "01a2abb7-6bdf-7982-a0dd-3d444c102e8",
            "01a2abb7/6bdf-7982-a0dd-3d444c102e83",
            "01a2abb7-6bdf-7982-a0dd-3d444c102e8g",
        ] {
            assert!(!valid_thread_id(bad), "{bad}");
        }
    }

    #[test]
    fn takes_the_newest_picture_and_clears_the_folder() {
        let dir = temp_folder("take");
        std::fs::write(dir.join("old.png"), png(4, 3)).unwrap();
        std::fs::write(dir.join("notes.txt"), "not a picture").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(50));
        std::fs::write(dir.join("exec-new.png"), png(8, 5)).unwrap();
        let image = take_image(&dir).unwrap();
        assert_eq!(
            (image.media_type, image.width, image.height),
            ("image/png", 8, 5)
        );
        assert!(!dir.exists());
    }

    #[test]
    fn reports_a_missing_picture() {
        let dir = temp_folder("missing");
        std::fs::write(dir.join("notes.txt"), "no picture").unwrap();
        assert!(take_image(&dir).is_err());
        assert!(take_image(&dir.join("nope")).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The real voice. Runs on the Windows test machine; macOS is untested.
    #[cfg(windows)]
    #[test]
    fn speaks_each_line_with_the_windows_voice() {
        let clips = speak(&[
            "Plants make food from light.".into(),
            "Then they grow.".into(),
        ])
        .unwrap();
        assert_eq!(clips.len(), 2);
        let lengths: Vec<f64> = clips.iter().map(|c| wav_seconds(c)).collect();
        assert!(lengths.iter().all(|s| *s > 0.4 && *s < 10.0), "{lengths:?}");
        assert!(lengths[0] > lengths[1], "{lengths:?}");
    }
}
