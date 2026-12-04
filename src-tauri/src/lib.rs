mod db;
mod photos;
mod snapshots;
mod workbook;
mod xlsx;

use std::io::Write;
use std::path::PathBuf;

use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::{DialogExt, FilePath};
use tauri_plugin_fs::{FsExt, OpenOptions};

use db::{Db, Row, SqlParam, SqlStatement};
use photos::SavedPhoto;
use snapshots::SnapshotInfo;
use xlsx::{Cell, Sheet};

struct AppState {
    db: Db,
    data_dir: PathBuf,
}

impl AppState {
    fn snapshots_dir(&self) -> PathBuf {
        self.data_dir.join("snapshots")
    }
}

type Res<T> = Result<T, String>;

#[tauri::command]
async fn db_query(state: State<'_, AppState>, sql: String, params: Option<Vec<SqlParam>>) -> Res<Vec<Row>> {
    state.db.with(|c| db::query(c, &sql, params.as_deref().unwrap_or_default()))
}

#[tauri::command]
async fn db_tx(state: State<'_, AppState>, statements: Vec<SqlStatement>) -> Res<()> {
    state.db.with(|c| db::tx(c, &statements))
}

#[tauri::command]
async fn sqlite_version(state: State<'_, AppState>) -> Res<String> {
    state.db.with(|c| c.query_row("SELECT sqlite_version()", [], |r| r.get(0)).map_err(|e| e.to_string()))
}

#[tauri::command]
async fn db_snapshot(state: State<'_, AppState>, reason: String) -> Res<SnapshotInfo> {
    let dir = state.snapshots_dir();
    state.db.with(|c| snapshots::create(c, &dir, &reason, chrono::Utc::now()))
}

#[tauri::command]
async fn db_list_snapshots(state: State<'_, AppState>) -> Res<Vec<SnapshotInfo>> {
    Ok(snapshots::list(&state.snapshots_dir()))
}

#[tauri::command]
async fn db_restore_snapshot(state: State<'_, AppState>, name: String) -> Res<SnapshotInfo> {
    snapshots::restore(&state.db, &state.snapshots_dir(), &name, chrono::Utc::now())
}

/// Save dialog (SAF on Android), then write `bytes` there. `false` when cancelled.
fn save_as(app: &AppHandle, file_name: &str, filter: (&str, &[&str]), bytes: &[u8]) -> Res<bool> {
    let Some(dest) = app.dialog().file().set_file_name(file_name).add_filter(filter.0, filter.1).blocking_save_file()
    else {
        return Ok(false);
    };
    let mut opts = OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    let mut f = app.fs().open(dest, opts).map_err(|e| format!("opening destination: {e}"))?;
    f.write_all(bytes).and_then(|_| f.sync_all()).map_err(|e| format!("writing destination: {e}"))?;
    Ok(true)
}

fn read_picked(app: &AppHandle, path: FilePath) -> Res<Vec<u8>> {
    let mut f = app.fs().open(path, OpenOptions::new()).map_err(|e| format!("opening file: {e}"))?;
    let mut buf = Vec::new();
    std::io::Read::read_to_end(&mut f, &mut buf).map_err(|e| format!("reading file: {e}"))?;
    Ok(buf)
}

#[tauri::command]
async fn db_export_snapshot(app: AppHandle, state: State<'_, AppState>, name: String) -> Res<bool> {
    let names = snapshots::list(&state.snapshots_dir());
    let snap = names.iter().find(|s| s.name == name).ok_or_else(|| format!("no such snapshot: {name}"))?;
    let bytes = std::fs::read(state.snapshots_dir().join(&snap.name)).map_err(|e| e.to_string())?;
    save_as(&app, &snap.name, ("SQLite database", &["db"]), &bytes)
}

/// Body is the JPEG (`invoke('save_photo', uint8array)`). Desktop IPC delivers it raw;
/// Android IPC goes through postMessage, which turns the Uint8Array into a JSON number array.
#[tauri::command]
async fn save_photo(state: State<'_, AppState>, request: Request<'_>) -> Res<SavedPhoto> {
    photos::save(&state.data_dir, &body_bytes(request.body())?)
}

/// A header value as the web side percent-encoded it (file names may hold any letter).
fn percent_decode(s: &str) -> Result<String, String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = s.get(i + 1..i + 3).ok_or("bad percent escape")?;
            out.push(u8::from_str_radix(hex, 16).map_err(|_| "bad percent escape")?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| "not UTF-8".into())
}

fn body_bytes(body: &InvokeBody) -> Res<std::borrow::Cow<'_, [u8]>> {
    match body {
        InvokeBody::Raw(bytes) => Ok(bytes.into()),
        InvokeBody::Json(serde_json::Value::Array(items)) => items
            .iter()
            .map(|v| v.as_u64().and_then(|n| u8::try_from(n).ok()))
            .collect::<Option<Vec<u8>>>()
            .map(Into::into)
            .ok_or_else(|| "body is not a byte array".into()),
        InvokeBody::Json(_) => Err("expected the bytes as the invoke body".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invoke_body_bytes_from_raw_or_android_json_array() {
        assert_eq!(&*body_bytes(&InvokeBody::Raw(vec![0xFF, 0xD8])).unwrap(), &[0xFF, 0xD8]);
        assert_eq!(&*body_bytes(&InvokeBody::Json(serde_json::json!([255, 216]))).unwrap(), &[0xFF, 0xD8]);
        assert!(body_bytes(&InvokeBody::Json(serde_json::json!([256]))).is_err());
        assert!(body_bytes(&InvokeBody::Json(serde_json::json!({"0": 255}))).is_err());
    }

    #[test]
    fn headers_decode_percent_escapes() {
        assert_eq!(percent_decode("chip-tracker-%EA%B2%80%EC%82%AC.ctsync").unwrap(), "chip-tracker-검사.ctsync");
        assert!(percent_decode("%zz").is_err());
    }
}

// ---------- Phone files: the phone saves its changes as a file, the laptop imports it. No shared folder.

/// Setup › Phone files › Import a phone file…: the picked .ctsync file's name and bytes. None when cancelled.
#[tauri::command]
async fn sync_pick_file(app: AppHandle) -> Res<Option<(String, Vec<u8>)>> {
    let Some(path) = app.dialog().file().add_filter("Chip Tracker sync file", &["ctsync"]).blocking_pick_file() else {
        return Ok(None);
    };
    let name = path.as_path().and_then(|p| p.file_name()).map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "phone file".into());
    Ok(Some((name, read_picked(&app, path)?)))
}

/// Phone: Settings › Export changes. The bytes are the invoke body; the file name comes percent-encoded in a header.
#[tauri::command]
async fn sync_save_file(app: AppHandle, request: Request<'_>) -> Res<bool> {
    let name = request.headers().get("file-name").ok_or("missing file-name header")?.to_str().map_err(|e| e.to_string())?;
    save_as(&app, &percent_decode(name)?, ("Chip Tracker sync file", &["ctsync"]), &body_bytes(request.body())?)
}

/// The Windows computer name: where a laptop's device label starts (design section 7). None elsewhere.
#[tauri::command]
fn computer_name() -> Option<String> {
    std::env::var("COMPUTERNAME").ok().filter(|n| !n.trim().is_empty())
}

/// Absolute path of a saved photo; the webview turns it into a URL with convertFileSrc.
#[tauri::command]
async fn photo_path(state: State<'_, AppState>, rel_path: String) -> Res<String> {
    let p = photos::resolve(&state.data_dir, &rel_path)?;
    if !p.is_file() {
        return Err(format!("missing photo: {rel_path}"));
    }
    Ok(p.to_string_lossy().into_owned())
}

#[tauri::command]
async fn xlsx_export(app: AppHandle, file_name: String, sheets: Vec<Sheet>) -> Res<bool> {
    let bytes = xlsx::write(&sheets)?;
    let file_name = if file_name.ends_with(".xlsx") { file_name } else { format!("{file_name}.xlsx") };
    save_as(&app, &file_name, ("Excel workbook", &["xlsx"]), &bytes)
}

#[tauri::command]
async fn xlsx_import_first_sheet(app: AppHandle) -> Res<Option<Vec<Vec<Cell>>>> {
    let Some(path) = app.dialog().file().add_filter("Spreadsheet", &["xlsx", "xls", "ods"]).blocking_pick_file()
    else {
        return Ok(None);
    };
    let bytes = read_picked(&app, path)?;
    xlsx::read_first_sheet(bytes).map(Some)
}

// ---------- The one Excel file this laptop keeps. No command takes a path (workbook.rs).

#[tauri::command]
async fn workbook_save(state: State<'_, AppState>, sheets: Vec<Sheet>) -> Res<()> {
    workbook::save(&state.data_dir, &xlsx::write(&sheets)?)
}

#[tauri::command]
fn workbook_path(state: State<'_, AppState>) -> String {
    workbook::path(&state.data_dir).to_string_lossy().into_owned()
}

#[tauri::command]
async fn workbook_open_folder(state: State<'_, AppState>) -> Res<()> {
    let dir = workbook::dir(&state.data_dir);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        std::process::Command::new("explorer").arg(&dir).spawn().map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(not(windows))]
    Err("opening the folder works on Windows".into())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default().plugin(tauri_plugin_dialog::init()).plugin(tauri_plugin_fs::init());
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_barcode_scanner::init());
    builder
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(tauri_plugin_log::Builder::default().level(log::LevelFilter::Info).build())?;
            }
            // Local, not Roaming, AppData on Windows: roamed or redirected folders break SQLite WAL.
            // Android resolves both to the same directory.
            let data_dir = app.path().app_local_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let db = Db::open(data_dir.join("chip-tracker.db"))?;
            app.manage(AppState { db, data_dir });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            db_query,
            db_tx,
            sqlite_version,
            db_snapshot,
            db_list_snapshots,
            db_restore_snapshot,
            db_export_snapshot,
            save_photo,
            photo_path,
            xlsx_export,
            xlsx_import_first_sheet,
            workbook_save,
            workbook_path,
            workbook_open_folder,
            computer_name,
            sync_pick_file,
            sync_save_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Chip Tracker");
}
