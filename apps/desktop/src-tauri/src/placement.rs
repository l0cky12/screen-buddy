//! Moves, stacks and hides our windows around the app the student is using,
//! without activating them or changing the order of anyone else's windows.

pub use platform::{conceal, cover, raise, reveal, uncover};

/// Win32 calls instead of Tauri's `show`, `hide` and `set_always_on_top`: those
/// activate the window and skip the call when their own record says nothing
/// changed, so they can't put the pill back above the overlay.
#[cfg(windows)]
mod platform {
    use tauri::WebviewWindow;
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, RECT};
    use windows::Win32::Graphics::Dwm::{
        DwmFlush, DwmSetWindowAttribute, DWMWA_TRANSITIONS_FORCEDISABLED,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowLongW, GetWindowRect, SetWindowPos, GWL_EXSTYLE, HWND_TOPMOST,
        SET_WINDOW_POS_FLAGS, SWP_HIDEWINDOW, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER,
        SWP_SHOWWINDOW, WS_EX_TRANSPARENT,
    };

    use crate::error::AppError;
    use crate::monitor::MonitorGeometry;

    fn set(hwnd: HWND, flags: SET_WINDOW_POS_FLAGS) -> Result<(), AppError> {
        // SAFETY: `hwnd` belongs to a live Tauri window; a stale one returns an error.
        unsafe { SetWindowPos(hwnd, Some(HWND_TOPMOST), 0, 0, 0, 0, flags) }
            .map_err(|error| AppError::TaskFailed(error.message()))
    }

    const IN_PLACE: SET_WINDOW_POS_FLAGS =
        SET_WINDOW_POS_FLAGS(SWP_NOMOVE.0 | SWP_NOSIZE.0 | SWP_NOACTIVATE.0);

    /// A closing window normally fades out, and the fade would end up in the screenshot.
    fn set_animated(hwnd: HWND, animated: bool) {
        let disabled = BOOL::from(!animated);
        // SAFETY: the attribute takes a BOOL. Failure only leaves the fade in place.
        let _ = unsafe {
            DwmSetWindowAttribute(
                hwnd,
                DWMWA_TRANSITIONS_FORCEDISABLED,
                (&raw const disabled).cast(),
                size_of::<BOOL>() as u32,
            )
        };
    }

    /// Takes a window off the screen for a capture. Pair with [`reveal`].
    pub fn conceal(window: &WebviewWindow) -> Result<(), AppError> {
        let hwnd = window.hwnd()?;
        set_animated(hwnd, false);
        set(hwnd, IN_PLACE | SWP_NOZORDER | SWP_HIDEWINDOW)?;
        // SAFETY: no arguments. Waits until the change reaches the screen.
        let _ = unsafe { DwmFlush() };
        Ok(())
    }

    /// Puts a concealed window back where it was, in the same stacking order.
    pub fn reveal(window: &WebviewWindow) -> Result<(), AppError> {
        let hwnd = window.hwnd()?;
        set(hwnd, IN_PLACE | SWP_NOZORDER | SWP_SHOWWINDOW)?;
        set_animated(hwnd, true);
        Ok(())
    }

    /// Puts an always-on-top window above the other always-on-top windows.
    pub fn raise(window: &WebviewWindow) -> Result<(), AppError> {
        set(window.hwnd()?, IN_PLACE)
    }

    /// Shows `overlay` over exactly the pixels of `display`.
    pub fn cover(overlay: &WebviewWindow, display: &MonitorGeometry) -> Result<(), AppError> {
        let hwnd = overlay.hwnd()?;
        // SAFETY: reads a style flag of a live window.
        let style = unsafe { GetWindowLongW(hwnd, GWL_EXSTYLE) } as u32;
        // A full-screen window must never trap input. Refuse to show one that would.
        if style & WS_EX_TRANSPARENT.0 == 0 {
            return Err(AppError::OverlayMisplaced);
        }
        let (x, y) = (display.position.x, display.position.y);
        let (width, height) = (display.size.width as i32, display.size.height as i32);
        // Crossing onto a monitor with another scale makes Windows resize the
        // window after the move, so place it again until the rectangle holds.
        for _ in 0..3 {
            let mut placed = RECT::default();
            // SAFETY: `placed` is a valid RECT and `hwnd` a live window.
            unsafe {
                SetWindowPos(
                    hwnd,
                    Some(HWND_TOPMOST),
                    x,
                    y,
                    width,
                    height,
                    SWP_NOACTIVATE | SWP_SHOWWINDOW,
                )
                .and_then(|()| GetWindowRect(hwnd, &mut placed))
                .map_err(|error| AppError::TaskFailed(error.message()))?;
            }
            if (placed.left, placed.top, placed.right, placed.bottom)
                == (x, y, x + width, y + height)
            {
                return Ok(());
            }
        }
        uncover(overlay)?;
        Err(AppError::OverlayMisplaced)
    }

    pub fn uncover(overlay: &WebviewWindow) -> Result<(), AppError> {
        set(overlay.hwnd()?, IN_PLACE | SWP_NOZORDER | SWP_HIDEWINDOW)
    }
}

#[cfg(not(windows))]
mod platform {
    use tauri::WebviewWindow;

    use crate::error::AppError;
    use crate::monitor::MonitorGeometry;

    pub fn conceal(window: &WebviewWindow) -> Result<(), AppError> {
        Ok(window.hide()?)
    }

    pub fn reveal(window: &WebviewWindow) -> Result<(), AppError> {
        Ok(window.show()?)
    }

    pub fn raise(window: &WebviewWindow) -> Result<(), AppError> {
        Ok(window.set_always_on_top(true)?)
    }

    pub fn cover(overlay: &WebviewWindow, display: &MonitorGeometry) -> Result<(), AppError> {
        overlay.set_position(display.position)?;
        overlay.set_size(display.size)?;
        overlay.set_always_on_top(true)?;
        overlay.show()?;
        // On Linux, tao needs the realized GDK window before setting its input shape.
        if let Err(error) = overlay.set_ignore_cursor_events(true) {
            // A full-screen window must never trap input if click-through fails.
            overlay.hide()?;
            return Err(error.into());
        }
        Ok(())
    }

    pub fn uncover(overlay: &WebviewWindow) -> Result<(), AppError> {
        Ok(overlay.hide()?)
    }
}
