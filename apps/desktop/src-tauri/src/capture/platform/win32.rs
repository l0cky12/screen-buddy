//! Windows capture with GDI `BitBlt` from the screen device context.
//!
//! No external tools are involved. The process is per-monitor DPI aware (tao
//! sets this at startup), so the rectangle is in physical pixels and matches
//! the pixels on screen. `CAPTUREBLT` includes layered (transparent) windows.
//! Exclusive-fullscreen games and DRM-protected video are not captured by GDI.

use std::ffi::c_void;
use std::mem::size_of;
use std::time::Duration;

use image::RgbImage;
use windows::Win32::Graphics::Gdi::{
    BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits,
    ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, CAPTUREBLT, DIB_RGB_COLORS,
    HBITMAP, HDC, HGDIOBJ, SRCCOPY,
};

use crate::capture::CaptureError;
use crate::monitor::MonitorGeometry;

pub const WINDOW_HIDE_SETTLE: Duration = Duration::from_millis(150);

struct ScreenDc(HDC);

impl ScreenDc {
    fn acquire() -> Result<Self, CaptureError> {
        // SAFETY: a null window handle requests the device context of the whole screen.
        let dc = unsafe { GetDC(None) };
        if dc.is_invalid() {
            return Err(failure("GetDC returned no screen device context"));
        }
        Ok(Self(dc))
    }
}

impl Drop for ScreenDc {
    fn drop(&mut self) {
        // SAFETY: `self.0` came from `GetDC(None)` and is released exactly once.
        unsafe { ReleaseDC(None, self.0) };
    }
}

struct MemoryDc(HDC);

impl Drop for MemoryDc {
    fn drop(&mut self) {
        // SAFETY: `self.0` came from `CreateCompatibleDC` and is deleted exactly once.
        let _ = unsafe { DeleteDC(self.0) };
    }
}

struct Bitmap(HBITMAP);

impl Drop for Bitmap {
    fn drop(&mut self) {
        // SAFETY: `self.0` came from `CreateCompatibleBitmap` and is deleted exactly once;
        // it is deselected from every device context before this runs.
        let _ = unsafe { DeleteObject(HGDIOBJ(self.0 .0)) };
    }
}

fn failure(message: &str) -> CaptureError {
    CaptureError::Failed(message.to_owned())
}

pub fn capture(geometry: &MonitorGeometry) -> Result<RgbImage, CaptureError> {
    let width = i32::try_from(geometry.size.width).map_err(|_| failure("monitor is too wide"))?;
    let height = i32::try_from(geometry.size.height).map_err(|_| failure("monitor is too tall"))?;
    if width == 0 || height == 0 {
        return Err(failure("monitor has no pixels"));
    }

    let screen = ScreenDc::acquire()?;
    // SAFETY: every handle below is checked and owned by a guard that frees it.
    unsafe {
        let memory = MemoryDc(CreateCompatibleDC(Some(screen.0)));
        if memory.0.is_invalid() {
            return Err(failure("CreateCompatibleDC failed"));
        }
        let bitmap = Bitmap(CreateCompatibleBitmap(screen.0, width, height));
        if bitmap.0.is_invalid() {
            return Err(failure("CreateCompatibleBitmap failed"));
        }

        let previous = SelectObject(memory.0, HGDIOBJ(bitmap.0 .0));
        if previous.is_invalid() {
            return Err(failure("Could not select the capture bitmap"));
        }
        let copied = BitBlt(
            memory.0,
            0,
            0,
            width,
            height,
            Some(screen.0),
            geometry.position.x,
            geometry.position.y,
            SRCCOPY | CAPTUREBLT,
        );
        // `GetDIBits` requires the bitmap not to be selected into a device context.
        if SelectObject(memory.0, previous).is_invalid() {
            // Drop the DC before its still-selected bitmap.
            drop(memory);
            return Err(failure("Could not release the capture bitmap"));
        }
        copied.map_err(|error| CaptureError::Failed(format!("BitBlt failed: {error}")))?;

        read_bgra(&memory, &bitmap, width, height)
    }
}

/// Reads the bitmap as a top-down 32-bit BGRA buffer and converts it to RGB.
///
/// # Safety
/// `bitmap` must be a valid bitmap of exactly `width` x `height` that is not
/// selected into any device context.
unsafe fn read_bgra(
    memory: &MemoryDc,
    bitmap: &Bitmap,
    width: i32,
    height: i32,
) -> Result<RgbImage, CaptureError> {
    let mut info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: width,
            // Negative height asks for a top-down bitmap.
            biHeight: -height,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        },
        ..Default::default()
    };
    let mut pixels = vec![0u8; width as usize * height as usize * 4];
    let rows = GetDIBits(
        memory.0,
        bitmap.0,
        0,
        height as u32,
        Some(pixels.as_mut_ptr().cast::<c_void>()),
        &mut info,
        DIB_RGB_COLORS,
    );
    if rows != height {
        return Err(failure("GetDIBits did not return the whole screen"));
    }
    Ok(bgra_to_rgb(&pixels, width as u32, height as u32))
}

/// GDI leaves the alpha byte at zero, so it is dropped rather than copied.
fn bgra_to_rgb(bgra: &[u8], width: u32, height: u32) -> RgbImage {
    let mut rgb = Vec::with_capacity(bgra.len() / 4 * 3);
    for &[blue, green, red, _] in bgra.as_chunks::<4>().0 {
        rgb.extend_from_slice(&[red, green, blue]);
    }
    RgbImage::from_raw(width, height, rgb).expect("buffer holds width * height RGB pixels")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn swaps_blue_and_red_and_drops_alpha() {
        let image = bgra_to_rgb(&[10, 20, 30, 0, 1, 2, 3, 0], 2, 1);
        assert_eq!(image.into_raw(), vec![30, 20, 10, 3, 2, 1]);
    }
}
