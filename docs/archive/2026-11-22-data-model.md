# Data model

2026-11-22 · Draft. Implement under TDD; adjust names freely, keep the rules.

## Rules

1. **Structure is fixed, content is user-defined.** Fixed tables describe setups and records. Every user-defined field value is one row in `field_values`. Adding a field, layer, material or operation never needs DDL.
2. **Setups are versioned.** Editing a chip type's setup creates a new `setup_versions` row and copies its definitions. Each record points at the setup version it was logged with. Old versions are never edited.
3. **Typed values.** `value_num` for numbers and calculated results, `value_text` for text and choice keys, `value_ref` for tool/photo/material references. Never store numbers as text.
4. **Calculated fields** are computed in pivot views or app code, not SQLite generated columns (those can only read same-row columns).
5. **Sync-ready from day one.** UUID text primary keys; `created_at`, `updated_at`, `device_id`, `deleted` on every user-data table. Timestamps are ISO-8601 UTC.
6. **Soft delete only** for user data.
7. **Photos are files**, named by SHA-256, with a small thumbnail in the DB.

## Draft schema

```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = FULL;
PRAGMA foreign_keys = ON;

-- ---------- Setup (what a chip type is) ----------
CREATE TABLE chip_types (
  id TEXT PRIMARY KEY, name TEXT NOT NULL,
  current_setup_version_id TEXT,              -- set after first version exists
  created_at TEXT, updated_at TEXT, device_id TEXT, deleted INTEGER DEFAULT 0
);

CREATE TABLE setup_versions (
  id TEXT PRIMARY KEY,
  chip_type_id TEXT NOT NULL REFERENCES chip_types(id),
  version INTEGER NOT NULL, notes TEXT,
  created_at TEXT, device_id TEXT,
  UNIQUE (chip_type_id, version)
);

CREATE TABLE materials (                      -- my own materials list, global
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE,
  created_at TEXT, updated_at TEXT, device_id TEXT, deleted INTEGER DEFAULT 0
);

CREATE TABLE layer_defs (
  id TEXT PRIMARY KEY,
  setup_version_id TEXT NOT NULL REFERENCES setup_versions(id),
  position INTEGER NOT NULL, label TEXT,
  material_id TEXT REFERENCES materials(id)
);

CREATE TABLE operation_defs (
  id TEXT PRIMARY KEY,
  setup_version_id TEXT NOT NULL REFERENCES setup_versions(id),
  position INTEGER NOT NULL, name TEXT NOT NULL,
  repeats_in_passes INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE field_defs (
  id TEXT PRIMARY KEY,
  setup_version_id TEXT NOT NULL REFERENCES setup_versions(id),
  stable_key TEXT NOT NULL,      -- same across versions, so renames keep history
  scope TEXT NOT NULL CHECK (scope IN ('chip','layer','operation','pass')),
  operation_def_id TEXT REFERENCES operation_defs(id),  -- for operation/pass scope
  label TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('number','choice','text','passfail','photo','tool','calc')),
  unit TEXT, spec_min REAL, spec_max REAL,
  options_json TEXT,             -- choice options [{key,label}], tool type id, formula, etc.
  role TEXT CHECK (role IN ('input','outcome') OR role IS NULL),
  sort INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX field_defs_by_version ON field_defs(setup_version_id, scope, sort);

-- ---------- Records (what happened) ----------
CREATE TABLE records (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('chip','layer','operation','pass')),
  parent_id TEXT REFERENCES records(id),       -- layer/operation -> chip, pass -> operation
  chip_type_id TEXT NOT NULL REFERENCES chip_types(id),
  setup_version_id TEXT NOT NULL REFERENCES setup_versions(id),
  def_id TEXT,                                  -- layer_defs.id or operation_defs.id
  chip_code TEXT, chip_name TEXT,               -- built-in, kind = 'chip' only
  result TEXT CHECK (result IN ('pass','fail') OR result IS NULL),  -- kind = 'chip'
  recipe_id TEXT REFERENCES recipes(id),        -- kind = 'operation'
  seq INTEGER,                                  -- pass number / ordering
  created_at TEXT, updated_at TEXT, device_id TEXT, deleted INTEGER DEFAULT 0
);
CREATE INDEX records_by_parent ON records(parent_id, kind, seq);
CREATE UNIQUE INDEX chips_by_code ON records(chip_type_id, chip_code) WHERE kind = 'chip' AND deleted = 0;

CREATE TABLE field_values (
  record_id TEXT NOT NULL REFERENCES records(id),
  field_def_id TEXT NOT NULL REFERENCES field_defs(id),
  value_num REAL, value_text TEXT, value_ref TEXT,
  planned_num REAL, planned_text TEXT,          -- recipe value when it differed (planned vs actual)
  deviation_reason TEXT,
  updated_at TEXT, device_id TEXT,
  PRIMARY KEY (record_id, field_def_id)
) WITHOUT ROWID;
CREATE INDEX values_by_field_num ON field_values(field_def_id, value_num);
CREATE INDEX values_by_field_text ON field_values(field_def_id, value_text);

-- ---------- Tools ----------
CREATE TABLE tool_types (
  id TEXT PRIMARY KEY, name TEXT NOT NULL,
  usage_unit TEXT NOT NULL DEFAULT 'uses' CHECK (usage_unit IN ('uses','passes','minutes')),
  created_at TEXT, updated_at TEXT, device_id TEXT, deleted INTEGER DEFAULT 0
);
CREATE TABLE tools (
  id TEXT PRIMARY KEY, tool_type_id TEXT NOT NULL REFERENCES tool_types(id),
  label TEXT NOT NULL, barcode TEXT,
  in_service_at TEXT, retired_at TEXT, notes TEXT,
  created_at TEXT, updated_at TEXT, device_id TEXT, deleted INTEGER DEFAULT 0
);
CREATE TABLE tool_usage (                       -- usage counter = SUM(amount); never a mutable counter column
  id TEXT PRIMARY KEY, tool_id TEXT NOT NULL REFERENCES tools(id),
  record_id TEXT NOT NULL REFERENCES records(id), amount REAL NOT NULL DEFAULT 1,
  created_at TEXT, device_id TEXT
);

-- ---------- Recipes ----------
CREATE TABLE recipes (
  id TEXT PRIMARY KEY,
  chip_type_id TEXT NOT NULL REFERENCES chip_types(id),
  operation_stable_name TEXT NOT NULL,          -- survives setup versions
  version INTEGER NOT NULL,
  values_json TEXT NOT NULL,                    -- {field stable_key: preset value}
  change_note TEXT,
  created_at TEXT, device_id TEXT,
  UNIQUE (chip_type_id, operation_stable_name, version)
);

-- ---------- Photos, views, meta ----------
CREATE TABLE photos (
  id TEXT PRIMARY KEY, record_id TEXT REFERENCES records(id),
  field_def_id TEXT REFERENCES field_defs(id),
  sha256 TEXT NOT NULL, rel_path TEXT NOT NULL,  -- photos/<sha256>.jpg
  width INTEGER, height INTEGER, bytes INTEGER,
  taken_at TEXT, labels_json TEXT,              -- confirmed defect labels, for later training
  thumb BLOB,
  created_at TEXT, device_id TEXT, deleted INTEGER DEFAULT 0
);

CREATE TABLE saved_views (
  id TEXT PRIMARY KEY, chip_type_id TEXT, name TEXT NOT NULL, config_json TEXT NOT NULL,
  created_at TEXT, updated_at TEXT, deleted INTEGER DEFAULT 0
);

CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT);  -- device_id, last_snapshot_at, settings
```

## Pivoting for analysis

Generate per chip type, from the field definitions of the setup versions in scope, a wide view keyed on `stable_key`:

```sql
SELECT r.id, r.chip_code, r.result,
       MAX(CASE WHEN fd.stable_key = :k1 THEN v.value_num END) AS k1,
       MAX(CASE WHEN fd.stable_key = :k2 THEN v.value_text END) AS k2
FROM records r
JOIN field_values v ON v.record_id = r.id
JOIN field_defs fd  ON fd.id = v.field_def_id
WHERE r.kind = 'chip' AND r.chip_type_id = :type AND r.deleted = 0
GROUP BY r.id;
```

Python uses the same shape: `pandas.pivot_table` on an exported snapshot.

## Backups

1. **On app close, before every migration and before every import:** `VACUUM INTO 'snapshots/<timestamp>.db'`, then `PRAGMA integrity_check` on the snapshot. Keep a rotating set (e.g. last 10 + one per week).
2. **Off-device:** copy snapshots (never the live `.db`, `-wal`, `-shm`) to a synced folder on Windows, or share from Android.
3. **Restore:** pick a snapshot, check integrity, swap it in with the app's DB closed.
4. **Later sync:** export a change log of rows with `updated_at` after the last exchange; merge per row with last-write-wins on `updated_at`, ties broken by `device_id`.
