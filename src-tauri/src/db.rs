//! The one SQLite connection behind `SqlTransport` (src/data/transport.ts).

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use rusqlite::types::{ToSqlOutput, Value, ValueRef};
use rusqlite::{Connection, ToSql, TransactionBehavior, params_from_iter};
use serde::Deserialize;
use serde_json::{Map, Number};

/// Mirrors `SqlValue` in transport.ts. Booleans, arrays and objects fail to deserialize,
/// so the webview cannot smuggle other types in.
#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub enum SqlParam {
    Null,
    Int(i64),
    Real(f64),
    Text(String),
}

impl ToSql for SqlParam {
    fn to_sql(&self) -> rusqlite::Result<ToSqlOutput<'_>> {
        Ok(match self {
            SqlParam::Null => ToSqlOutput::Owned(Value::Null),
            SqlParam::Int(i) => ToSqlOutput::Owned(Value::Integer(*i)),
            SqlParam::Real(f) => ToSqlOutput::Owned(Value::Real(*f)),
            SqlParam::Text(s) => ToSqlOutput::Borrowed(ValueRef::Text(s.as_bytes())),
        })
    }
}

/// Mirrors `Statement` in transport.ts.
#[derive(Debug, Clone, Deserialize)]
pub struct SqlStatement {
    pub sql: String,
    #[serde(default)]
    pub params: Vec<SqlParam>,
}

pub type Row = Map<String, serde_json::Value>;

pub fn open(path: &Path) -> Result<Connection, String> {
    let conn = Connection::open(path).map_err(|e| format!("opening {}: {e}", path.display()))?;
    let mode: String = conn.query_row("PRAGMA journal_mode=WAL", [], |r| r.get(0)).map_err(|e| e.to_string())?;
    if !mode.eq_ignore_ascii_case("wal") {
        return Err(format!("journal_mode is {mode}, expected wal"));
    }
    conn.execute_batch("PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;")
        .map_err(|e| e.to_string())?;
    Ok(conn)
}

pub fn query(conn: &Connection, sql: &str, params: &[SqlParam]) -> Result<Vec<Row>, String> {
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let names: Vec<String> = stmt.column_names().map(|s| s.to_string()).collect();
    let mut rows = stmt.query(params_from_iter(params)).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let mut obj = Map::with_capacity(names.len());
        for (i, name) in names.iter().enumerate() {
            let v = match row.get_ref(i).map_err(|e| e.to_string())? {
                ValueRef::Null => serde_json::Value::Null,
                ValueRef::Integer(n) => serde_json::Value::Number(n.into()),
                ValueRef::Real(f) => Number::from_f64(f).map_or(serde_json::Value::Null, serde_json::Value::Number),
                ValueRef::Text(t) => serde_json::Value::String(String::from_utf8_lossy(t).into_owned()),
                ValueRef::Blob(_) => {
                    return Err(format!("column \"{name}\" is a BLOB; SqlTransport only returns text, numbers and null"));
                }
            };
            obj.insert(name.clone(), v);
        }
        out.push(obj);
    }
    Ok(out)
}

/// All statements in one IMMEDIATE transaction. Any failure rolls everything back.
/// A statement without params may hold several `;`-separated statements.
pub fn tx(conn: &mut Connection, statements: &[SqlStatement]) -> Result<(), String> {
    let n = statements.len();
    let fail = |i: usize, e: rusqlite::Error| format!("statement {} of {n} failed: {e}", i + 1);
    let t = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
    for (i, s) in statements.iter().enumerate() {
        if s.params.is_empty() {
            t.execute_batch(&s.sql).map_err(|e| fail(i, e))?;
        } else {
            let mut stmt = t.prepare(&s.sql).map_err(|e| fail(i, e))?;
            let mut rows = stmt.query(params_from_iter(&s.params)).map_err(|e| fail(i, e))?;
            while rows.next().map_err(|e| fail(i, e))?.is_some() {}
        }
    }
    t.commit().map_err(|e| e.to_string())
}

/// The live database. `None` only while a restore swaps the file.
pub struct Db {
    pub path: PathBuf,
    conn: Mutex<Option<Connection>>,
}

impl Db {
    pub fn open(path: PathBuf) -> Result<Db, String> {
        let conn = open(&path)?;
        Ok(Db { path, conn: Mutex::new(Some(conn)) })
    }

    pub fn with<T>(&self, f: impl FnOnce(&mut Connection) -> Result<T, String>) -> Result<T, String> {
        let mut guard = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        let conn = guard.as_mut().ok_or("database is closed")?;
        f(conn)
    }

    /// Closes the connection, runs `swap` on the closed file, then reopens it.
    /// The connection is reopened even when `swap` fails.
    pub fn with_closed<T>(&self, swap: impl FnOnce(&Path) -> Result<T, String>) -> Result<T, String> {
        let mut guard = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(conn) = guard.take() {
            let _ = conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()));
            if let Err((conn, e)) = conn.close() {
                *guard = Some(conn);
                return Err(e.to_string());
            }
        }
        let result = swap(&self.path);
        *guard = Some(open(&self.path).map_err(|e| format!("reopen failed: {e}"))?);
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_db() -> (tempfile::TempDir, Db) {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(dir.path().join("t.db")).unwrap();
        (dir, db)
    }

    fn st(sql: &str, params: Vec<SqlParam>) -> SqlStatement {
        SqlStatement { sql: sql.into(), params }
    }

    #[test]
    fn opens_with_wal_full_sync_and_foreign_keys() {
        let (_d, db) = temp_db();
        let rows = db
            .with(|c| query(c, "SELECT * FROM pragma_journal_mode, pragma_synchronous, pragma_foreign_keys", &[]))
            .unwrap();
        let r = &rows[0];
        assert_eq!(r["journal_mode"], "wal");
        assert_eq!(r["synchronous"], 2);
        assert_eq!(r["foreign_keys"], 1);
    }

    #[test]
    fn bundled_sqlite_is_newer_than_3_51_2() {
        let (_d, db) = temp_db();
        let v = db.with(|c| query(c, "SELECT sqlite_version() AS v", &[])).unwrap();
        let v = v[0]["v"].as_str().unwrap().to_string();
        let parts: Vec<u32> = v.split('.').map(|p| p.parse().unwrap()).collect();
        assert!(parts > vec![3, 51, 2], "sqlite {v}");
    }

    #[test]
    fn query_returns_typed_columns_in_order() {
        let (_d, db) = temp_db();
        let rows = db
            .with(|c| {
                query(
                    c,
                    "SELECT ?1 AS b, ?2 AS a, ?3 AS r, ?4 AS n",
                    &[SqlParam::Text("x".into()), SqlParam::Int(7), SqlParam::Real(1.5), SqlParam::Null],
                )
            })
            .unwrap();
        assert_eq!(serde_json::to_string(&rows[0]).unwrap(), r#"{"b":"x","a":7,"r":1.5,"n":null}"#);
    }

    #[test]
    fn params_reject_booleans() {
        assert!(serde_json::from_str::<SqlParam>("true").is_err());
        assert!(matches!(serde_json::from_str::<SqlParam>("null").unwrap(), SqlParam::Null));
        assert!(matches!(serde_json::from_str::<SqlParam>("3").unwrap(), SqlParam::Int(3)));
        assert!(matches!(serde_json::from_str::<SqlParam>("3.5").unwrap(), SqlParam::Real(_)));
    }

    #[test]
    fn tx_failing_third_statement_leaves_no_rows() {
        let (_d, db) = temp_db();
        db.with(|c| tx(c, &[st("CREATE TABLE t(id INTEGER PRIMARY KEY, v TEXT NOT NULL)", vec![])])).unwrap();
        let err = db
            .with(|c| {
                tx(
                    c,
                    &[
                        st("INSERT INTO t(v) VALUES (?)", vec![SqlParam::Text("a".into())]),
                        st("INSERT INTO t(v) VALUES (?)", vec![SqlParam::Text("b".into())]),
                        st("INSERT INTO t(v) VALUES (?)", vec![SqlParam::Null]),
                    ],
                )
            })
            .unwrap_err();
        assert!(err.starts_with("statement 3 of 3 failed"), "{err}");
        assert!(err.contains("NOT NULL"), "{err}");
        let rows = db.with(|c| query(c, "SELECT count(*) AS n FROM t", &[])).unwrap();
        assert_eq!(rows[0]["n"], 0);
    }

    #[test]
    fn tx_commits_all_statements_including_multi_statement_scripts() {
        let (_d, db) = temp_db();
        db.with(|c| {
            tx(
                c,
                &[
                    st("CREATE TABLE p(id INTEGER PRIMARY KEY); CREATE TABLE ch(id INTEGER PRIMARY KEY, p INTEGER NOT NULL REFERENCES p(id));", vec![]),
                    st("INSERT INTO p(id) VALUES (?)", vec![SqlParam::Int(1)]),
                    st("INSERT INTO ch(p) VALUES (?) RETURNING id", vec![SqlParam::Int(1)]),
                ],
            )
        })
        .unwrap();
        let rows = db.with(|c| query(c, "SELECT count(*) AS n FROM ch", &[])).unwrap();
        assert_eq!(rows[0]["n"], 1);
    }

    #[test]
    fn foreign_key_violation_rolls_back() {
        let (_d, db) = temp_db();
        db.with(|c| tx(c, &[st("CREATE TABLE p(id INTEGER PRIMARY KEY); CREATE TABLE ch(p INTEGER REFERENCES p(id));", vec![])]))
            .unwrap();
        let err = db.with(|c| tx(c, &[st("INSERT INTO ch(p) VALUES (?)", vec![SqlParam::Int(99)])])).unwrap_err();
        assert!(err.contains("FOREIGN KEY"), "{err}");
    }

    #[test]
    fn blob_columns_are_an_explicit_error() {
        let (_d, db) = temp_db();
        let err = db.with(|c| query(c, "SELECT x'00' AS img", &[])).unwrap_err();
        assert!(err.contains("img"), "{err}");
    }
}
