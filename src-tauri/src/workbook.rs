//! The one Excel file this laptop keeps: `<local app data>/excel/Chip Tracker.xlsx`.
//!
//! The place is fixed and no command takes a path, so nobody can point it at the company Box Drive, which
//! is shared with the client. Local app data is outside the folders that OneDrive and Box Drive sync.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

pub fn dir(data_dir: &Path) -> PathBuf {
    data_dir.join("excel")
}

pub fn path(data_dir: &Path) -> PathBuf {
    dir(data_dir).join("Chip Tracker.xlsx")
}

/// Replaces the file whole: a partial file, flushed, then renamed over it. If that fails (the file is open
/// in Excel, the disk is full), the old file stays as it was. Partial files a crash left are removed first.
pub fn save(data_dir: &Path, bytes: &[u8]) -> Result<(), String> {
    let dir = dir(data_dir);
    let target = path(data_dir);
    fs::create_dir_all(&dir).map_err(|e| format!("Couldn't make the Excel folder: {e}"))?;
    for old in fs::read_dir(&dir).into_iter().flatten().flatten() {
        if old.file_name().to_string_lossy().starts_with(".partial-") {
            let _ = fs::remove_file(old.path());
        }
    }
    let partial = dir.join(format!(".partial-{}", std::process::id()));
    let written = (|| {
        let mut f = fs::File::create(&partial)?;
        f.write_all(bytes)?;
        f.sync_all()
    })();
    if let Err(e) = written {
        let _ = fs::remove_file(&partial);
        return Err(format!("Couldn't write the Excel file: {e}"));
    }
    if let Err(e) = fs::rename(&partial, &target) {
        let _ = fs::remove_file(&partial);
        return Err(match e.raw_os_error() {
            // ERROR_ACCESS_DENIED and ERROR_SHARING_VIOLATION: another program holds the file.
            Some(5 | 32) if cfg!(windows) => "Couldn't replace the Excel file. If it's open in Excel, close it.".into(),
            _ => format!("Couldn't replace the Excel file: {e}"),
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(data: &Path) -> Vec<String> {
        let mut v: Vec<String> = fs::read_dir(dir(data)).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        v.sort();
        v
    }

    #[test]
    fn saves_one_file_replaces_it_and_clears_a_crashed_partial() {
        let d = tempfile::tempdir().unwrap();
        save(d.path(), b"first").unwrap();
        fs::write(dir(d.path()).join(".partial-1"), b"half").unwrap();
        save(d.path(), b"second").unwrap();
        assert_eq!(fs::read(path(d.path())).unwrap(), b"second");
        assert_eq!(names(d.path()), ["Chip Tracker.xlsx"]);
    }

    /// Excel holds an open workbook so that others can read it but not replace it.
    #[cfg(windows)]
    #[test]
    fn a_file_open_in_excel_keeps_its_old_contents_and_saves_once_closed() {
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_SHARE_READ: u32 = 1;
        let d = tempfile::tempdir().unwrap();
        save(d.path(), b"old").unwrap();
        let excel = fs::OpenOptions::new().read(true).share_mode(FILE_SHARE_READ).open(path(d.path())).unwrap();
        let err = save(d.path(), b"new").unwrap_err();
        assert!(err.contains("close it"), "{err}");
        assert_eq!(fs::read(path(d.path())).unwrap(), b"old");
        assert_eq!(names(d.path()), ["Chip Tracker.xlsx"]);
        drop(excel);
        save(d.path(), b"new").unwrap();
        assert_eq!(fs::read(path(d.path())).unwrap(), b"new");
    }
}
