/**
 * Operators: who logged each row (docs/2026-11-24-sync-and-operators-design.md, section 7).
 * Additive only: a new table and a nullable operator_id next to every device_id. Rows logged
 * before this have operator_id NULL and show no name (rule 8: never guess one).
 * The operator id is UUIDv5 of the name (src/data/identity.ts), so sync keeps it without a re-key.
 */
export const TABLES_WITH_DEVICE_ID = [
  'chip_types', 'setup_versions', 'materials', 'layer_defs', 'step_defs', 'phase_defs', 'choice_lists', 'choice_items',
  'field_defs', 'fixtures', 'tool_types', 'tools', 'recipes', 'records', 'chips', 'runs', 'run_slots', 'chip_events',
  'field_values', 'value_edits', 'expected_lists', 'expected_chips', 'photos', 'saved_views',
] as const;

export const migration002: string[] = [
  `CREATE TABLE operators (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, device_id TEXT NOT NULL,
    operator_id TEXT REFERENCES operators(id), deleted INTEGER NOT NULL DEFAULT 0)`,
  ...TABLES_WITH_DEVICE_ID.map((t) => `ALTER TABLE ${t} ADD COLUMN operator_id TEXT REFERENCES operators(id)`),
];
