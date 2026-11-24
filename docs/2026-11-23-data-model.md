# Data model

2026-11-23 · Draft. Replaces `docs/archive/2026-11-22-data-model.md`. Implement under TDD; adjust names freely, keep the rules.

What changed since 2026-11-22: routes with step modes; fixtures, fixture runs and slots; passes with batch inputs and per-slot readings; chip status, rework count and fail reasons; an edit log for corrections; expected chip lists for Check-In.

## Rules

1. **Structure is fixed, content is user-defined.** Fixed tables describe setups and records. Every user-defined field value is one row in `field_values`. Adding a field, layer, material or operation never needs DDL.
2. **Setups are versioned.** Editing a chip type's setup creates a new `setup_versions` row and copies its definitions. Each record points at the setup version it was logged with. Old versions are never edited.
3. **Typed values.** `value_num` for numbers and calculated results, `value_text` for text and choice keys, `value_ref` for tool/photo/material references. Never store numbers as text.
4. **Calculated fields** are computed in pivot views or app code, not SQLite generated columns (those can only read same-row columns).
5. **Sync-ready from day one.** UUID text primary keys; `created_at`, `updated_at`, `device_id`, `deleted` on every user-data table. Timestamps are ISO-8601 UTC.
6. **Soft delete only** for user data.
7. **Photos are files**, named by SHA-256, with a small thumbnail in the DB.
8. **Corrections are logged.** Changing a logged value writes a `value_edits` row (old, new, when) in the same transaction. Nothing is overwritten without a trace.
9. **Workflow is built in, content is not.** Route position, status (Stand By / Rework / Fail), rework count, fixtures and slots are app concepts. Film grits, switch points, checks, fail reasons and every measured value are user data.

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

CREATE TABLE step_defs (                       -- the route, in order
  id TEXT PRIMARY KEY,
  setup_version_id TEXT NOT NULL REFERENCES setup_versions(id),
  position INTEGER NOT NULL, name TEXT NOT NULL,   -- e.g. Check-In, Mount, Grind & Polish, Final inspection, Check-Out
  mode TEXT NOT NULL CHECK (mode IN ('per_chip','fixture','fixture_run','check'))
);

CREATE TABLE phase_defs (                       -- film phases of a fixture_run step
  id TEXT PRIMARY KEY,
  step_def_id TEXT NOT NULL REFERENCES step_defs(id),
  position INTEGER NOT NULL, label TEXT NOT NULL,  -- e.g. '9 µm' (a choice value, not a code constant)
  one_at_a_time INTEGER NOT NULL DEFAULT 0         -- LPDN2 0.5 µm = 1, Iceman = 0
);

CREATE TABLE fixtures (                         -- tied to one chip type (fixed angle)
  id TEXT PRIMARY KEY, chip_type_id TEXT NOT NULL REFERENCES chip_types(id),
  label TEXT NOT NULL, slots INTEGER NOT NULL CHECK (slots > 0),
  created_at TEXT, updated_at TEXT, device_id TEXT, deleted INTEGER DEFAULT 0
);

CREATE TABLE field_defs (
  id TEXT PRIMARY KEY,
  setup_version_id TEXT NOT NULL REFERENCES setup_versions(id),
  stable_key TEXT NOT NULL,      -- same across versions, so renames keep history
  scope TEXT NOT NULL CHECK (scope IN ('chip','layer','step','pass_batch','pass_slot')),
  step_def_id TEXT REFERENCES step_defs(id),            -- for step/pass scopes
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
  kind TEXT NOT NULL CHECK (kind IN ('chip','layer','step','run','pass','slot_reading')),
  parent_id TEXT REFERENCES records(id),       -- layer/step -> chip, pass -> run, slot_reading -> pass
  chip_type_id TEXT NOT NULL REFERENCES chip_types(id),
  setup_version_id TEXT NOT NULL REFERENCES setup_versions(id),
  def_id TEXT,                                  -- layer_defs / step_defs / phase_defs id
  chip_id TEXT REFERENCES records(id),          -- slot_reading and step records point at their chip
  seq INTEGER,                                  -- pass number, slot number, ordering
  created_at TEXT, updated_at TEXT, device_id TEXT, deleted INTEGER DEFAULT 0
);
CREATE INDEX records_by_parent ON records(parent_id, kind, seq);
CREATE INDEX records_by_chip ON records(chip_id, kind);

CREATE TABLE chips (                            -- one row per chip record (kind = 'chip'), built-in columns only
  record_id TEXT PRIMARY KEY REFERENCES records(id),
  chip_code TEXT NOT NULL,                      -- the barcode; rework keeps the same code
  chip_name TEXT,
  status TEXT NOT NULL CHECK (status IN ('expected','waiting_mount','on_fixture','stand_by','final','check_out','checked_out','fail','rejected')),
  step_def_id TEXT REFERENCES step_defs(id),    -- current route step
  rework_count INTEGER NOT NULL DEFAULT 0,
  fail_reason TEXT,                             -- key from the user's fail-reason choice list
  run_id TEXT REFERENCES runs(id), slot INTEGER,-- while on a fixture
  recipe_id TEXT REFERENCES recipes(id),       -- recipe version it was run on
  updated_at TEXT, device_id TEXT
);
CREATE UNIQUE INDEX chips_by_code ON chips(chip_code);

CREATE TABLE runs (                             -- a fixture on the machine
  id TEXT PRIMARY KEY, fixture_id TEXT NOT NULL REFERENCES fixtures(id),
  chip_type_id TEXT NOT NULL REFERENCES chip_types(id),
  recipe_id TEXT REFERENCES recipes(id), phase_def_id TEXT REFERENCES phase_defs(id),
  started_at TEXT, ended_at TEXT,               -- ended when the last chip leaves; fixture is free again
  created_at TEXT, updated_at TEXT, device_id TEXT, deleted INTEGER DEFAULT 0
);
CREATE TABLE run_slots (
  run_id TEXT NOT NULL REFERENCES runs(id), slot INTEGER NOT NULL,
  chip_record_id TEXT REFERENCES records(id),
  start_um REAL,                                -- reading at mount (Check-In value or last reading for rework)
  off_status TEXT CHECK (off_status IN ('stand_by','rework','fail') OR off_status IS NULL),
  off_after_pass INTEGER,
  updated_at TEXT, device_id TEXT,
  PRIMARY KEY (run_id, slot)
);
-- A pass = records(kind='pass', parent=run, seq=n) + batch field_values (grit, film, time, rpm, setting)
--        + one records(kind='slot_reading', parent=pass, chip_id, seq=slot) per running slot with its field_values.
-- Unentered time/rpm are NULL (shown as '—'), never defaulted.

CREATE TABLE value_edits (                      -- corrections audit (pass view edit log)
  id TEXT PRIMARY KEY,
  record_id TEXT NOT NULL REFERENCES records(id), field_def_id TEXT NOT NULL REFERENCES field_defs(id),
  old_num REAL, old_text TEXT, new_num REAL, new_text TEXT,
  edited_at TEXT NOT NULL, device_id TEXT
);

CREATE TABLE expected_chips (                   -- Check-In queue, from an imported list
  id TEXT PRIMARY KEY, chip_type_id TEXT NOT NULL REFERENCES chip_types(id),
  chip_code TEXT NOT NULL, list_name TEXT, position INTEGER,
  checked_in_at TEXT, created_at TEXT, device_id TEXT
);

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
  step_stable_name TEXT NOT NULL,               -- survives setup versions (e.g. Grind & Polish)
  version INTEGER NOT NULL,
  values_json TEXT NOT NULL,                    -- {field stable_key: preset value}, phase presets, switch points (e.g. 9→3 at 30±10, 3→0.5 at ~10)
  change_note TEXT,
  created_at TEXT, device_id TEXT,
  UNIQUE (chip_type_id, step_stable_name, version)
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
SELECT r.id, c.chip_code, c.status,
       MAX(CASE WHEN fd.stable_key = :k1 THEN v.value_num END) AS k1,
       MAX(CASE WHEN fd.stable_key = :k2 THEN v.value_text END) AS k2
FROM records r
JOIN chips c        ON c.record_id = r.id
JOIN field_values v ON v.record_id = r.id
JOIN field_defs fd  ON fd.id = v.field_def_id
WHERE r.kind = 'chip' AND r.chip_type_id = :type AND r.deleted = 0
GROUP BY r.id;
```

Python uses the same shape: `pandas.pivot_table` on an exported snapshot.

Derived numbers (never stored): removal per pass = previous reading − this reading (first pass: `run_slots.start_um`); pass average = mean over readings in that pass; pass rate per recipe = finished chips (checked out / check-out vs fail) by `recipe_id`; fail events = fails + rework events. The sample dataset (`design/2026-11-23-phone-v1/sample-data/`) shows the expected results.

## Backups

1. **On app close, before every migration and before every import:** `VACUUM INTO 'snapshots/<timestamp>.db'`, then `PRAGMA integrity_check` on the snapshot. Keep a rotating set (e.g. last 10 + one per week).
2. **Off-device:** copy snapshots (never the live `.db`, `-wal`, `-shm`) to a synced folder on Windows, or share from Android.
3. **Restore:** pick a snapshot, check integrity, swap it in with the app's DB closed.
4. **Later sync:** export a change log of rows with `updated_at` after the last exchange; merge per row with last-write-wins on `updated_at`, ties broken by `device_id`.
