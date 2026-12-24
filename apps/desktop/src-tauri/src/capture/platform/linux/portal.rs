//! Keep the request and its directed Response signal on the same session bus
//! connection. The portal may prompt the user before returning the file URI.

use std::path::PathBuf;
use std::time::Duration;

use ashpd::desktop::screenshot::Screenshot;
use image::RgbImage;

use super::{crop_to_monitor, tools};
use crate::monitor::MonitorGeometry;

fn file_path(uri: &str) -> Result<PathBuf, String> {
    tauri::Url::parse(uri)
        .ok()
        .filter(|url| url.scheme() == "file" && url.host_str().is_none())
        .and_then(|url| url.to_file_path().ok())
        .ok_or_else(|| "the portal returned no local screenshot".to_owned())
}

pub fn capture(geometry: &MonitorGeometry) -> Result<RgbImage, String> {
    // Platform capture runs on the native host's blocking thread pool.
    let response = tauri::async_runtime::block_on(async {
        tokio::time::timeout(
            Duration::from_secs(30),
            Screenshot::request().interactive(false).send(),
        )
        .await
    })
    .map_err(|_| "the screenshot portal timed out".to_owned())?
    .and_then(|request| request.response())
    .map_err(|error| format!("the screenshot portal could not capture the screen: {error}"))?;

    let path = file_path(response.uri().as_str())?;
    let image = tools::read_png(&path)?;
    // This file was created by the portal for this one capture.
    let _ = std::fs::remove_file(path);
    Ok(crop_to_monitor(image, geometry))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_the_screenshot_uri() {
        assert_eq!(
            file_path("file:///home/me/Pictures/Screen%20shot.png").unwrap(),
            PathBuf::from("/home/me/Pictures/Screen shot.png")
        );
    }

    #[test]
    fn rejects_remote_and_relative_uris() {
        for input in [
            "file://server/share/screen.png",
            "https://example.org/a.png",
            "a.png",
        ] {
            assert!(file_path(input).is_err());
        }
    }
}
