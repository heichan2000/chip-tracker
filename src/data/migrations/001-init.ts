/**
 * v1 schema. Structure is fixed, content is user-defined: every user field value is a row in
 * field_values. Setup tables are copied per setup version; records point at the version they
 * were logged with. Counts and totals are never stored.
 * One statement per string (the Rust side runs one statement per call).
 */
const SYNC = `created_at TEXT NOT NULL, updated_at TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0`;

export const migration001: string[] = [
  `CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT)`,

  // ---------- Setup ----------
  `CREATE TABLE chip_types (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, template_key TEXT,
    current_setup_version_id TEXT REFERENCES setup_versions(id),
    ${SYNC})`,
  `CREATE UNIQUE INDEX chip_types_by_name ON chip_types(name COLLATE NOCASE) WHERE deleted = 0`,

  `CREATE TABLE setup_versions (
    id TEXT PRIMARY KEY, chip_type_id TEXT NOT NULL REFERENCES chip_types(id),
    version INTEGER NOT NULL, notes TEXT,
    ${SYNC},
    UNIQUE (chip_type_id, version))`,

  `CREATE TABLE materials (id TEXT PRIMARY KEY, name TEXT NOT NULL, ${SYNC})`,
  `CREATE UNIQUE INDEX materials_by_name ON materials(name COLLATE NOCASE) WHERE deleted = 0`,

  `CREATE TABLE layer_defs (
    id TEXT PRIMARY KEY, setup_version_id TEXT NOT NULL REFERENCES setup_versions(id),
    stable_key TEXT NOT NULL, position INTEGER NOT NULL, label TEXT,
    material_id TEXT REFERENCES materials(id),
    ${SYNC},
    UNIQUE (setup_version_id, stable_key))`,

  `CREATE TABLE step_defs (
    id TEXT PRIMARY KEY, setup_version_id TEXT NOT NULL REFERENCES setup_versions(id),
    stable_key TEXT NOT NULL, position INTEGER NOT NULL, name TEXT NOT NULL, description TEXT,
    mode TEXT NOT NULL CHECK (mode IN ('per_chip','fixture','fixture_run','check')),
    role TEXT NOT NULL CHECK (role IN ('check_in','mount','run','final','check_out')),
    ${SYNC},
    UNIQUE (setup_version_id, stable_key), UNIQUE (setup_version_id, role))`,

  `CREATE TABLE phase_defs (
    id TEXT PRIMARY KEY, step_def_id TEXT NOT NULL REFERENCES step_defs(id),
    stable_key TEXT NOT NULL, position INTEGER NOT NULL, label TEXT NOT NULL,
    one_at_a_time INTEGER NOT NULL DEFAULT 0,
    ${SYNC},
    UNIQUE (step_def_id, stable_key))`,

  // Choice lists belong to a chip type and are not versioned: items are only added or hidden,
  // keys never change, so old values always resolve.
  `CREATE TABLE choice_lists (
    id TEXT PRIMARY KEY, chip_type_id TEXT NOT NULL REFERENCES chip_types(id),
    stable_key TEXT NOT NULL, name TEXT NOT NULL,
    purpose TEXT CHECK (purpose IN ('reject_reason','fail_reason','defect_type') OR purpose IS NULL),
    ${SYNC},
    UNIQUE (chip_type_id, stable_key))`,
  `CREATE TABLE choice_items (
    id TEXT PRIMARY KEY, list_id TEXT NOT NULL REFERENCES choice_lists(id),
    key TEXT NOT NULL, label TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0,
    ${SYNC},
    UNIQUE (list_id, key))`,

  `CREATE TABLE field_defs (
    id TEXT PRIMARY KEY, setup_version_id TEXT NOT NULL REFERENCES setup_versions(id),
    stable_key TEXT NOT NULL,
    scope TEXT NOT NULL CHECK (scope IN ('chip','layer','step','pass_batch','pass_slot','polish')),
    step_def_id TEXT REFERENCES step_defs(id),
    label TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('number','choice','text','passfail','photo','tool','calc')),
    unit TEXT, spec_min REAL, spec_max REAL,
    options_json TEXT,
    role TEXT CHECK (role IN ('input','outcome') OR role IS NULL),
    binding TEXT CHECK (binding IN ('start_um','remaining_um','duration','film') OR binding IS NULL),
    sort INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0,
    ${SYNC},
    UNIQUE (setup_version_id, stable_key))`,
  `CREATE INDEX field_defs_by_version ON field_defs(setup_version_id, scope, sort)`,
  `CREATE UNIQUE INDEX field_defs_by_binding ON field_defs(setup_version_id, binding) WHERE binding IS NOT NULL`,

  // ---------- Fixtures, tools, recipes ----------
  `CREATE TABLE fixtures (
    id TEXT PRIMARY KEY, chip_type_id TEXT NOT NULL REFERENCES chip_types(id),
    label TEXT NOT NULL, slots INTEGER NOT NULL CHECK (slots > 0),
    ${SYNC})`,
  `CREATE UNIQUE INDEX fixtures_by_label ON fixtures(label COLLATE NOCASE) WHERE deleted = 0`,

  `CREATE TABLE tool_types (
    id TEXT PRIMARY KEY, stable_key TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
    usage_unit TEXT NOT NULL DEFAULT 'uses' CHECK (usage_unit IN ('uses','passes','minutes')),
    ${SYNC})`,
  // phase_key: the film phase a film belongs to (e.g. a 9 µm film), so pass entry can pick it.
  `CREATE TABLE tools (
    id TEXT PRIMARY KEY, tool_type_id TEXT NOT NULL REFERENCES tool_types(id),
    label TEXT NOT NULL, barcode TEXT, phase_key TEXT,
    in_service_at TEXT, retired_at TEXT, notes TEXT,
    ${SYNC})`,

  `CREATE TABLE recipes (
    id TEXT PRIMARY KEY, chip_type_id TEXT NOT NULL REFERENCES chip_types(id),
    step_key TEXT NOT NULL, version INTEGER NOT NULL,
    values_json TEXT NOT NULL, change_note TEXT,
    ${SYNC},
    UNIQUE (chip_type_id, step_key, version))`,

  // ---------- Records ----------
  `CREATE TABLE records (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('chip','layer','step','run','pass','slot_reading')),
    parent_id TEXT REFERENCES records(id),
    chip_type_id TEXT NOT NULL REFERENCES chip_types(id),
    setup_version_id TEXT NOT NULL REFERENCES setup_versions(id),
    def_key TEXT,
    chip_id TEXT REFERENCES records(id),
    seq INTEGER,
    ${SYNC})`,
  `CREATE INDEX records_by_parent ON records(parent_id, kind, seq)`,
  `CREATE INDEX records_by_chip ON records(chip_id, kind)`,

  `CREATE TABLE chips (
    record_id TEXT PRIMARY KEY REFERENCES records(id),
    chip_code TEXT NOT NULL, chip_name TEXT,
    status TEXT NOT NULL CHECK (status IN ('expected','waiting_mount','on_fixture','final','check_out','checked_out','fail','rejected')),
    run_id TEXT REFERENCES runs(id), slot INTEGER,
    recipe_id TEXT REFERENCES recipes(id),
    updated_at TEXT NOT NULL, device_id TEXT NOT NULL)`,
  `CREATE UNIQUE INDEX chips_by_code ON chips(chip_code COLLATE NOCASE)`,
  `CREATE INDEX chips_by_status ON chips(status)`,

  `CREATE TABLE runs (
    id TEXT PRIMARY KEY REFERENCES records(id),
    fixture_id TEXT NOT NULL REFERENCES fixtures(id),
    chip_type_id TEXT NOT NULL REFERENCES chip_types(id),
    recipe_id TEXT REFERENCES recipes(id),
    phase_key TEXT,
    started_at TEXT NOT NULL, ended_at TEXT,
    updated_at TEXT NOT NULL, device_id TEXT NOT NULL)`,
  `CREATE UNIQUE INDEX runs_one_open_per_fixture ON runs(fixture_id) WHERE ended_at IS NULL`,

  `CREATE TABLE run_slots (
    run_id TEXT NOT NULL REFERENCES runs(id), slot INTEGER NOT NULL,
    chip_id TEXT NOT NULL REFERENCES records(id),
    off_status TEXT CHECK (off_status IN ('stand_by','rework','fail','unmounted') OR off_status IS NULL),
    off_after_pass INTEGER, off_at TEXT,
    updated_at TEXT NOT NULL, device_id TEXT NOT NULL,
    PRIMARY KEY (run_id, slot))`,

  // Every status change of a chip: the lifecycle log behind rework counts, reasons and the timeline.
  `CREATE TABLE chip_events (
    id TEXT PRIMARY KEY, chip_id TEXT NOT NULL REFERENCES records(id),
    type TEXT NOT NULL, from_status TEXT, to_status TEXT NOT NULL,
    reason_key TEXT, note TEXT,
    run_id TEXT REFERENCES runs(id), slot INTEGER, pass_no INTEGER,
    step_record_id TEXT REFERENCES records(id),
    at TEXT NOT NULL,
    ${SYNC})`,
  `CREATE INDEX chip_events_by_chip ON chip_events(chip_id, at)`,
  `CREATE INDEX chip_events_by_type ON chip_events(type, at)`,

  `CREATE TABLE field_values (
    record_id TEXT NOT NULL REFERENCES records(id),
    field_def_id TEXT NOT NULL REFERENCES field_defs(id),
    value_num REAL, value_text TEXT, value_ref TEXT,
    planned_num REAL, planned_text TEXT, deviation_reason TEXT,
    updated_at TEXT NOT NULL, device_id TEXT NOT NULL,
    PRIMARY KEY (record_id, field_def_id)) WITHOUT ROWID`,
  `CREATE INDEX values_by_field_num ON field_values(field_def_id, value_num)`,
  `CREATE INDEX values_by_field_text ON field_values(field_def_id, value_text)`,
  `CREATE INDEX values_by_ref ON field_values(value_ref) WHERE value_ref IS NOT NULL`,

  `CREATE TABLE value_edits (
    id TEXT PRIMARY KEY,
    record_id TEXT NOT NULL REFERENCES records(id), field_def_id TEXT NOT NULL REFERENCES field_defs(id),
    old_num REAL, old_text TEXT, old_ref TEXT, new_num REAL, new_text TEXT, new_ref TEXT,
    edited_at TEXT NOT NULL, device_id TEXT NOT NULL)`,
  `CREATE INDEX value_edits_by_record ON value_edits(record_id)`,

  `CREATE TABLE expected_lists (
    id TEXT PRIMARY KEY, chip_type_id TEXT NOT NULL REFERENCES chip_types(id),
    name TEXT NOT NULL, imported_at TEXT NOT NULL,
    ${SYNC})`,
  `CREATE TABLE expected_chips (
    id TEXT PRIMARY KEY, list_id TEXT NOT NULL REFERENCES expected_lists(id),
    chip_id TEXT NOT NULL REFERENCES records(id), position INTEGER NOT NULL,
    checked_in_at TEXT,
    ${SYNC})`,
  `CREATE INDEX expected_by_list ON expected_chips(list_id, position)`,

  // ---------- Photos, views ----------
  `CREATE TABLE photos (
    id TEXT PRIMARY KEY, chip_id TEXT REFERENCES records(id), record_id TEXT REFERENCES records(id),
    field_def_id TEXT REFERENCES field_defs(id),
    sha256 TEXT NOT NULL, rel_path TEXT NOT NULL, bytes INTEGER,
    kind TEXT, labels_json TEXT, taken_at TEXT NOT NULL,
    ${SYNC})`,
  `CREATE INDEX photos_by_chip ON photos(chip_id)`,

  `CREATE TABLE saved_views (
    id TEXT PRIMARY KEY, chip_type_id TEXT REFERENCES chip_types(id), name TEXT NOT NULL, config_json TEXT NOT NULL,
    ${SYNC})`,
];
