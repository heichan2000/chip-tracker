//! Content-addressed photo files: `<app data>/photos/<sha256>.jpg`.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use serde::Serialize;
use sha2::{Digest, Sha256};

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SavedPhoto {
    pub sha256: String,
    pub rel_path: String,
    pub bytes: u64,
}

/// Saving the same bytes twice is a no-op that returns the same result.
pub fn save(data_dir: &Path, jpeg: &[u8]) -> Result<SavedPhoto, String> {
    if !jpeg.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Err("not a JPEG (expected FF D8 FF); encode the photo as image/jpeg first".into());
    }
    let sha256: String = Sha256::digest(jpeg).iter().map(|b| format!("{b:02x}")).collect();
    let rel_path = format!("photos/{sha256}.jpg");
    let path = data_dir.join(&rel_path);
    let done = SavedPhoto { sha256, rel_path, bytes: jpeg.len() as u64 };
    if fs::metadata(&path).is_ok_and(|m| m.len() == done.bytes) {
        return Ok(done);
    }
    fs::create_dir_all(path.parent().expect("photos/ has a parent")).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("jpg.tmp");
    let mut f = fs::File::create(&tmp).map_err(|e| e.to_string())?;
    f.write_all(jpeg).and_then(|_| f.sync_all()).map_err(|e| e.to_string())?;
    drop(f);
    fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    Ok(done)
}

/// Absolute path for a `photos/<sha256>.jpg` relPath. Anything else is refused.
pub fn resolve(data_dir: &Path, rel_path: &str) -> Result<PathBuf, String> {
    let hex = rel_path
        .strip_prefix("photos/")
        .and_then(|r| r.strip_suffix(".jpg"))
        .filter(|h| h.len() == 64 && h.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
        .ok_or_else(|| format!("not a photo path: {rel_path}"))?;
    Ok(data_dir.join("photos").join(format!("{hex}.jpg")))
}

#[cfg(test)]
mod tests {
    use super::*;

    const JPEG: &[u8] = &[0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3, 0xFF, 0xD9];

    #[test]
    fn saves_by_hash_and_is_idempotent() {
        let dir = tempfile::tempdir().unwrap();
        let a = save(dir.path(), JPEG).unwrap();
        assert_eq!(a.rel_path, format!("photos/{}.jpg", a.sha256));
        assert_eq!(a.bytes, JPEG.len() as u64);
        assert_eq!(fs::read(dir.path().join(&a.rel_path)).unwrap(), JPEG);
        assert_eq!(save(dir.path(), JPEG).unwrap(), a);
        assert_eq!(resolve(dir.path(), &a.rel_path).unwrap(), dir.path().join("photos").join(format!("{}.jpg", a.sha256)));
    }

    #[test]
    fn refuses_non_jpeg_and_odd_paths() {
        let dir = tempfile::tempdir().unwrap();
        assert!(save(dir.path(), b"\x89PNG").is_err());
        assert!(resolve(dir.path(), "photos/../chip-tracker.db").is_err());
        assert!(resolve(dir.path(), "../photos/x.jpg").is_err());
    }
}
