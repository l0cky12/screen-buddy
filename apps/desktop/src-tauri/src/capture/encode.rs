use std::io::Cursor;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use image::codecs::jpeg::JpegEncoder;
use image::imageops::{self, FilterType};
use image::RgbImage;

use super::{CaptureError, CapturedScreen};

/// Longest edge of the returned image. Enough to read UI text, small enough to
/// upload; the frontend may shrink it further.
pub const MAX_EDGE: u32 = 1920;
const JPEG_QUALITY: u8 = 85;

/// Dimensions after scaling the longest edge down to `max_edge`, never up.
pub fn scaled_dimensions(width: u32, height: u32, max_edge: u32) -> (u32, u32) {
    let longest = width.max(height);
    if longest <= max_edge {
        return (width, height);
    }
    let scale = f64::from(max_edge) / f64::from(longest);
    let scaled = |edge: u32| ((f64::from(edge) * scale).round() as u32).max(1);
    (scaled(width), scaled(height))
}

pub fn encode_for_analysis(image: RgbImage) -> Result<CapturedScreen, CaptureError> {
    let (target_width, target_height) = scaled_dimensions(image.width(), image.height(), MAX_EDGE);
    let image = if (target_width, target_height) == image.dimensions() {
        image
    } else {
        imageops::resize(&image, target_width, target_height, FilterType::Triangle)
    };

    let mut jpeg = Cursor::new(Vec::new());
    JpegEncoder::new_with_quality(&mut jpeg, JPEG_QUALITY).encode_image(&image)?;

    Ok(CapturedScreen {
        data_url: format!(
            "data:image/jpeg;base64,{}",
            STANDARD.encode(jpeg.into_inner())
        ),
        width: image.width(),
        height: image.height(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_small_images_unscaled() {
        assert_eq!(scaled_dimensions(1280, 720, MAX_EDGE), (1280, 720));
    }

    #[test]
    fn scales_the_longest_edge_and_keeps_the_aspect_ratio() {
        assert_eq!(scaled_dimensions(3840, 2160, MAX_EDGE), (1920, 1080));
        assert_eq!(scaled_dimensions(2160, 3840, MAX_EDGE), (1080, 1920));
    }

    #[test]
    fn never_collapses_an_edge_to_zero() {
        assert_eq!(scaled_dimensions(100_000, 10, MAX_EDGE), (1920, 1));
    }

    #[test]
    fn returns_a_jpeg_data_url_with_the_encoded_dimensions() {
        let image = RgbImage::from_pixel(3000, 1000, image::Rgb([200, 30, 90]));
        let captured = encode_for_analysis(image).unwrap();
        assert_eq!((captured.width, captured.height), (1920, 640));

        let payload = captured
            .data_url
            .strip_prefix("data:image/jpeg;base64,")
            .unwrap();
        let bytes = STANDARD.decode(payload).unwrap();
        let decoded =
            image::load_from_memory_with_format(&bytes, image::ImageFormat::Jpeg).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (1920, 640));
    }

    #[test]
    fn serializes_with_camel_case_keys() {
        let value = serde_json::to_value(CapturedScreen {
            data_url: "data:image/jpeg;base64,AA==".into(),
            width: 2,
            height: 1,
        })
        .unwrap();
        assert_eq!(
            value,
            serde_json::json!({ "dataUrl": "data:image/jpeg;base64,AA==", "width": 2, "height": 1 })
        );
    }
}
