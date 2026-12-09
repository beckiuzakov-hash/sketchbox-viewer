use base64::{engine::general_purpose::STANDARD, Engine};
use http_body_util::{BodyExt, Full, Limited};
use hyper::{
    body::{Bytes, Incoming},
    header,
    server::conn::http1,
    service::service_fn,
    Method, Request, Response, StatusCode,
};
use hyper_util::rt::TokioIo;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    convert::Infallible,
    fs,
    io::{Cursor, Write},
    net::{IpAddr, Ipv4Addr},
    path::{Path, PathBuf},
    sync::{Arc, RwLock},
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, State};

const ADDRESS: &str = "127.0.0.1:47821";
const MAX_IMAGE: usize = 24 * 1024 * 1024;
const MAX_JSON: usize = MAX_IMAGE.div_ceil(3) * 4 + 16 * 1024;
const FILE_ADDED: &str = "sketchbox://file-added";

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NamedTarget {
    id: String,
    name: String,
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Targets {
    active_folder: Option<String>,
    active_project: Option<String>,
    #[serde(skip_serializing)]
    active_board: Option<String>,
    projects: Vec<NamedTarget>,
    recent_folders: Vec<NamedTarget>,
}

#[derive(Clone)]
pub struct ClipState {
    project_root: PathBuf,
    targets: Arc<RwLock<Targets>>,
}

struct Destination {
    folder: PathBuf,
    target: String,
    project_id: Option<String>,
    board_id: Option<String>,
}

impl ClipState {
    fn destination(&self, target: Option<&str>) -> Result<Destination, String> {
        let targets = self.targets.read().map_err(|e| e.to_string())?;
        let target = target
            .or(targets.active_folder.as_deref())
            .or(targets.active_project.as_deref())
            .ok_or("No active destination")?;
        if let Some(id) = target.strip_prefix("project:") {
            if !valid_project_id(id) || !targets.projects.iter().any(|item| item.id == target) {
                return Err("Unknown project".into());
            }
            return Ok(Destination {
                folder: self.project_root.join(id),
                target: target.to_owned(),
                project_id: Some(id.to_owned()),
                board_id: (targets.active_project.as_deref() == Some(target))
                    .then(|| targets.active_board.clone())
                    .flatten(),
            });
        }
        if targets.active_folder.as_deref() != Some(target)
            && !targets.recent_folders.iter().any(|item| item.id == target)
        {
            return Err("Unknown folder".into());
        }
        Ok(Destination {
            folder: PathBuf::from(target),
            target: target.to_owned(),
            project_id: None,
            board_id: None,
        })
    }
}

fn valid_project_id(id: &str) -> bool {
    id.len() == 36
        && id
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() || byte == b'-')
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FileAdded {
    target: String,
    path: String,
    name: String,
    project_id: Option<String>,
    board_id: Option<String>,
    modified_at: u64,
}

fn image_extension(bytes: &[u8]) -> Result<&'static str, String> {
    if bytes.len() > MAX_IMAGE {
        return Err("Image exceeds the size limit".into());
    }
    let format = image::guess_format(bytes).map_err(|_| "Unsupported image format")?;
    let extension = match format {
        image::ImageFormat::Jpeg => "jpg",
        image::ImageFormat::Png => "png",
        image::ImageFormat::WebP => "webp",
        image::ImageFormat::Gif => "gif",
        _ => return Err("Unsupported image format".into()),
    };
    let (width, height) = image::ImageReader::with_format(Cursor::new(bytes), format)
        .into_dimensions()
        .map_err(|_| "Invalid image")?;
    if width == 0 || height == 0 || u64::from(width) * u64::from(height) > 100_000_000 {
        return Err("Unsupported image dimensions".into());
    }
    Ok(extension)
}

fn file_stem(name: &str) -> String {
    let basename = name.rsplit(['/', '\\']).next().unwrap_or_default();
    let stem = basename.rsplit_once('.').map_or(basename, |(stem, _)| stem);
    let safe: String = stem
        .chars()
        .take(100)
        .map(|c| {
            if c.is_control() || "<>:\"/\\|?*".contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect();
    let safe = safe.trim_matches([' ', '.']);
    let device = safe
        .split('.')
        .next()
        .unwrap_or_default()
        .to_ascii_uppercase();
    if safe.is_empty() {
        "image".into()
    } else if matches!(
        device.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) || device.starts_with("COM")
        || device.starts_with("LPT")
    {
        format!("_{safe}")
    } else {
        safe.to_owned()
    }
}

async fn save(
    app: AppHandle,
    destination: Destination,
    name: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    let event = tauri::async_runtime::spawn_blocking(move || {
        let extension = image_extension(&bytes)?;
        if destination.project_id.is_some() {
            fs::create_dir_all(&destination.folder).map_err(|e| e.to_string())?;
        }
        let folder = destination
            .folder
            .canonicalize()
            .map_err(|e| e.to_string())?;
        let stem = file_stem(&name);
        let mut temp = tempfile::NamedTempFile::new_in(&folder).map_err(|e| e.to_string())?;
        temp.write_all(&bytes).map_err(|e| e.to_string())?;

        for number in 1..=10000 {
            let name = if number == 1 {
                format!("{stem}.{extension}")
            } else {
                format!("{stem} ({number}).{extension}")
            };
            let path = folder.join(&name);
            match temp.persist_noclobber(&path) {
                Ok(file) => {
                    let modified_at = file
                        .metadata()
                        .and_then(|meta| meta.modified())
                        .ok()
                        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                        .map_or(0, |duration| duration.as_millis() as u64);
                    return Ok(FileAdded {
                        target: destination.target,
                        path: destination
                            .folder
                            .join(&name)
                            .to_string_lossy()
                            .into_owned(),
                        name,
                        project_id: destination.project_id,
                        board_id: destination.board_id,
                        modified_at,
                    });
                }
                Err(error) if error.error.kind() == std::io::ErrorKind::AlreadyExists => {
                    temp = error.file
                }
                Err(error) => return Err(error.error.to_string()),
            }
        }
        Err("Could not allocate a unique filename".into())
    })
    .await
    .map_err(|e| e.to_string())??;
    let _ = app.emit(FILE_ADDED, &event);
    Ok(event.path)
}

fn decode_base64(encoded: &str) -> Result<Vec<u8>, String> {
    if encoded.len() > MAX_IMAGE.div_ceil(3) * 4 {
        return Err("Image exceeds the size limit".into());
    }
    STANDARD
        .decode(encoded)
        .map_err(|_| "Invalid base64 image".into())
}

fn public_ipv4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !ip.is_private()
        && !ip.is_loopback()
        && !ip.is_link_local()
        && !ip.is_documentation()
        && a != 0
        && a < 224
        && !(a == 100 && (64..=127).contains(&b))
        && !(a == 198 && (b == 18 || b == 19))
        && !(a == 192 && b == 0 && (c == 0 || c == 192))
}

fn public_address(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => public_ipv4(ip),
        IpAddr::V6(ip) => {
            let [a, b, ..] = ip.segments();
            (a & 0xe000) == 0x2000 && a != 0x2002 && !(a == 0x2001 && (b < 0x0200 || b == 0x0db8))
        }
    }
}

async fn fetch_image(input: &str) -> Result<(Vec<u8>, String), String> {
    if let Some(data) = input.strip_prefix("data:image/") {
        let (_, encoded) = data
            .split_once(";base64,")
            .ok_or("Expected a base64 image data URL")?;
        return Ok((decode_base64(encoded)?, "image".into()));
    }

    let mut url = reqwest::Url::parse(input).map_err(|_| "Invalid image URL")?;
    for _ in 0..5 {
        if !matches!(url.scheme(), "http" | "https")
            || !url.username().is_empty()
            || url.password().is_some()
        {
            return Err("Expected an HTTP image URL".into());
        }
        let host = url
            .host_str()
            .ok_or("Image URL has no host")?
            .trim_matches(['[', ']']);
        let port = url.port_or_known_default().ok_or("Image URL has no port")?;
        let addresses: Vec<_> = tokio::net::lookup_host((host, port))
            .await
            .map_err(|e| e.to_string())?
            .collect();
        if addresses.is_empty()
            || addresses
                .iter()
                .any(|address| !public_address(address.ip()))
        {
            return Err("Image URL must resolve to a public address".into());
        }
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .resolve_to_addrs(host, &addresses)
            .timeout(Duration::from_secs(15))
            .build()
            .map_err(|e| e.to_string())?;
        let mut response = client
            .get(url.clone())
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if response.status().is_redirection() {
            let location = response
                .headers()
                .get(header::LOCATION)
                .and_then(|value| value.to_str().ok())
                .ok_or("Image redirect has no location")?;
            url = url.join(location).map_err(|_| "Invalid redirect")?;
            continue;
        }
        let name = url
            .path_segments()
            .and_then(|mut segments| segments.next_back())
            .filter(|name| !name.is_empty())
            .unwrap_or("image")
            .to_owned();
        response = response.error_for_status().map_err(|e| e.to_string())?;
        if response
            .content_length()
            .is_some_and(|length| length > MAX_IMAGE as u64)
        {
            return Err("Image exceeds the size limit".into());
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
            if bytes.len() + chunk.len() > MAX_IMAGE {
                return Err("Image exceeds the size limit".into());
            }
            bytes.extend_from_slice(&chunk);
        }
        return Ok((bytes, name));
    }
    Err("Too many image redirects".into())
}

async fn download(url: &str) -> Result<(Vec<u8>, String), String> {
    tokio::time::timeout(Duration::from_secs(20), fetch_image(url))
        .await
        .map_err(|_| "Image download timed out".to_owned())?
}

#[tauri::command]
pub fn sync_clip_targets(state: State<'_, ClipState>, targets: Targets) -> Result<(), String> {
    *state.targets.write().map_err(|e| e.to_string())? = targets;
    Ok(())
}

#[tauri::command]
pub async fn save_image_bytes_to_folder(
    app: AppHandle,
    state: State<'_, ClipState>,
    folder_path: String,
    file_name: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    save(
        app,
        state.destination(Some(&folder_path))?,
        file_name,
        bytes,
    )
    .await
}

#[tauri::command]
pub async fn download_image_to_folder(
    app: AppHandle,
    state: State<'_, ClipState>,
    folder_path: String,
    image_url: String,
    suggested_name: Option<String>,
) -> Result<String, String> {
    let destination = state.destination(Some(&folder_path))?;
    let (bytes, name) = download(&image_url).await?;
    save(app, destination, suggested_name.unwrap_or(name), bytes).await
}

#[tauri::command]
pub async fn read_project_clip(
    state: State<'_, ClipState>,
    project_id: String,
    file_name: String,
) -> Result<tauri::ipc::Response, String> {
    let extension = Path::new(&file_name)
        .extension()
        .and_then(|ext| ext.to_str());
    if !valid_project_id(&project_id)
        || file_name.contains(':')
        || Path::new(&file_name)
            .file_name()
            .and_then(|name| name.to_str())
            != Some(&file_name)
        || !matches!(extension, Some("jpg" | "png" | "webp" | "gif"))
    {
        return Err("Invalid project clip".into());
    }
    let folder = state.project_root.join(project_id);
    tauri::async_runtime::spawn_blocking(move || {
        let path = folder.join(file_name);
        let metadata = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
        if !metadata.is_file() || metadata.len() > MAX_IMAGE as u64 {
            return Err("Invalid project clip".into());
        }
        let bytes = fs::read(path).map_err(|e| e.to_string())?;
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClipRequest {
    target_folder: Option<String>,
    image_url: Option<String>,
    file_name: Option<String>,
    bytes_base64: Option<String>,
}

async fn clip(app: AppHandle, state: &ClipState, request: ClipRequest) -> Result<String, String> {
    let destination = state.destination(request.target_folder.as_deref())?;
    let (bytes, name) = match request.bytes_base64 {
        Some(bytes) => (decode_base64(&bytes)?, "image".into()),
        None => download(request.image_url.as_deref().ok_or("Image is missing")?).await?,
    };
    save(app, destination, request.file_name.unwrap_or(name), bytes).await
}

fn reply(status: StatusCode, body: Value, origin: Option<&str>) -> Response<Full<Bytes>> {
    let mut response = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::VARY, "Origin");
    if let Some(origin) = origin {
        response = response
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin)
            .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, POST, OPTIONS")
            .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "Content-Type")
            .header("Access-Control-Allow-Private-Network", "true");
    }
    if status == StatusCode::NO_CONTENT {
        return response
            .body(Full::default())
            .expect("valid local response");
    }
    response
        .body(Full::new(Bytes::from(body.to_string())))
        .expect("valid local response")
}

async fn handle(
    app: AppHandle,
    state: ClipState,
    request: Request<Incoming>,
) -> Response<Full<Bytes>> {
    if request
        .headers()
        .get(header::HOST)
        .and_then(|value| value.to_str().ok())
        != Some(ADDRESS)
    {
        return reply(StatusCode::FORBIDDEN, json!({"ok": false}), None);
    }
    let origin = match request.headers().get(header::ORIGIN) {
        None => None,
        Some(value) => match value.to_str().ok().filter(|origin| {
            ["chrome-extension://", "moz-extension://"]
                .iter()
                .any(|prefix| {
                    origin.strip_prefix(prefix).is_some_and(|id| {
                        !id.is_empty() && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
                    })
                })
        }) {
            Some(origin) => Some(origin.to_owned()),
            None => return reply(StatusCode::FORBIDDEN, json!({"ok": false}), None),
        },
    };
    let origin = origin.as_deref();
    let response = match (request.method(), request.uri().path()) {
        (&Method::OPTIONS, "/api/health" | "/api/targets" | "/api/clip") => {
            return reply(StatusCode::NO_CONTENT, Value::Null, origin);
        }
        (&Method::GET, "/api/health") => json!({"ok": true, "app": "SketchBox Viewer"}),
        (&Method::GET, "/api/targets") => {
            let targets = state
                .targets
                .read()
                .map(|targets| json!(&*targets))
                .unwrap_or(Value::Null);
            targets
        }
        (&Method::POST, "/api/clip") => {
            let is_json = request
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|value| value.to_str().ok())
                .is_some_and(|value| {
                    value
                        .split(';')
                        .next()
                        .is_some_and(|mime| mime.trim().eq_ignore_ascii_case("application/json"))
                });
            if !is_json {
                return reply(
                    StatusCode::UNSUPPORTED_MEDIA_TYPE,
                    json!({"ok": false}),
                    origin,
                );
            }
            let body = match tokio::time::timeout(
                Duration::from_secs(10),
                Limited::new(request.into_body(), MAX_JSON).collect(),
            )
            .await
            {
                Ok(Ok(body)) => body.to_bytes(),
                _ => {
                    return reply(
                        StatusCode::BAD_REQUEST,
                        json!({"ok": false, "error": "Invalid or oversized request body"}),
                        origin,
                    )
                }
            };
            let result = match serde_json::from_slice(&body) {
                Ok(input) => clip(app, &state, input).await,
                Err(_) => Err("Invalid clip request".into()),
            };
            match result {
                Ok(path) => json!({"ok": true, "path": path}),
                Err(error) => {
                    return reply(
                        StatusCode::BAD_REQUEST,
                        json!({"ok": false, "error": error}),
                        origin,
                    )
                }
            }
        }
        _ => return reply(StatusCode::NOT_FOUND, json!({"ok": false}), origin),
    };
    reply(StatusCode::OK, response, origin)
}

pub fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    // Use the same TLS provider as the Tauri updater.
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    let state = ClipState {
        project_root: app.path().app_local_data_dir()?.join("project-clips"),
        targets: Arc::default(),
    };
    app.manage(state.clone());
    let app = app.handle().clone();
    tauri::async_runtime::spawn(async move {
        let listener = match tokio::net::TcpListener::bind(ADDRESS).await {
            Ok(listener) => listener,
            Err(error) => {
                eprintln!("Could not bind the SketchBox browser bridge: {error}");
                return;
            }
        };
        let capacity = Arc::new(tokio::sync::Semaphore::new(8));
        while let Ok((stream, _)) = listener.accept().await {
            let Ok(permit) = capacity.clone().try_acquire_owned() else {
                continue;
            };
            let app = app.clone();
            let state = state.clone();
            tauri::async_runtime::spawn(async move {
                let _permit = permit;
                let connection = http1::Builder::new().keep_alive(false).serve_connection(
                    TokioIo::new(stream),
                    service_fn(move |request| {
                        let app = app.clone();
                        let state = state.clone();
                        async move { Ok::<_, Infallible>(handle(app, state, request).await) }
                    }),
                );
                let _ = tokio::time::timeout(Duration::from_secs(35), connection).await;
            });
        }
    });
    Ok(())
}
