use image::{codecs::jpeg::JpegEncoder, DynamicImage, ImageDecoder, ImageReader};
use sha2::{Digest, Sha256};
use std::{fs, io, path::Path};
use tauri::{AppHandle, Manager, State};
use tokio::sync::Semaphore;

#[tauri::command]
pub async fn get_thumbnail(
    app: AppHandle,
    workers: State<'_, Semaphore>,
    path: String,
    modified: u64,
) -> Result<String, String> {
    let source = Path::new(&path);
    if !source.is_absolute() || !super::is_image(source) {
        return Err("Expected an absolute image path".into());
    }
    let cache = app
        .path()
        .app_cache_dir()
        .map_err(|err| err.to_string())?
        .join("thumbs");
    let mut hash = Sha256::new();
    hash.update(b"jpeg-480x720-v1");
    hash.update(path.as_bytes());
    hash.update(modified.to_le_bytes());
    let target = cache.join(format!("{}.jpg", hex::encode(hash.finalize())));

    let _permit = workers.acquire().await.map_err(|err| err.to_string())?;
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        if !target.is_file() {
            create_thumbnail(Path::new(&path), &cache, &target).map_err(|err| err.to_string())?;
        }
        Ok(target.to_string_lossy().into_owned())
    })
    .await
    .map_err(|err| err.to_string())?
}

fn create_thumbnail(
    source: &Path,
    cache: &Path,
    target: &Path,
) -> Result<(), Box<dyn std::error::Error>> {
    let mut decoder = ImageReader::open(source)?
        .with_guessed_format()?
        .into_decoder()?;
    let orientation = decoder.orientation()?;
    let mut original = DynamicImage::from_decoder(decoder)?;
    original.apply_orientation(orientation);
    let mut thumbnail = if original.width() > 480 || original.height() > 720 {
        original.thumbnail(480, 720)
    } else {
        original
    };
    if thumbnail.color().has_alpha() {
        let rgba = thumbnail.into_rgba8();
        let rgb =
            image::RgbImage::from_fn(rgba.width(), rgba.height(), |x, y| {
                let [red, green, blue, alpha] = rgba.get_pixel(x, y).0;
                let alpha = u16::from(alpha);
                image::Rgb([red, green, blue].map(|channel| {
                    ((u16::from(channel) * alpha + 244 * (255 - alpha)) / 255) as u8
                }))
            });
        thumbnail = DynamicImage::ImageRgb8(rgb);
    }

    fs::create_dir_all(cache)?;
    let mut temp = tempfile::NamedTempFile::new_in(cache)?;
    JpegEncoder::new_with_quality(temp.as_file_mut(), 74).encode_image(&thumbnail)?;
    match temp.persist_noclobber(target) {
        Ok(_) => Ok(()),
        Err(error) if error.error.kind() == io::ErrorKind::AlreadyExists => Ok(()),
        Err(error) => Err(error.error.into()),
    }
}
