// flowdraw Tauri core: file storage (atomic writes, snapshot guard), workspace listing, one
// debounced file watcher with self-write suppression, native dialogs, app-data JSON store and
// single-instance handling. It never parses drawings: document semantics live in the renderer.
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::mpsc::RecvTimeoutError;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use notify::event::{ModifyKind, RenameMode};
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

const MAX_TEXT_FILE: u64 = 64 * 1024 * 1024;
const KV_ALLOWED: [&str; 4] = ["settings", "library", "recent-files", "session"];
const OWN_WRITE_TTL: Duration = Duration::from_secs(4);
const TEMP_MARKER: &str = ".~flowdraw-tmp-";
const SKIP_DIRS: [&str; 5] = ["node_modules", ".git", ".obsidian", "$RECYCLE.BIN", "System Volume Information"];
const LIST_VISIT_LIMIT: usize = 6000;
const LIST_DEPTH_LIMIT: usize = 12;

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    mtime_ms: f64,
    size: u64,
    hash: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TreeEntry {
    name: String,
    path: String,
    kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    format: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    has_drawings: Option<bool>,
}

#[derive(Clone, Serialize)]
struct FsEvent {
    path: String,
    kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    snapshot: Option<Snapshot>,
}

#[derive(Clone, Serialize)]
struct FsBatch {
    root: Option<String>,
    events: Vec<FsEvent>,
}

struct OwnWrite {
    hash: String, // "" means a deletion / move-away we caused
    at: Instant,
}

struct Inner {
    data_dir: PathBuf,
    allowed_roots: HashSet<PathBuf>,
    allowed_paths: HashSet<PathBuf>,
    watched: Vec<(PathBuf, String)>,
    own_writes: HashMap<PathBuf, OwnWrite>,
    initial_paths: Vec<String>,
    watcher: Option<RecommendedWatcher>,
}

pub struct AppState {
    inner: Mutex<Inner>,
}

// ---------------------------------------------------------------- helpers

fn fnv1a(bytes: &[u8]) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in bytes {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

fn hash_file(path: &Path) -> Option<String> {
    fs::read(path).ok().map(|bytes| fnv1a(&bytes))
}

fn snapshot_of(path: &Path) -> Option<Snapshot> {
    let meta = fs::metadata(path).ok()?;
    if !meta.is_file() {
        return None;
    }
    let bytes = fs::read(path).ok()?;
    let mtime_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as f64)
        .unwrap_or(0.0);
    Some(Snapshot { mtime_ms, size: bytes.len() as u64, hash: fnv1a(&bytes) })
}

/// Canonical path when the file exists, else canonical parent + file name.
fn norm(path: &Path) -> PathBuf {
    if let Ok(c) = fs::canonicalize(path) {
        return c;
    }
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .and_then(|p| fs::canonicalize(p).ok());
    match (parent, path.file_name()) {
        (Some(p), Some(name)) => p.join(name),
        _ => path.to_path_buf(),
    }
}

fn strip_verbatim(p: &str) -> String {
    if let Some(rest) = p.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        p.to_string()
    }
}

fn is_allowed(inner: &Inner, path: &Path) -> bool {
    let cp = norm(path);
    inner.allowed_paths.contains(&cp) || inner.allowed_roots.iter().any(|r| cp.starts_with(r))
}

fn is_dest_allowed(inner: &Inner, to: &Path) -> bool {
    if is_allowed(inner, to) {
        return true;
    }
    if let Some(parent) = to.parent().map(norm) {
        if inner.allowed_roots.iter().any(|r| parent.starts_with(r)) {
            return true;
        }
        if inner.allowed_paths.contains(&parent) {
            return true;
        }
        // Beside an allowed file (Save As / rename / export next to an opened document).
        if inner.allowed_paths.iter().any(|p| p.parent() == Some(parent.as_path())) {
            return true;
        }
    }
    false
}

fn register_path(inner: &mut Inner, path: &Path) {
    inner.allowed_paths.insert(norm(path));
}

fn format_of_name(name: &str) -> Option<&'static str> {
    let lower = name.to_lowercase();
    let has_stem = |suffix: &str| lower.ends_with(suffix) && lower.len() > suffix.len();
    if has_stem(".excalidraw.md") {
        Some("markdown")
    } else if has_stem(".excalidraw.svg") {
        Some("svg")
    } else if has_stem(".excalidraw.png") {
        Some("png")
    } else if has_stem(".excalidraw.json") || has_stem(".excalidraw") {
        Some("json")
    } else {
        None
    }
}

fn is_hidden(name: &str) -> bool {
    name.starts_with('.') || SKIP_DIRS.iter().any(|d| d.eq_ignore_ascii_case(name)) || name.contains(TEMP_MARKER)
}

fn dir_has_drawings(dir: &Path, depth: usize, budget: &mut usize) -> bool {
    if depth > LIST_DEPTH_LIMIT || *budget == 0 {
        return false;
    }
    let entries = match fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return false,
    };
    for entry in entries.flatten() {
        if *budget == 0 {
            return false;
        }
        *budget -= 1;
        let name = entry.file_name().to_string_lossy().to_string();
        if is_hidden(&name) {
            continue;
        }
        let path = entry.path();
        let file_type = match entry.file_type() {
            Ok(t) => t,
            Err(_) => continue,
        };
        if file_type.is_dir() {
            if !file_type.is_symlink() && dir_has_drawings(&path, depth + 1, budget) {
                return true;
            }
        } else if format_of_name(&name).is_some() {
            return true;
        }
    }
    false
}

fn natural_key(s: &str) -> String {
    s.to_lowercase()
}

fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let parent = path.parent().ok_or_else(|| std::io::Error::new(std::io::ErrorKind::InvalidInput, "no parent folder"))?;
    if !parent.exists() {
        return Err(std::io::Error::new(std::io::ErrorKind::NotFound, "folder does not exist"));
    }
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "file".into());
    let nonce = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let temp = parent.join(format!("{TEMP_MARKER}{name}-{}-{nonce}", std::process::id()));
    let result = (|| -> std::io::Result<()> {
        let mut file = fs::File::create(&temp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        if let Ok(meta) = fs::metadata(path) {
            let _ = fs::set_permissions(&temp, meta.permissions());
        }
        fs::rename(&temp, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

fn record_own_write(inner: &mut Inner, path: &Path, hash: &str) {
    let now = Instant::now();
    inner.own_writes.retain(|_, w| now.duration_since(w.at) < OWN_WRITE_TTL * 3);
    inner.own_writes.insert(norm(path), OwnWrite { hash: hash.to_string(), at: now });
}

fn file_path_string(fp: tauri_plugin_dialog::FilePath) -> Option<String> {
    fp.into_path().ok().map(|p| strip_verbatim(&p.to_string_lossy()))
}

// ---------------------------------------------------------------- commands: files

#[tauri::command]
fn fs_read(state: State<'_, AppState>, path: String, kind: String) -> Result<Value, String> {
    let inner = state.inner.lock().map_err(|_| "state lock poisoned")?;
    let p = PathBuf::from(&path);
    if !is_allowed(&inner, &p) {
        return Ok(json!({ "ok": false, "reason": "permission-denied", "message": "flowdraw is not allowed to read this path" }));
    }
    let meta = match fs::metadata(&p) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Ok(json!({ "ok": false, "reason": "not-found", "message": "File not found" }))
        }
        Err(e) => return Ok(json!({ "ok": false, "reason": "io", "message": e.to_string() })),
    };
    if !meta.is_file() {
        return Ok(json!({ "ok": false, "reason": "io", "message": "Not a file" }));
    }
    let snapshot = match snapshot_of(&p) {
        Some(s) => s,
        None => return Ok(json!({ "ok": false, "reason": "io", "message": "Could not read the file" })),
    };
    if kind == "text" {
        if snapshot.size > MAX_TEXT_FILE {
            return Ok(json!({ "ok": false, "reason": "io", "message": "File is too large" }));
        }
        match fs::read_to_string(&p) {
            Ok(text) => Ok(json!({ "ok": true, "content": { "kind": "text", "text": text }, "snapshot": snapshot })),
            Err(e) => Ok(json!({ "ok": false, "reason": "io", "message": format!("The file is not valid UTF-8 text ({e})") })),
        }
    } else {
        match fs::read(&p) {
            Ok(bytes) => Ok(json!({ "ok": true, "content": { "kind": "bytes", "bytes": bytes }, "snapshot": snapshot })),
            Err(e) => Ok(json!({ "ok": false, "reason": "io", "message": e.to_string() })),
        }
    }
}

fn write_checked(state: &State<'_, AppState>, path: &str, bytes: &[u8], expected: Option<Snapshot>) -> Result<Value, String> {
    let p = PathBuf::from(path);
    {
        let mut inner = state.inner.lock().map_err(|_| "state lock poisoned")?;
        if !is_dest_allowed(&inner, &p) {
            return Ok(json!({ "ok": false, "reason": "permission-denied", "message": "flowdraw is not allowed to write this path" }));
        }
        if let Some(exp) = &expected {
            match snapshot_of(&p) {
                Some(cur) => {
                    if cur.hash != exp.hash || cur.size != exp.size {
                        return Ok(json!({ "ok": false, "reason": "changed-on-disk", "message": "The file changed on disk" }));
                    }
                }
                None => return Ok(json!({ "ok": false, "reason": "changed-on-disk", "message": "The file no longer exists" })),
            }
        }
        if let Err(e) = write_atomic(&p, bytes) {
            let reason = if e.kind() == std::io::ErrorKind::PermissionDenied { "permission-denied" } else { "io" };
            return Ok(json!({ "ok": false, "reason": reason, "message": e.to_string() }));
        }
        let snapshot = snapshot_of(&p).ok_or_else(|| "could not stat the written file".to_string())?;
        record_own_write(&mut inner, &p, &snapshot.hash);
        register_path(&mut inner, &p);
        Ok(json!({ "ok": true, "snapshot": snapshot }))
    }
}

#[tauri::command]
fn fs_write_text(state: State<'_, AppState>, path: String, text: String, expected: Option<Snapshot>) -> Result<Value, String> {
    write_checked(&state, &path, text.as_bytes(), expected)
}

#[tauri::command]
fn fs_write_bytes(state: State<'_, AppState>, path: String, bytes: Vec<u8>, expected: Option<Snapshot>) -> Result<Value, String> {
    write_checked(&state, &path, &bytes, expected)
}

#[tauri::command]
fn fs_rename(state: State<'_, AppState>, from: String, to: String) -> Result<Value, String> {
    let from_path = PathBuf::from(&from);
    let to_path = PathBuf::from(&to);
    let mut inner = state.inner.lock().map_err(|_| "state lock poisoned")?;
    if !is_allowed(&inner, &from_path) {
        return Ok(json!({ "ok": false, "reason": "permission-denied", "message": "flowdraw is not allowed to rename this path" }));
    }
    let same_folder = norm(&from_path).parent() == norm(&to_path).parent();
    if !is_dest_allowed(&inner, &to_path) && !same_folder {
        return Ok(json!({ "ok": false, "reason": "permission-denied", "message": "flowdraw is not allowed to write this path" }));
    }
    if to_path.exists() {
        return Ok(json!({ "ok": false, "reason": "exists", "message": "A file with that name already exists" }));
    }
    let old_hash = hash_file(&from_path).unwrap_or_default();
    if let Err(e) = fs::rename(&from_path, &to_path) {
        return Ok(json!({ "ok": false, "reason": "io", "message": e.to_string() }));
    }
    let snapshot = snapshot_of(&to_path).ok_or_else(|| "could not stat the renamed file".to_string())?;
    inner.allowed_paths.remove(&norm(&from_path));
    register_path(&mut inner, &to_path);
    record_own_write(&mut inner, &from_path, "");
    record_own_write(&mut inner, &to_path, &snapshot.hash);
    let _ = old_hash;
    Ok(json!({ "ok": true, "snapshot": snapshot }))
}

#[tauri::command]
fn fs_move_to_trash(state: State<'_, AppState>, path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    let mut inner = state.inner.lock().map_err(|_| "state lock poisoned")?;
    if !is_allowed(&inner, &p) {
        return Err("flowdraw is not allowed to delete this path".into());
    }
    trash::delete(&p).map_err(|e| e.to_string())?;
    inner.allowed_paths.remove(&norm(&p));
    record_own_write(&mut inner, &p, "");
    Ok(())
}

#[tauri::command]
fn fs_stat(state: State<'_, AppState>, path: String) -> Result<Value, String> {
    let inner = state.inner.lock().map_err(|_| "state lock poisoned")?;
    let p = PathBuf::from(&path);
    if !is_allowed(&inner, &p) && !is_dest_allowed(&inner, &p) {
        return Ok(json!({ "exists": false }));
    }
    match fs::metadata(&p) {
        Ok(meta) if meta.is_dir() => Ok(json!({ "exists": true, "isDir": true })),
        Ok(_) => Ok(json!({ "exists": true, "isDir": false, "snapshot": snapshot_of(&p) })),
        Err(_) => Ok(json!({ "exists": false })),
    }
}

// ---------------------------------------------------------------- commands: workspace

#[tauri::command]
fn workspace_add(state: State<'_, AppState>, root: String) -> Result<String, String> {
    let original = strip_verbatim(&root);
    let canonical = fs::canonicalize(&original).map_err(|e| format!("Cannot open folder: {e}"))?;
    if !canonical.is_dir() {
        return Err("Not a folder".into());
    }
    let mut inner = state.inner.lock().map_err(|_| "state lock poisoned")?;
    inner.allowed_roots.insert(canonical.clone());
    inner.allowed_paths.insert(canonical.clone());
    if !inner.watched.iter().any(|(c, _)| c == &canonical) {
        inner.watched.push((canonical.clone(), original.clone()));
    }
    if let Some(watcher) = inner.watcher.as_mut() {
        let _ = watcher.unwatch(&canonical);
        watcher.watch(&canonical, RecursiveMode::Recursive).map_err(|e| format!("Cannot watch folder: {e}"))?;
    }
    Ok(original)
}

#[tauri::command]
fn workspace_list(state: State<'_, AppState>, root: String, rel: String) -> Result<Vec<TreeEntry>, String> {
    let inner = state.inner.lock().map_err(|_| "state lock poisoned")?;
    let root_path = PathBuf::from(&root);
    let canonical_root = fs::canonicalize(&root_path).map_err(|e| format!("Cannot open folder: {e}"))?;
    if !inner.allowed_roots.contains(&canonical_root) {
        return Err("Folder is not open in flowdraw".into());
    }
    let dir = if rel.is_empty() { root_path.clone() } else { root_path.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR)) };
    let entries = fs::read_dir(&dir).map_err(|e| e.to_string())?;
    let mut dirs: Vec<TreeEntry> = Vec::new();
    let mut files: Vec<TreeEntry> = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if is_hidden(&name) {
            continue;
        }
        let file_type = match entry.file_type() {
            Ok(t) => t,
            Err(_) => continue,
        };
        let path = dir.join(&name);
        let path_string = strip_verbatim(&path.to_string_lossy());
        if file_type.is_dir() {
            if file_type.is_symlink() {
                continue;
            }
            let mut budget = LIST_VISIT_LIMIT;
            if dir_has_drawings(&path, 0, &mut budget) {
                dirs.push(TreeEntry { name, path: path_string, kind: "dir".into(), format: None, has_drawings: Some(true) });
            }
        } else if file_type.is_file() {
            if let Some(format) = format_of_name(&name) {
                files.push(TreeEntry { name, path: path_string, kind: "file".into(), format: Some(format.to_string()), has_drawings: None });
            }
        }
    }
    dirs.sort_by_key(|e| natural_key(&e.name));
    files.sort_by_key(|e| natural_key(&e.name));
    dirs.extend(files);
    Ok(dirs)
}

// ---------------------------------------------------------------- commands: dialogs

#[tauri::command]
async fn dialog_pick_folder(app: AppHandle, state: State<'_, AppState>) -> Result<Option<String>, String> {
    let picked = app.dialog().file().blocking_pick_folder();
    let Some(fp) = picked else { return Ok(None) };
    let Some(path) = file_path_string(fp) else { return Ok(None) };
    if let Ok(mut inner) = state.inner.lock() {
        register_path(&mut inner, Path::new(&path));
    }
    Ok(Some(path))
}

#[tauri::command]
async fn dialog_open_files(app: AppHandle, state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let picked = app
        .dialog()
        .file()
        .add_filter("Excalidraw files", &["excalidraw", "json", "md", "svg", "png"])
        .blocking_pick_files();
    let mut out = Vec::new();
    if let Some(files) = picked {
        for fp in files {
            if let Some(path) = file_path_string(fp) {
                if let Ok(mut inner) = state.inner.lock() {
                    register_path(&mut inner, Path::new(&path));
                }
                out.push(path);
            }
        }
    }
    Ok(out)
}

#[tauri::command]
async fn dialog_save_as(app: AppHandle, state: State<'_, AppState>, suggested: String, default_dir: Option<String>) -> Result<Option<String>, String> {
    let mut builder = app.dialog().file().set_file_name(&suggested);
    if let Some(dir) = default_dir.filter(|d| !d.is_empty() && Path::new(d).is_dir()) {
        builder = builder.set_directory(dir);
    }
    let picked = builder.blocking_save_file();
    let Some(fp) = picked else { return Ok(None) };
    let Some(path) = file_path_string(fp) else { return Ok(None) };
    if let Ok(mut inner) = state.inner.lock() {
        register_path(&mut inner, Path::new(&path));
    }
    Ok(Some(path))
}

#[tauri::command]
fn os_reveal(app: AppHandle, state: State<'_, AppState>, path: String) -> Result<(), String> {
    {
        let inner = state.inner.lock().map_err(|_| "state lock poisoned")?;
        if !is_allowed(&inner, Path::new(&path)) {
            return Err("Not allowed".into());
        }
    }
    app.opener().reveal_item_in_dir(Path::new(&path)).map_err(|e| e.to_string())
}

#[tauri::command]
fn open_external(app: AppHandle, url: String) -> Result<bool, String> {
    let lower = url.to_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:")) {
        return Ok(false);
    }
    match app.opener().open_url(url, None::<&str>) {
        Ok(()) => Ok(true),
        Err(_) => Ok(false),
    }
}

// ---------------------------------------------------------------- commands: app data

fn kv_path(inner: &Inner, name: &str) -> Result<PathBuf, String> {
    if !KV_ALLOWED.contains(&name) {
        return Err("Unknown store".into());
    }
    Ok(inner.data_dir.join(format!("{name}.json")))
}

#[tauri::command]
fn kv_load(state: State<'_, AppState>, name: String) -> Result<Option<Value>, String> {
    let inner = state.inner.lock().map_err(|_| "state lock poisoned")?;
    let path = kv_path(&inner, &name)?;
    let raw = match fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(_) => return Ok(None),
    };
    match serde_json::from_str::<Value>(&raw) {
        Ok(value) => Ok(Some(value)),
        Err(_) => {
            // Corrupt store: move it aside, never overwrite it.
            let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
            let aside = inner.data_dir.join(format!("{name}.corrupt-{stamp}.json"));
            let _ = fs::rename(&path, &aside);
            Ok(None)
        }
    }
}

#[tauri::command]
fn kv_save(state: State<'_, AppState>, name: String, value: Value) -> Result<(), String> {
    let inner = state.inner.lock().map_err(|_| "state lock poisoned")?;
    let path = kv_path(&inner, &name)?;
    let bytes = serde_json::to_vec(&value).map_err(|e| e.to_string())?;
    write_atomic(&path, &bytes).map_err(|e| e.to_string())
}

#[tauri::command]
fn app_initial_paths(state: State<'_, AppState>) -> Vec<String> {
    state.inner.lock().map(|i| i.initial_paths.clone()).unwrap_or_default()
}

#[tauri::command]
fn window_close_now(app: AppHandle) {
    app.exit(0);
}

// ---------------------------------------------------------------- watcher

fn classify(kind: &EventKind) -> Option<&'static str> {
    match kind {
        EventKind::Create(_) => Some("created"),
        EventKind::Modify(ModifyKind::Name(RenameMode::From)) => Some("removed"),
        EventKind::Modify(ModifyKind::Name(RenameMode::To)) => Some("created"),
        EventKind::Modify(_) => Some("modified"),
        EventKind::Remove(_) => Some("removed"),
        _ => None,
    }
}

fn flush_events(handle: &AppHandle, pending: HashMap<PathBuf, &'static str>) {
    let state = handle.state::<AppState>();
    let mut inner = match state.inner.lock() {
        Ok(i) => i,
        Err(_) => return,
    };
    let now = Instant::now();
    inner.own_writes.retain(|_, w| now.duration_since(w.at) < OWN_WRITE_TTL * 2);
    let mut events: Vec<FsEvent> = Vec::new();
    let mut root_for_batch: Option<String> = None;
    for (path, kind) in pending {
        let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        if name.contains(TEMP_MARKER) {
            continue;
        }
        let cp = norm(&path);
        let mut suppressed = false;
        if let Some(ow) = inner.own_writes.get(&cp) {
            if now.duration_since(ow.at) < OWN_WRITE_TTL {
                if ow.hash.is_empty() {
                    if kind == "removed" || !path.exists() {
                        suppressed = true;
                    }
                } else if snapshot_of(&path).map(|s| s.hash == ow.hash).unwrap_or(false) {
                    suppressed = true;
                }
            }
        }
        if suppressed {
            continue;
        }
        if path.is_dir() {
            continue;
        }
        let snapshot = if kind == "removed" { None } else { snapshot_of(&path) };
        if kind != "removed" && snapshot.is_none() {
            // A delete reported as modify, or a file that vanished within the debounce window.
            events.push(FsEvent { path: strip_verbatim(&path.to_string_lossy()), kind: "removed".into(), snapshot: None });
            if root_for_batch.is_none() {
                root_for_batch = inner.watched.iter().find(|(c, _)| cp.starts_with(c)).map(|(_, o)| o.clone());
            }
            continue;
        }
        if root_for_batch.is_none() {
            root_for_batch = inner.watched.iter().find(|(c, _)| cp.starts_with(c)).map(|(_, o)| o.clone());
        }
        events.push(FsEvent { path: strip_verbatim(&path.to_string_lossy()), kind: kind.to_string(), snapshot });
    }
    if events.is_empty() {
        return;
    }
    drop(inner);
    let batch = FsBatch { root: root_for_batch, events };
    let _ = handle.emit("fs://changed", batch);
}

fn start_watcher(handle: AppHandle) {
    let (tx, rx) = std::sync::mpsc::channel::<notify::Result<notify::Event>>();
    let watcher = notify::recommended_watcher(move |res| {
        let _ = tx.send(res);
    });
    let watcher = match watcher {
        Ok(w) => w,
        Err(e) => {
            eprintln!("flowdraw: file watcher unavailable: {e}");
            return;
        }
    };
    {
        let state = handle.state::<AppState>();
        let mut inner = state.inner.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        inner.watcher = Some(watcher);
    }
    std::thread::spawn(move || {
        let mut pending: HashMap<PathBuf, &'static str> = HashMap::new();
        loop {
            match rx.recv_timeout(Duration::from_millis(150)) {
                Ok(Ok(event)) => {
                    if let Some(kind) = classify(&event.kind) {
                        for path in event.paths {
                            pending.insert(path, kind);
                        }
                    }
                }
                Ok(Err(_)) => {}
                Err(RecvTimeoutError::Timeout) => {
                    if !pending.is_empty() {
                        let batch = std::mem::take(&mut pending);
                        flush_events(&handle, batch);
                    }
                }
                Err(RecvTimeoutError::Disconnected) => break,
            }
        }
    });
}

// ---------------------------------------------------------------- entry point

fn path_args(args: impl Iterator<Item = String>) -> Vec<String> {
    args.filter(|a| !a.starts_with('-'))
        .filter(|a| Path::new(a).exists())
        .map(|a| strip_verbatim(&a))
        .collect()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial_paths = path_args(std::env::args().skip(1));

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            let paths = path_args(argv.into_iter().skip(1));
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
            if !paths.is_empty() {
                let _ = app.emit("app://open-paths", json!({ "paths": paths }));
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .setup(move |app| {
            let data_dir = app.path().app_data_dir()?;
            fs::create_dir_all(&data_dir)?;
            app.manage(AppState {
                inner: Mutex::new(Inner {
                    data_dir,
                    allowed_roots: HashSet::new(),
                    allowed_paths: HashSet::new(),
                    watched: Vec::new(),
                    own_writes: HashMap::new(),
                    initial_paths,
                    watcher: None,
                }),
            });
            start_watcher(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // Let the renderer flush, save dirty drawings and prompt; it calls window_close_now.
                api.prevent_close();
                let _ = window.emit("window://close-requested", ());
            }
        })
        .invoke_handler(tauri::generate_handler![
            fs_read,
            fs_write_text,
            fs_write_bytes,
            fs_rename,
            fs_move_to_trash,
            fs_stat,
            workspace_add,
            workspace_list,
            dialog_pick_folder,
            dialog_open_files,
            dialog_save_as,
            os_reveal,
            open_external,
            kv_load,
            kv_save,
            app_initial_paths,
            window_close_now
        ])
        .run(tauri::generate_context!())
        .expect("error while running flowdraw");
}
