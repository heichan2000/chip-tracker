//! `VACUUM INTO` snapshots under `<app data>/snapshots/`.
//!
//! Name: `<UTC yyyy-mm-ddThh-mm-ssZ>-<reason>.db`. A snapshot that fails
//! `integrity_check` right after it is written is renamed to `<name>.corrupt`, so every
//! listed `.db` passed the check when it was made. Restore checks again.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use chrono::{DateTime, Datelike, NaiveDateTime, Utc};
use rusqlite::{Connection, OpenFlags};
use serde::Serialize;

use crate::db::Db;

const TS_FORMAT: &str = "%Y-%m-%dT%H-%M-%SZ";
const TS_LEN: usize = 20;
pub const KEEP_LAST: usize = 10;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotInfo {
    pub name: String,
    pub reason: String,
    pub created_at: String,
    pub bytes: u64,
    pub integrity_ok: bool,
}

fn sanitize_reason(reason: &str) -> String {
    let mut out = String::new();
    for c in reason.trim().to_ascii_lowercase().chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c);
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    let out: String = out.trim_end_matches('-').chars().take(40).collect();
    if out.is_empty() { "manual".into() } else { out }
}

fn parse_name(name: &str) -> Option<(DateTime<Utc>, String)> {
    let stem = name.strip_suffix(".db")?;
    if stem.len() <= TS_LEN + 1 || !stem.is_char_boundary(TS_LEN) || stem.as_bytes()[TS_LEN] != b'-' {
        return None;
    }
    let ts = NaiveDateTime::parse_from_str(&stem[..TS_LEN], TS_FORMAT).ok()?.and_utc();
    let reason = &stem[TS_LEN + 1..];
    if reason.is_empty() || !reason.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') {
        return None;
    }
    Some((ts, reason.to_string()))
}

pub fn integrity_ok(path: &Path) -> Result<bool, String> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX)
        .map_err(|e| e.to_string())?;
    let mut stmt = conn.prepare("PRAGMA integrity_check").map_err(|e| e.to_string())?;
    let rows: Vec<String> = stmt
        .query_map([], |r| r.get(0))
        .and_then(|it| it.collect())
        .map_err(|e| e.to_string())?;
    Ok(rows == ["ok"])
}

fn info(dir: &Path, name: &str) -> Option<SnapshotInfo> {
    let (ts, reason) = parse_name(name)?;
    let bytes = fs::metadata(dir.join(name)).ok()?.len();
    Some(SnapshotInfo {
        name: name.to_string(),
        reason,
        created_at: ts.format("%Y-%m-%dT%H:%M:%SZ").to_string(),
        bytes,
        integrity_ok: true,
    })
}

/// Newest first.
pub fn list(dir: &Path) -> Vec<SnapshotInfo> {
    let Ok(entries) = fs::read_dir(dir) else { return Vec::new() };
    let mut out: Vec<SnapshotInfo> =
        entries.filter_map(|e| e.ok()?.file_name().into_string().ok()).filter_map(|n| info(dir, &n)).collect();
    out.sort_by(|a, b| b.name.cmp(&a.name));
    out
}

/// Keeps the newest `KEEP_LAST` snapshots plus the newest one of every ISO week.
pub fn rotate(dir: &Path) -> Result<Vec<String>, String> {
    let all = list(dir);
    let mut weeks = HashSet::new();
    let mut deleted = Vec::new();
    for (i, s) in all.iter().enumerate() {
        let (ts, _) = parse_name(&s.name).expect("listed names parse");
        let week = ts.iso_week();
        let newest_of_week = weeks.insert((week.year(), week.week()));
        if i >= KEEP_LAST && !newest_of_week {
            fs::remove_file(dir.join(&s.name)).map_err(|e| format!("rotate {}: {e}", s.name))?;
            deleted.push(s.name.clone());
        }
    }
    Ok(deleted)
}

pub fn create(conn: &Connection, dir: &Path, reason: &str, now: DateTime<Utc>) -> Result<SnapshotInfo, String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let base = format!("{}-{}", now.format(TS_FORMAT), sanitize_reason(reason));
    let name = (1..)
        .map(|n| if n == 1 { format!("{base}.db") } else { format!("{base}-{n}.db") })
        .find(|n| !dir.join(n).exists() && !dir.join(format!("{n}.corrupt")).exists())
        .expect("unbounded range");
    let path = dir.join(&name);
    let path_str = path.to_str().ok_or("snapshot path is not UTF-8")?;
    conn.execute("VACUUM INTO ?1", [path_str]).map_err(|e| format!("VACUUM INTO failed: {e}"))?;
    let ok = integrity_ok(&path)?;
    let mut snap = info(dir, &name).ok_or("snapshot vanished after writing")?;
    if !ok {
        fs::rename(&path, dir.join(format!("{name}.corrupt"))).map_err(|e| e.to_string())?;
        snap.integrity_ok = false;
    }
    rotate(dir)?;
    Ok(snap)
}

fn checked_name(dir: &Path, name: &str) -> Result<PathBuf, String> {
    if name.contains(['/', '\\']) || parse_name(name).is_none() {
        return Err(format!("not a snapshot name: {name}"));
    }
    let path = dir.join(name);
    if !path.is_file() {
        return Err(format!("no such snapshot: {name}"));
    }
    Ok(path)
}

/// Verifies `name`, snapshots the current DB as `pre-restore`, then swaps `name` in.
pub fn restore(db: &Db, dir: &Path, name: &str, now: DateTime<Utc>) -> Result<SnapshotInfo, String> {
    let src = checked_name(dir, name)?;
    if !integrity_ok(&src)? {
        return Err(format!("{name} failed integrity_check; not restoring it"));
    }
    // Copy first: rotation during the pre-restore snapshot may delete `src`.
    let staged = db.path.with_extension("restore-tmp");
    fs::copy(&src, &staged).map_err(|e| format!("staging {name}: {e}"))?;
    let pre = db.with(|c| create(c, dir, "pre-restore", now)).inspect_err(|_| {
        let _ = fs::remove_file(&staged);
    })?;
    db.with_closed(|path| {
        for suffix in ["-wal", "-shm"] {
            let side = PathBuf::from(format!("{}{suffix}", path.display()));
            if side.exists() {
                fs::remove_file(&side).map_err(|e| format!("removing {}: {e}", side.display()))?;
            }
        }
        fs::rename(&staged, path).map_err(|e| format!("swapping in {name}: {e}"))
    })?;
    Ok(pre)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{SqlParam, SqlStatement, query, tx};
    use chrono::{Duration, TimeZone};

    fn t0() -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 11, 23, 8, 15, 2).unwrap()
    }

    fn setup() -> (tempfile::TempDir, Db, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(dir.path().join("chip-tracker.db")).unwrap();
        let snaps = dir.path().join("snapshots");
        db.with(|c| {
            tx(c, &[SqlStatement { sql: "CREATE TABLE chip(id TEXT PRIMARY KEY)".into(), params: vec![] }])
        })
        .unwrap();
        (dir, db, snaps)
    }

    fn insert(db: &Db, id: &str) {
        db.with(|c| {
            tx(c, &[SqlStatement { sql: "INSERT INTO chip VALUES (?)".into(), params: vec![SqlParam::Text(id.into())] }])
        })
        .unwrap();
    }

    fn ids(db: &Db) -> Vec<String> {
        db.with(|c| query(c, "SELECT id FROM chip ORDER BY id", &[]))
            .unwrap()
            .into_iter()
            .map(|r| r["id"].as_str().unwrap().to_string())
            .collect()
    }

    #[test]
    fn names_round_trip() {
        assert_eq!(sanitize_reason("  Pre Migration!! v3 "), "pre-migration-v3");
        assert_eq!(sanitize_reason("***"), "manual");
        let (ts, reason) = parse_name("2026-11-24T08-15-02Z-pre-migration.db").unwrap();
        assert_eq!(ts, Utc.with_ymd_and_hms(2026, 11, 24, 8, 15, 2).unwrap());
        assert_eq!(reason, "pre-migration");
        assert!(parse_name("../2026-11-24T08-15-02Z-x.db").is_none());
        assert!(parse_name("2026-11-24T08-15-02Z-.db").is_none());
        assert!(parse_name("chip-tracker.db").is_none());
    }

    #[test]
    fn snapshot_is_complete_and_passes_integrity_check() {
        let (_d, db, snaps) = setup();
        insert(&db, "A1");
        let s = db.with(|c| create(c, &snaps, "Pre Migration", t0())).unwrap();
        assert_eq!(s.name, "2026-11-23T08-15-02Z-pre-migration.db");
        assert_eq!(s.created_at, "2026-11-23T08:15:02Z");
        assert!(s.integrity_ok && s.bytes > 0);
        let copy = Connection::open(snaps.join(&s.name)).unwrap();
        let n: i64 = copy.query_row("SELECT count(*) FROM chip", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1);
        // Same second, same reason: gets a distinct name instead of failing.
        let s2 = db.with(|c| create(c, &snaps, "pre-migration", t0())).unwrap();
        assert_eq!(s2.name, "2026-11-23T08-15-02Z-pre-migration-2.db");
        assert_eq!(list(&snaps).len(), 2);
    }

    /// Migration 003 backfills links and clocks in rowid order (docs/2026-11-24-sync-and-operators-design.md,
    /// section 8), so a database restored from a snapshot must keep the insert order of its rows.
    #[test]
    fn snapshot_keeps_the_relative_rowid_order() {
        let (_d, db, snaps) = setup();
        // Ids out of key order, then gaps, so VACUUM has reason to renumber rowids.
        let order: Vec<String> = (0..3000).map(|i| format!("chip-{:05}", (i * 7919) % 3000)).collect();
        for id in &order {
            insert(&db, id);
        }
        db.with(|c| tx(c, &[SqlStatement { sql: "DELETE FROM chip WHERE rowid % 3 = 0".into(), params: vec![] }])).unwrap();
        let rows = |c: &Connection| -> Vec<(i64, String)> {
            let mut st = c.prepare("SELECT rowid, id FROM chip ORDER BY rowid").unwrap();
            st.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap().map(|x| x.unwrap()).collect()
        };
        let before = db.with(|c| Ok(rows(c))).unwrap();
        let s = db.with(|c| create(c, &snaps, "pre-migration", t0())).unwrap();
        let after = rows(&Connection::open(snaps.join(&s.name)).unwrap());
        let ids = |v: &[(i64, String)]| v.iter().map(|(_, id)| id.clone()).collect::<Vec<_>>();
        assert_eq!(ids(&after), ids(&before));
        assert_eq!(after.len(), 2000);
    }

    #[test]
    fn integrity_check_detects_a_damaged_snapshot() {
        let (_d, db, snaps) = setup();
        for i in 0..2000 {
            insert(&db, &format!("chip-{i:05}"));
        }
        let s = db.with(|c| create(c, &snaps, "x", t0())).unwrap();
        assert!(s.integrity_ok);
        let path = snaps.join(&s.name);
        let mut bytes = fs::read(&path).unwrap();
        let page = 4096;
        assert!(bytes.len() > page * 4);
        // Smash the b-tree page headers of pages 2 and 3.
        for b in &mut bytes[page..page * 3] {
            *b = 0xA5;
        }
        fs::write(&path, bytes).unwrap();
        assert!(!integrity_ok(&path).unwrap_or(false));
        assert!(restore(&db, &snaps, &s.name, t0()).is_err());
    }

    #[test]
    fn rotation_keeps_last_ten_plus_newest_per_iso_week() {
        let (_d, db, snaps) = setup();
        // 3 snapshots a day for 30 days.
        let start = Utc.with_ymd_and_hms(2026, 10, 1, 9, 0, 0).unwrap();
        for day in 0..30 {
            for h in 0..3 {
                let now = start + Duration::days(day) + Duration::hours(h * 4);
                db.with(|c| create(c, &snaps, "auto", now)).unwrap();
            }
        }
        let kept = list(&snaps);
        let names: Vec<&str> = kept.iter().map(|s| s.name.as_str()).collect();
        // Newest 10 are all kept.
        let newest = start + Duration::days(29) + Duration::hours(8);
        assert_eq!(names[0], format!("{}-auto.db", newest.format(TS_FORMAT)));
        // Every ISO week touched by the 30 days still has a snapshot, and it is that week's newest.
        let mut weeks = HashSet::new();
        for day in 0..30 {
            let w = (start + Duration::days(day)).iso_week();
            weeks.insert((w.year(), w.week()));
        }
        for (y, w) in &weeks {
            let newest_in_week = (0..30)
                .flat_map(|d| (0..3).map(move |h| start + Duration::days(d) + Duration::hours(h * 4)))
                .filter(|t| (t.iso_week().year(), t.iso_week().week()) == (*y, *w))
                .max()
                .unwrap();
            assert!(names.contains(&format!("{}-auto.db", newest_in_week.format(TS_FORMAT)).as_str()));
        }
        // Nothing else survives: 10 newest, plus older weeks' newest.
        assert!(kept.len() <= KEEP_LAST + weeks.len());
        assert!(kept.len() >= KEEP_LAST);
        assert!(kept.len() < 90);
    }

    #[test]
    fn restore_round_trip_takes_pre_restore_snapshot() {
        let (_d, db, snaps) = setup();
        insert(&db, "A1");
        let s = db.with(|c| create(c, &snaps, "before-b", t0())).unwrap();
        insert(&db, "B2");
        assert_eq!(ids(&db), ["A1", "B2"]);

        let pre = restore(&db, &snaps, &s.name, t0() + Duration::minutes(1)).unwrap();
        assert_eq!(pre.reason, "pre-restore");
        assert_eq!(ids(&db), ["A1"]);
        // The restored DB is live and keeps the connection settings.
        insert(&db, "C3");
        assert_eq!(ids(&db), ["A1", "C3"]);
        let mode = db.with(|c| query(c, "PRAGMA journal_mode", &[])).unwrap();
        assert_eq!(mode[0]["journal_mode"], "wal");
        // And the pre-restore snapshot can undo the restore.
        restore(&db, &snaps, &pre.name, t0() + Duration::minutes(2)).unwrap();
        assert_eq!(ids(&db), ["A1", "B2"]);
    }

    #[test]
    fn restore_refuses_bad_names_and_corrupt_files() {
        let (_d, db, snaps) = setup();
        insert(&db, "A1");
        assert!(restore(&db, &snaps, "../chip-tracker.db", t0()).is_err());
        assert!(restore(&db, &snaps, "2026-11-23T08-15-02Z-missing.db", t0()).is_err());
        fs::create_dir_all(&snaps).unwrap();
        fs::write(snaps.join("2026-11-23T08-15-02Z-bad.db"), vec![0u8; 4096]).unwrap();
        assert!(restore(&db, &snaps, "2026-11-23T08-15-02Z-bad.db", t0()).is_err());
        assert_eq!(ids(&db), ["A1"]);
    }
}
