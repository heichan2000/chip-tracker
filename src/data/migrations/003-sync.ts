/**
 * Sync (docs/2026-11-24-sync-and-operators-design.md, section 8): the schema half.
 * Three table rebuilds drop constraints that two devices can break between them: the version UNIQUE
 * on setup_versions and recipes, and the off_status CHECK on run_slots (a slot whose mount lost a
 * fork is 'void'). Every rebuild copies the rows with their rowids and keeps foreign keys on;
 * they are deferred, so the commit checks every reference.
 * The re-key and the backfills are planned in TypeScript from the legacy rows (rekey.ts).
 */
const SYNC = `created_at TEXT NOT NULL, updated_at TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0`;
const OP = `operator_id TEXT REFERENCES operators(id)`;

function rebuild(tbl: string, create: string, cols: string, indexes: string[] = []): string[] {
  return [
    `CREATE TEMP TABLE copy_${tbl} AS SELECT rowid AS rid, ${cols} FROM ${tbl}`,
    `DROP TABLE ${tbl}`,
    create,
    `INSERT INTO ${tbl} (rowid, ${cols}) SELECT rid, ${cols} FROM temp.copy_${tbl} ORDER BY rid`,
    `DROP TABLE temp.copy_${tbl}`,
    ...indexes,
  ];
}

/** Every table with a device_id gets an hlc, except field_values: a first value is ordered by its record. */
export const TABLES_WITH_HLC = [
  'chip_types', 'materials', 'layer_defs', 'step_defs', 'phase_defs', 'choice_lists', 'choice_items', 'field_defs', 'fixtures',
  'tool_types', 'tools', 'records', 'chips', 'runs', 'chip_events', 'value_edits', 'expected_lists', 'expected_chips', 'photos',
  'saved_views', 'operators',
] as const;

export const migration003: string[] = [
  'PRAGMA defer_foreign_keys = ON',
  ...rebuild(
    'setup_versions',
    `CREATE TABLE setup_versions (
      id TEXT PRIMARY KEY, chip_type_id TEXT NOT NULL REFERENCES chip_types(id),
      version INTEGER NOT NULL, notes TEXT,
      ${SYNC}, ${OP},
      based_on_id TEXT REFERENCES setup_versions(id), hlc INTEGER NOT NULL DEFAULT 0)`,
    'id, chip_type_id, version, notes, created_at, updated_at, device_id, deleted, operator_id',
    ['CREATE INDEX setup_versions_by_type ON setup_versions(chip_type_id, version)'],
  ),
  ...rebuild(
    'recipes',
    `CREATE TABLE recipes (
      id TEXT PRIMARY KEY, chip_type_id TEXT NOT NULL REFERENCES chip_types(id),
      step_key TEXT NOT NULL, version INTEGER NOT NULL,
      values_json TEXT NOT NULL, change_note TEXT,
      ${SYNC}, ${OP},
      based_on_id TEXT REFERENCES recipes(id), hlc INTEGER NOT NULL DEFAULT 0)`,
    'id, chip_type_id, step_key, version, values_json, change_note, created_at, updated_at, device_id, deleted, operator_id',
    ['CREATE INDEX recipes_by_type ON recipes(chip_type_id, step_key, version)'],
  ),
  ...rebuild(
    'run_slots',
    `CREATE TABLE run_slots (
      run_id TEXT NOT NULL REFERENCES runs(id), slot INTEGER NOT NULL,
      chip_id TEXT NOT NULL REFERENCES records(id),
      off_status TEXT CHECK (off_status IN ('stand_by','rework','fail','unmounted','void') OR off_status IS NULL),
      off_after_pass INTEGER, off_at TEXT,
      updated_at TEXT NOT NULL, device_id TEXT NOT NULL, ${OP}, hlc INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (run_id, slot))`,
    'run_id, slot, chip_id, off_status, off_after_pass, off_at, updated_at, device_id, operator_id',
  ),

  // A register write. base_ids: the writes that were current on the writing device (JSON array).
  `CREATE TABLE sync_sets (
    id TEXT PRIMARY KEY, tbl TEXT NOT NULL, row_id TEXT NOT NULL, col TEXT NOT NULL, value TEXT,
    base_ids TEXT NOT NULL DEFAULT '[]', head_event_id TEXT, at TEXT NOT NULL,
    device_id TEXT NOT NULL, ${OP}, hlc INTEGER NOT NULL)`,
  'CREATE INDEX sync_sets_by_row ON sync_sets(row_id, tbl, col)',
  // An item key logged before 003 on one device resolves to its item on every device.
  `CREATE TABLE choice_aliases (
    id TEXT PRIMARY KEY, list_id TEXT NOT NULL REFERENCES choice_lists(id), from_device_id TEXT NOT NULL,
    key TEXT NOT NULL, item_id TEXT NOT NULL REFERENCES choice_items(id))`,
  'CREATE INDEX choice_aliases_by_key ON choice_aliases(list_id, key)',

  // Local, never synced.
  'CREATE TABLE sync_outbox (seq INTEGER PRIMARY KEY, tbl TEXT NOT NULL, line TEXT NOT NULL, hlc INTEGER NOT NULL)',
  'CREATE TABLE sync_parked (tbl TEXT NOT NULL, pk TEXT NOT NULL, line TEXT NOT NULL, src TEXT NOT NULL, PRIMARY KEY (tbl, pk))',
  `CREATE TABLE sync_applied (
    body_sha TEXT PRIMARY KEY, kind TEXT NOT NULL, device TEXT NOT NULL, epoch TEXT NOT NULL,
    from_seq INTEGER NOT NULL, to_seq INTEGER NOT NULL, hlc_max INTEGER NOT NULL, at TEXT NOT NULL)`,
  'CREATE TABLE sync_seen (path TEXT PRIMARY KEY, body_sha TEXT NOT NULL)',
  // Files this device wrote. content: the local copy of a relay or dump file (own files rebuild from the outbox).
  `CREATE TABLE sync_files (
    path TEXT PRIMARY KEY, file_sha TEXT NOT NULL, body_sha TEXT NOT NULL, kind TEXT NOT NULL, schema INTEGER NOT NULL,
    device TEXT NOT NULL, epoch TEXT NOT NULL, from_seq INTEGER NOT NULL, to_seq INTEGER NOT NULL, content TEXT)`,
  'CREATE TABLE sync_cards (key TEXT PRIMARY KEY, kind TEXT NOT NULL, tbl TEXT NOT NULL, row_id TEXT NOT NULL, col TEXT, detail TEXT NOT NULL)',

  ...TABLES_WITH_HLC.map((t) => `ALTER TABLE ${t} ADD COLUMN hlc INTEGER NOT NULL DEFAULT 0`),
  'ALTER TABLE chip_events ADD COLUMN base_event_id TEXT REFERENCES chip_events(id)',
  'ALTER TABLE chip_events ADD COLUMN setup_version_id TEXT REFERENCES setup_versions(id)',
  "ALTER TABLE chip_events ADD COLUMN merge_state TEXT NOT NULL DEFAULT 'applied'",
  'ALTER TABLE chips ADD COLUMN head_event_id TEXT REFERENCES chip_events(id)',
  "ALTER TABLE value_edits ADD COLUMN base_ids TEXT NOT NULL DEFAULT '[]'",
  // The first value, as the command that made the record logged it. value_* is the current value.
  'ALTER TABLE field_values ADD COLUMN first_num REAL',
  'ALTER TABLE field_values ADD COLUMN first_text TEXT',
  'ALTER TABLE field_values ADD COLUMN first_ref TEXT',
  'CREATE INDEX value_edits_by_field ON value_edits(record_id, field_def_id)',

  // Two devices can each make one of these; commands still refuse duplicates on their own device.
  'DROP INDEX chip_types_by_name',
  'CREATE INDEX chip_types_by_name ON chip_types(name COLLATE NOCASE)',
  'DROP INDEX materials_by_name',
  'CREATE INDEX materials_by_name ON materials(name COLLATE NOCASE)',
  'DROP INDEX fixtures_by_label',
  'CREATE INDEX fixtures_by_label ON fixtures(label COLLATE NOCASE)',
  'DROP INDEX runs_one_open_per_fixture',
  'CREATE INDEX runs_open_by_fixture ON runs(fixture_id) WHERE ended_at IS NULL',
];
