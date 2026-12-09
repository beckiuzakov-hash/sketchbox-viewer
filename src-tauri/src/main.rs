#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod clipping;
mod thumbnails;

use serde::Serialize;
use std::{ffi::OsStr, fs, path::Path, time::UNIX_EPOCH};
use walkdir::WalkDir;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ImageFile {
    name: String,
    path: String,
    size: u64,
    modified_at: Option<u64>,
}

#[derive(Serialize)]
struct ImageFolder {
    name: String,
    path: String,
    depth: usize,
    files: Vec<ImageFile>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FolderScan {
    folders: Vec<ImageFolder>,
    selected_path: Option<String>,
}

fn is_image(path: &Path) -> bool {
    path.extension().and_then(OsStr::to_str).is_some_and(|ext| {
        matches!(
            ext.to_ascii_lowercase().as_str(),
            "jpg" | "jpeg" | "png" | "webp" | "gif"
        )
    })
}

fn path_name(path: &Path) -> String {
    path.file_name()
        .unwrap_or(path.as_os_str())
        .to_string_lossy()
        .into_owned()
}

fn scan(path: &Path) -> Result<FolderScan, String> {
    let path = std::path::absolute(path).map_err(|err| err.to_string())?;
    let metadata = fs::metadata(&path).map_err(|err| err.to_string())?;
    let (root, selected_path) = if metadata.is_dir() {
        (path.as_path(), None)
    } else if metadata.is_file() && is_image(&path) {
        (
            path.parent().ok_or("Image has no parent folder")?,
            Some(path.to_string_lossy().into_owned()),
        )
    } else {
        return Err("Expected a folder or supported image".into());
    };

    // Surface errors on the selected root and skip unreadable descendants.
    fs::read_dir(root).map_err(|err| err.to_string())?;
    let mut folders: Vec<ImageFolder> = Vec::new();
    let mut ancestors = Vec::new();
    let mut entries = WalkDir::new(root)
        .follow_links(false)
        .sort_by_file_name()
        .into_iter();
    while let Some(entry) = entries.next() {
        let Ok(entry) = entry else { continue };
        let depth = entry.depth();
        let entry_path = entry.path();
        if entry.file_type().is_dir() {
            #[cfg(windows)]
            if depth > 0 {
                use std::os::windows::fs::MetadataExt;
                const REPARSE_POINT: u32 = 0x400;
                if entry
                    .metadata()
                    .is_ok_and(|info| info.file_attributes() & REPARSE_POINT != 0)
                {
                    entries.skip_current_dir();
                    continue;
                }
            }
            ancestors.truncate(depth);
            ancestors.push(folders.len());
            folders.push(ImageFolder {
                name: path_name(entry_path),
                path: entry_path.to_string_lossy().into_owned(),
                depth,
                files: Vec::new(),
            });
        } else if entry.file_type().is_file() && is_image(entry_path) {
            let Some(&parent) = depth.checked_sub(1).and_then(|index| ancestors.get(index)) else {
                continue;
            };
            let Ok(info) = entry.metadata() else { continue };
            folders[parent].files.push(ImageFile {
                name: path_name(entry_path),
                path: entry_path.to_string_lossy().into_owned(),
                size: info.len(),
                modified_at: info
                    .modified()
                    .ok()
                    .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                    .map(|elapsed| elapsed.as_millis() as u64),
            });
        }
    }
    if folders.is_empty() {
        return Err("The selected folder is no longer available".into());
    }
    Ok(FolderScan {
        folders,
        selected_path,
    })
}

#[tauri::command]
async fn scan_image_folder(path: String) -> Result<FolderScan, String> {
    tauri::async_runtime::spawn_blocking(move || scan(Path::new(&path)))
        .await
        .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn move_files_to_trash(paths: Vec<String>) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut deleted = Vec::new();
        for input in paths {
            let path = Path::new(&input);
            if !path.is_absolute() || !is_image(path) {
                continue;
            }
            let Ok(metadata) = fs::symlink_metadata(path) else {
                continue;
            };
            if !metadata.is_file() || metadata.file_type().is_symlink() {
                continue;
            }
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
                if metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
                    continue;
                }
            }
            let valid_image = image::ImageReader::open(path)
                .and_then(image::ImageReader::with_guessed_format)
                .ok()
                .and_then(|reader| reader.into_dimensions().ok())
                .is_some_and(|(width, height)| width > 0 && height > 0);
            if !valid_image {
                continue;
            }
            if trash::delete(path).is_ok() {
                deleted.push(input);
            }
        }
        Ok(deleted)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
fn launch_image_path() -> Option<String> {
    std::env::args_os()
        .skip(1)
        .find(|arg| {
            let path = Path::new(arg);
            is_image(path) && path.is_file()
        })
        .map(|arg| arg.to_string_lossy().into_owned())
}

fn main() {
    let workers = std::thread::available_parallelism().map_or(1, |count| count.get().min(4));
    tauri::Builder::default()
        .manage(tokio::sync::Semaphore::new(workers))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(clipping::setup)
        .invoke_handler(tauri::generate_handler![
            clipping::save_image_bytes_to_folder,
            clipping::download_image_to_folder,
            clipping::sync_clip_targets,
            clipping::read_project_clip,
            scan_image_folder,
            move_files_to_trash,
            launch_image_path,
            thumbnails::get_thumbnail
        ])
        .run(tauri::generate_context!())
        .expect("failed to run SketchBox Viewer");
}
