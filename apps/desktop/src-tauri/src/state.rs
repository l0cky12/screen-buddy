use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};

use tauri::PhysicalPosition;

use crate::error::AppError;
use crate::monitor::MonitorGeometry;

/// Where the pill sat before and after expanding, so collapsing can put it back.
#[derive(Default)]
pub struct PanelAnchor {
    pub collapsed_origin: Option<PhysicalPosition<i32>>,
    pub expanded_origin: Option<PhysicalPosition<i32>>,
}

#[derive(Default)]
pub struct AppState {
    capturing: AtomicBool,
    captured_monitor: Mutex<Option<MonitorGeometry>>,
    panel: Mutex<PanelAnchor>,
}

/// Held for the duration of a capture; releases the busy flag when dropped.
pub struct CaptureGuard<'a>(&'a AtomicBool);

impl Drop for CaptureGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    // The guarded data is plain geometry, so a poisoned lock is still usable.
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

impl AppState {
    pub fn begin_capture(&self) -> Result<CaptureGuard<'_>, AppError> {
        self.capturing
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map_err(|_| AppError::CaptureBusy)?;
        Ok(CaptureGuard(&self.capturing))
    }

    /// Monitor of the most recent successful capture; annotations are drawn over it.
    pub fn captured_monitor(&self) -> Option<MonitorGeometry> {
        *lock(&self.captured_monitor)
    }

    pub fn set_captured_monitor(&self, geometry: MonitorGeometry) {
        *lock(&self.captured_monitor) = Some(geometry);
    }

    pub fn panel(&self) -> MutexGuard<'_, PanelAnchor> {
        lock(&self.panel)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_one_capture_runs_at_a_time() {
        let state = AppState::default();
        let guard = state.begin_capture().unwrap();
        assert!(matches!(state.begin_capture(), Err(AppError::CaptureBusy)));
        drop(guard);
        assert!(state.begin_capture().is_ok());
    }
}
