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

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct SplashArtwork {
    source: String,
    edition: &'static str,
}

#[tauri::command]
fn prepare_signature_splash(app: tauri::AppHandle) -> Result<SplashArtwork, String> {
    use tauri::Manager;
    use std::time::{SystemTime, UNIX_EPOCH};
    let main = app.get_webview_window("main").ok_or("Main window is unavailable")?;
    let splash = app.get_webview_window("signature-splash").ok_or("Splash window is unavailable")?;
    let monitor = main.current_monitor().ok().flatten()
        .or_else(|| app.primary_monitor().ok().flatten())
        .ok_or("No display monitor is available")?;
    let area = monitor.work_area();
    let scale = monitor.scale_factor();
    let width = (800.0 * scale).round() as u32;
    let height = (450.0 * scale).round() as u32;
    if width > area.size.width || height > area.size.height {
        let fit = (area.size.width as f64 / width as f64).min(area.size.height as f64 / height as f64);
        splash.set_size(tauri::Size::Physical(tauri::PhysicalSize::new(
            (width as f64 * fit).round() as u32, (height as f64 * fit).round() as u32,
        ))).map_err(|error| error.to_string())?;
    }
    splash.set_position(tauri::Position::Physical(tauri::PhysicalPosition::new(
        area.position.x + (area.size.width as i32 - width.min(area.size.width) as i32) / 2,
        area.position.y + (area.size.height as i32 - height.min(area.size.height) as i32) / 2,
    ))).map_err(|error| error.to_string())?;
    static LAST_ARTWORK: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(usize::MAX);
    let mut index = (SystemTime::now().duration_since(UNIX_EPOCH).map_err(|error| error.to_string())?.as_nanos() % 3) as usize;
    let previous = LAST_ARTWORK.load(std::sync::atomic::Ordering::Relaxed);
    if index == previous { index = (index + 1) % 3; }
    LAST_ARTWORK.store(index, std::sync::atomic::Ordering::Relaxed);
    let names = ["01-form.webp", "02-motion.webp", "03-sculpture.webp"];
    let editions = ["FORM", "MOTION", "SCULPTURE"];
    Ok(SplashArtwork { source: names[index].into(), edition: editions[index] })
}

#[tauri::command]
fn store_signature_splash_preference(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    use tauri::Manager;
    let path = app.path().app_config_dir().map_err(|error| error.to_string())?;
    fs::create_dir_all(&path).map_err(|error| error.to_string())?;
    fs::write(path.join("visual-splash.enabled"), enabled.to_string()).map_err(|error| error.to_string())
}

#[derive(Default)]
struct StartupState {
    handoff: std::sync::Mutex<StartupHandoff>,
    splash_resolved: tokio::sync::Notify,
}

#[derive(Default)]
struct StartupHandoff {
    splash_pending: bool,
    workspace_ready: bool,
    finishing: bool,
    artwork_shown_at: Option<std::time::Instant>,
}

#[tauri::command]
async fn finish_startup(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    use tauri::Manager;
    let main = app.get_webview_window("main").ok_or("Main window is unavailable")?;
    let state = app.state::<StartupState>();
    let pending = {
        let mut handoff = state.handoff.lock().map_err(|error| error.to_string())?;
        if handoff.workspace_ready {
            return Ok(());
        }
        handoff.workspace_ready = true;
        handoff.splash_pending
    };
    if pending {
        let _ = tokio::time::timeout(
            std::time::Duration::from_secs(5),
            state.splash_resolved.notified(),
        ).await;
    }
    let shown_at = {
        let mut handoff = state.handoff.lock().map_err(|error| error.to_string())?;
        handoff.splash_pending = false;
        handoff.finishing = true;
        handoff.artwork_shown_at
    };
    if let Some(shown_at) = shown_at {
        let remaining = std::time::Duration::from_millis(2000).saturating_sub(shown_at.elapsed());
        if !remaining.is_zero() {
            tokio::time::sleep(remaining).await;
        }
    }
    main.show().map_err(|error| error.to_string())?;
    if let Some(splash) = app.get_webview_window("signature-splash") {
        let _ = splash.destroy();
    }
    let _ = main.set_focus();
    store_signature_splash_preference(app, enabled)
}

#[tauri::command]
fn show_startup_splash(
    window: tauri::WebviewWindow,
    state: tauri::State<StartupState>,
    artwork_ready: bool,
) -> Result<(), String> {
    if window.label() != "signature-splash" {
        return Err("Only the Signature Splash window can report artwork readiness".into());
    }
    let mut handoff = state.handoff.lock().map_err(|error| error.to_string())?;
    if handoff.finishing || !handoff.splash_pending {
        return Ok(());
    }
    let shown = window.show();
    if shown.is_ok() && artwork_ready {
        handoff.artwork_shown_at = Some(std::time::Instant::now());
    }
    handoff.splash_pending = false;
    state.splash_resolved.notify_one();
    shown.map_err(|error| error.to_string())
}

fn main() {
    let workers = std::thread::available_parallelism().map_or(1, |count| count.get().min(4));
    tauri::Builder::default()
        .manage(StartupState::default())
        .manage(tokio::sync::Semaphore::new(workers))
        .setup(|app| {
            use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
            clipping::setup(app)?;
            let enabled = std::fs::read_to_string(app.path().app_config_dir()?.join("visual-splash.enabled"))
                    .map_or(true, |value| value.trim() != "false");
            if enabled {
                app.state::<StartupState>().handoff.lock()
                    .map_err(|error| error.to_string())?.splash_pending = true;
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    let result = (|| -> tauri::Result<_> {
                        let main = handle.get_webview_window("main").ok_or(tauri::Error::WindowNotFound)?;
                        let monitor = main.current_monitor()?.or(handle.primary_monitor()?)
                            .ok_or(tauri::Error::FailedToReceiveMessage)?;
                        let area = monitor.work_area();
                        let scale = monitor.scale_factor();
                        let width = (800.0 * scale).round() as u32;
                        let height = (450.0 * scale).round() as u32;
                        let fit = (area.size.width as f64 / width as f64).min(area.size.height as f64 / height as f64).min(1.0);
                        let fitted_width = (width as f64 * fit).round() as u32;
                        let fitted_height = (height as f64 * fit).round() as u32;
                        let splash = WebviewWindowBuilder::new(&handle, "signature-splash", WebviewUrl::App("splash.html".into()))
                            .title("")
                            .inner_size(fitted_width as f64 / scale, fitted_height as f64 / scale)
                            .position(
                                (area.position.x as f64 + (area.size.width as f64 - fitted_width as f64) / 2.0) / scale,
                                (area.position.y as f64 + (area.size.height as f64 - fitted_height as f64) / 2.0) / scale,
                            )
                            .decorations(false).resizable(false).maximizable(false).minimizable(false).closable(false)
                            .always_on_top(true).skip_taskbar(true).focused(false).visible(false)
                            .build()?;
                        let discard = handle.state::<StartupState>().handoff.lock()
                            .map(|handoff| handoff.finishing && handoff.artwork_shown_at.is_none())
                            .unwrap_or(true);
                        if discard {
                            let _ = splash.destroy();
                        }
                        Ok(splash)
                    })();
                    if let Err(error) = result {
                        eprintln!("Could not create Signature Splash: {error}");
                        let state = handle.state::<StartupState>();
                        if let Ok(mut handoff) = state.handoff.lock() {
                            handoff.splash_pending = false;
                            state.splash_resolved.notify_one();
                        };
                    }
                });
            }
            Ok(())
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            clipping::save_image_bytes_to_folder,
            clipping::download_image_to_folder,
            clipping::sync_clip_targets,
            clipping::read_project_clip,
            scan_image_folder,
            move_files_to_trash,
            launch_image_path,
            prepare_signature_splash,
            finish_startup,
            show_startup_splash,
            store_signature_splash_preference,
            thumbnails::get_thumbnail
        ])
        .run(tauri::generate_context!())
        .expect("failed to run SketchBox Viewer");
}
