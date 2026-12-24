//! One module per OS. Each exposes the same two items:
//!
//! * `capture(&MonitorGeometry) -> Result<RgbImage, CaptureError>`
//! * `WINDOW_HIDE_SETTLE`: how long the compositor needs to stop showing our
//!   windows after they are hidden, before pixels are grabbed.

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
mod unsupported;
#[cfg(windows)]
mod win32;

#[cfg(target_os = "linux")]
pub use linux::{capture, WINDOW_HIDE_SETTLE};
#[cfg(target_os = "macos")]
pub use macos::{capture, WINDOW_HIDE_SETTLE};
#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
pub use unsupported::{capture, WINDOW_HIDE_SETTLE};
#[cfg(windows)]
pub use win32::{capture, WINDOW_HIDE_SETTLE};
