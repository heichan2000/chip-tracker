//! The shared folder behind `SyncFolder` (src/data/sync/folder.ts; docs/2026-11-24-sync-and-operators-design.md,
//! section 4). Paths are relative to the sync root, '/' separated, and never leave it. Listing reads
//! metadata only, so it never downloads a Box online-only file. A read that fails or takes too long is
//! "not ready": the webview tries again on the next poll.

// The app registers no command that calls these (lib.rs): only the tests do, and lib.rs uses percent_decode.
#![allow(dead_code)]

use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc;
use std::time::Duration;

use chrono::{DateTime, SecondsFormat, Utc};
use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub path: String,
    pub bytes: u64,
    pub modified_at: String,
}

/// The prefix the webview maps to `NotReady`.
pub const NOT_READY: &str = "not_ready:";

/// `rel` under `root`, refusing anything that could name a file outside it.
pub fn resolve(root: &Path, rel: &str) -> Result<PathBuf, String> {
    if !root.is_absolute() {
        return Err(format!("sync root must be an absolute path: {}", root.display()));
    }
    if rel.is_empty() || rel.contains('\\') || rel.contains(':') || rel.starts_with('/') {
        return Err(format!("bad sync path: {rel}"));
    }
    let mut out = root.to_path_buf();
    for part in rel.split('/') {
        let ok = !part.is_empty() && matches!(Path::new(part).components().next(), Some(Component::Normal(_))) && Path::new(part).components().count() == 1;
        if !ok {
            return Err(format!("bad sync path: {rel}"));
        }
        out.push(part);
    }
    Ok(out)
}

/// Every file under `dir` (relative to the root; "" is the root), with its size and modified time.
pub fn list(root: &Path, dir: &str) -> Result<Vec<Entry>, String> {
    if !root.is_dir() {
        // The first publish makes the app's folder inside the picked Box folder; until then it is empty.
        if root.parent().is_some_and(Path::is_dir) {
            return Ok(Vec::new());
        }
        return Err(format!("{NOT_READY} sync folder not found: {}", root.display()));
    }
    let base = if dir.trim_end_matches('/').is_empty() { root.to_path_buf() } else { resolve(root, dir.trim_end_matches('/'))? };
    let mut out = Vec::new();
    let mut stack = vec![base];
    while let Some(d) = stack.pop() {
        let entries = match fs::read_dir(&d) {
            Ok(e) => e,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(e) => return Err(format!("{NOT_READY} listing {}: {e}", d.display())),
        };
        for entry in entries {
            let entry = entry.map_err(|e| e.to_string())?;
            let meta = entry.metadata().map_err(|e| e.to_string())?;
            if meta.is_dir() {
                stack.push(entry.path());
                continue;
            }
            let rel = entry.path().strip_prefix(root).map_err(|e| e.to_string())?.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect::<Vec<_>>().join("/");
            let modified = meta.modified().map(DateTime::<Utc>::from).map(|t| t.to_rfc3339_opts(SecondsFormat::Millis, true)).unwrap_or_default();
            out.push(Entry { path: rel, bytes: meta.len(), modified_at: modified });
        }
    }
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

/// The file's bytes, or "not ready" when it can't be read within `timeout` (Box offline, a slow download).
pub fn read(root: &Path, rel: &str, timeout: Duration) -> Result<Vec<u8>, String> {
    let path = resolve(root, rel)?;
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(fs::read(&path));
    });
    match rx.recv_timeout(timeout) {
        Ok(Ok(bytes)) => Ok(bytes),
        Ok(Err(e)) => Err(format!("{NOT_READY} {rel}: {e}")),
        Err(_) => Err(format!("{NOT_READY} {rel}: no answer in {} ms", timeout.as_millis())),
    }
}

static PARTIALS: AtomicU64 = AtomicU64::new(0);

/// A partial file next to the target, flushed to disk, then renamed over it. A crash before the rename
/// leaves only the partial file, which readers ignore.
pub fn write_atomic(root: &Path, rel: &str, bytes: &[u8]) -> Result<(), String> {
    let path = resolve(root, rel)?;
    let dir = path.parent().ok_or("no parent folder")?;
    fs::create_dir_all(dir).map_err(|e| format!("creating {}: {e}", dir.display()))?;
    let partial = dir.join(format!(".partial-{}-{}-{}", std::process::id(), Utc::now().timestamp_nanos_opt().unwrap_or_default(), PARTIALS.fetch_add(1, Ordering::Relaxed)));
    let written = (|| {
        let mut f = fs::File::create(&partial)?;
        f.write_all(bytes)?;
        f.sync_all()
    })();
    if let Err(e) = written.and_then(|_| fs::rename(&partial, &path)) {
        let _ = fs::remove_file(&partial);
        return Err(format!("writing {rel}: {e}"));
    }
    Ok(())
}

/// Removes one of this device's partial files. Nothing else is ever deleted from the shared folder.
pub fn remove(root: &Path, rel: &str) -> Result<(), String> {
    let path = resolve(root, rel)?;
    if !path.file_name().map(|n| n.to_string_lossy().starts_with(".partial-")).unwrap_or(false) {
        return Err(format!("only partial files can be removed: {rel}"));
    }
    match fs::remove_file(&path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

/// Percent-decoding for the root and path the webview sends in headers with a raw body.
pub fn percent_decode(s: &str) -> Result<String, String> {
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

#[cfg(test)]
mod tests {
    use super::*;

    fn root() -> (tempfile::TempDir, PathBuf) {
        let d = tempfile::tempdir().unwrap();
        let r = d.path().join("chip-tracker-sync");
        fs::create_dir_all(&r).unwrap();
        (d, r)
    }

    #[test]
    fn refuses_paths_that_leave_the_root() {
        let (_d, r) = root();
        for bad in ["", "../x", "a/../../x", "/etc/passwd", "a\\b", "C:/x", "a//b", "./a", "a/.", "devices/.."] {
            assert!(resolve(&r, bad).is_err(), "{bad}");
        }
        assert_eq!(resolve(&r, "devices/a/2026-11/x.ctsync").unwrap(), r.join("devices").join("a").join("2026-11").join("x.ctsync"));
        assert!(resolve(Path::new("relative"), "a").is_err());
    }

    #[test]
    fn write_atomic_then_list_and_read_back_a_korean_folder_name() {
        let (_d, r) = root();
        write_atomic(&r, "devices/a/2026-11/0000000000-0000000002-abc.ctsync", b"line 1\nline 2").unwrap();
        write_atomic(&r, "devices/a/relay/b/0000000000-0000000001-def.ctsync", "검사".as_bytes()).unwrap();
        let all = list(&r, "devices/").unwrap();
        assert_eq!(all.iter().map(|e| e.path.as_str()).collect::<Vec<_>>(), ["devices/a/2026-11/0000000000-0000000002-abc.ctsync", "devices/a/relay/b/0000000000-0000000001-def.ctsync"]);
        assert_eq!(all[0].bytes, 13);
        assert!(all[0].modified_at.ends_with('Z'));
        assert_eq!(read(&r, "devices/a/relay/b/0000000000-0000000001-def.ctsync", Duration::from_secs(5)).unwrap(), "검사".as_bytes());
        // no partial file is left behind, and writing the same path again replaces it whole
        write_atomic(&r, "devices/a/2026-11/0000000000-0000000002-abc.ctsync", b"v2").unwrap();
        assert_eq!(list(&r, "").unwrap().len(), 2);
        assert_eq!(read(&r, "devices/a/2026-11/0000000000-0000000002-abc.ctsync", Duration::from_secs(5)).unwrap(), b"v2");
    }

    #[test]
    fn a_missing_file_or_folder_is_not_ready_and_a_missing_subfolder_is_empty() {
        let (_d, r) = root();
        assert!(read(&r, "devices/a/nope.ctsync", Duration::from_secs(5)).unwrap_err().starts_with(NOT_READY));
        assert_eq!(list(&r, "devices/").unwrap(), vec![]);
        // The picked Box folder is there but the app has not made its folder in it yet: empty.
        assert_eq!(list(&r.join("chip-tracker-sync"), "devices/").unwrap(), vec![]);
        // The picked Box folder itself is gone (Box signed out, folder deleted): not ready.
        assert!(list(&r.join("gone").join("chip-tracker-sync"), "").unwrap_err().starts_with(NOT_READY));
    }

    #[test]
    fn only_partial_files_can_be_removed() {
        let (_d, r) = root();
        write_atomic(&r, "devices/a/2026-11/x.ctsync", b"x").unwrap();
        fs::write(r.join("devices/a/2026-11/.partial-1"), b"half").unwrap();
        assert!(remove(&r, "devices/a/2026-11/x.ctsync").is_err());
        remove(&r, "devices/a/2026-11/.partial-1").unwrap();
        remove(&r, "devices/a/2026-11/.partial-1").unwrap(); // already gone is fine
        assert_eq!(list(&r, "").unwrap().len(), 1);
    }

    #[test]
    fn headers_decode_percent_escapes() {
        assert_eq!(percent_decode("C%3A%5CBox%5C%EA%B2%80%EC%82%AC").unwrap(), "C:\\Box\\검사");
        assert!(percent_decode("%zz").is_err());
    }
}
