/**
 * Every table and column, by what sync does with it (design section 1). One row in a file is
 * `{"t": table, "r": file columns, "s": stamps}`:
 * - file: the fact as its writer logged it, never changed by sync. For an identity row only its key,
 *   so two devices that make the same chip write the same `r`.
 * - stamps: who made the row, where and when. They differ by device, so they sit next to the payload;
 *   a device keeps the earliest stamps it has seen ((hlc, device_id) order).
 * - registers: values people change. Each change is a sync_sets row; the column caches the latest head.
 * - caches: a fold of facts, recomputed on merge, never in a file.
 * - local: this device's bookkeeping, never in a file and never compared between devices.
 * registry.test.ts fails when a table or column in the schema is missing here.
 */
import type { SqlValue } from '../transport';
import { nameKey } from '../identity';

export interface RegisterSpec {
  col: string;
  /** The value with no writes. Undefined: the creating command always writes one (the column is NOT NULL). */
  dflt?: SqlValue;
  /** A register whose value is a row id waits for that row (parking). */
  ref?: string;
  /** Two heads that are equal under this test are not a card. */
  quiet?: (a: SqlValue, b: SqlValue) => boolean;
  /** No column caches it; it is folded where it is read (fork picks, the current recipe). */
  virtual?: boolean;
}

export interface TableSpec {
  pk: string[];
  /** Deterministic ids (design section 3): two devices create one row. */
  identity: boolean;
  file: string[];
  stamps: string[];
  registers: RegisterSpec[];
  caches: string[];
  local: string[];
  /** Foreign keys of file columns and stamps: column → table. */
  parents: Record<string, string>;
}

const STD = ['created_at', 'device_id', 'operator_id', 'hlc'];
const OP = { operator_id: 'operators' };
const sameName = (a: SqlValue, b: SqlValue) => nameKey(String(a)) === nameKey(String(b));
const deleted: RegisterSpec = { col: 'deleted', dflt: 0 };

function t(spec: Partial<TableSpec> & Pick<TableSpec, 'file'>): TableSpec {
  return { pk: ['id'], identity: false, stamps: STD, registers: [deleted], caches: [], local: ['updated_at'], ...spec, parents: { ...OP, ...spec.parents } };
}

export const SYNCED: Record<string, TableSpec> = {
  operators: t({ identity: true, file: ['id'], registers: [{ col: 'name', quiet: sameName }, { col: 'hidden', dflt: 0 }, deleted] }),
  // One row per device, its id the device id; only that device writes its label (G1).
  devices: t({ identity: true, file: ['id'], registers: [{ col: 'label' }, deleted] }),
  chip_types: t({
    identity: true,
    file: ['id'],
    stamps: [...STD, 'template_key'],
    registers: [{ col: 'name', quiet: sameName }, { col: 'current_setup_version_id', dflt: null, ref: 'setup_versions' }, { col: 'current_recipe', dflt: null, ref: 'recipes', virtual: true }, deleted],
  }),
  setup_versions: t({ file: ['id', 'chip_type_id', 'version', 'notes', 'based_on_id'], parents: { chip_type_id: 'chip_types', based_on_id: 'setup_versions' } }),
  materials: t({ identity: true, file: ['id'], registers: [{ col: 'name', quiet: sameName }, deleted] }),
  layer_defs: t({ file: ['id', 'setup_version_id', 'stable_key', 'position', 'label', 'material_id'], parents: { setup_version_id: 'setup_versions', material_id: 'materials' } }),
  step_defs: t({ file: ['id', 'setup_version_id', 'stable_key', 'position', 'name', 'description', 'mode', 'role'], parents: { setup_version_id: 'setup_versions' } }),
  phase_defs: t({ file: ['id', 'step_def_id', 'stable_key', 'position', 'label', 'one_at_a_time'], parents: { step_def_id: 'step_defs' } }),
  choice_lists: t({ identity: true, file: ['id', 'chip_type_id', 'stable_key', 'purpose'], registers: [{ col: 'name' }, deleted], parents: { chip_type_id: 'chip_types' } }),
  choice_items: t({
    identity: true,
    file: ['id', 'list_id', 'key'],
    registers: [{ col: 'label', quiet: sameName }, { col: 'sort' }, { col: 'hidden', dflt: 0 }, deleted],
    parents: { list_id: 'choice_lists' },
  }),
  choice_aliases: { pk: ['id'], identity: true, file: ['id', 'list_id', 'from_device_id', 'key', 'item_id'], stamps: [], registers: [], caches: [], local: [], parents: { list_id: 'choice_lists', item_id: 'choice_items' } },
  field_defs: t({
    file: ['id', 'setup_version_id', 'stable_key', 'scope', 'step_def_id', 'label', 'type', 'unit', 'spec_min', 'spec_max', 'options_json', 'role', 'binding', 'sort', 'hidden'],
    parents: { setup_version_id: 'setup_versions', step_def_id: 'step_defs' },
  }),
  fixtures: t({ identity: true, file: ['id', 'chip_type_id'], registers: [{ col: 'label', quiet: sameName }, { col: 'slots' }, deleted], parents: { chip_type_id: 'chip_types' } }),
  tool_types: t({ identity: true, file: ['id', 'stable_key'], registers: [{ col: 'name' }, { col: 'usage_unit' }, deleted] }),
  tools: t({ file: ['id', 'tool_type_id', 'barcode', 'phase_key', 'in_service_at', 'notes'], registers: [{ col: 'label' }, { col: 'retired_at', dflt: null }, deleted], parents: { tool_type_id: 'tool_types' } }),
  recipes: t({ file: ['id', 'chip_type_id', 'step_key', 'version', 'values_json', 'change_note', 'based_on_id'], parents: { chip_type_id: 'chip_types', based_on_id: 'recipes' } }),
  records: t({
    file: ['id', 'kind', 'parent_id', 'chip_type_id', 'setup_version_id', 'def_key', 'chip_id', 'seq'],
    parents: { parent_id: 'records', chip_type_id: 'chip_types', setup_version_id: 'setup_versions', chip_id: 'records' },
  }),
  chips: t({
    identity: true,
    pk: ['record_id'],
    file: ['record_id'],
    stamps: ['device_id', 'operator_id', 'hlc'],
    registers: [{ col: 'chip_code', quiet: sameName }, { col: 'chip_name', dflt: null }, { col: 'pick', virtual: true }],
    caches: ['status', 'run_id', 'slot', 'recipe_id', 'head_event_id', 'updated_at'],
    local: [],
    parents: { record_id: 'records' },
  }),
  runs: t({
    file: ['id', 'fixture_id', 'chip_type_id', 'recipe_id', 'started_at'],
    stamps: ['device_id', 'operator_id', 'hlc'],
    registers: [{ col: 'phase_key', dflt: null }],
    caches: ['ended_at'],
    parents: { id: 'records', fixture_id: 'fixtures', chip_type_id: 'chip_types', recipe_id: 'recipes' },
  }),
  run_slots: t({
    pk: ['run_id', 'slot'],
    file: ['run_id', 'slot', 'chip_id'],
    stamps: ['device_id', 'operator_id', 'hlc'],
    registers: [],
    caches: ['off_status', 'off_after_pass', 'off_at'],
    parents: { run_id: 'runs', chip_id: 'records' },
  }),
  chip_events: t({
    file: ['id', 'chip_id', 'type', 'from_status', 'to_status', 'reason_key', 'note', 'run_id', 'slot', 'pass_no', 'step_record_id', 'at', 'base_event_id', 'setup_version_id'],
    caches: ['merge_state'],
    parents: { chip_id: 'records', run_id: 'runs', step_record_id: 'records', base_event_id: 'chip_events', setup_version_id: 'setup_versions' },
  }),
  field_values: t({
    pk: ['record_id', 'field_def_id'],
    file: ['record_id', 'field_def_id', 'first_num', 'first_text', 'first_ref', 'planned_num', 'planned_text', 'deviation_reason'],
    stamps: ['device_id', 'operator_id'],
    registers: [],
    caches: ['value_num', 'value_text', 'value_ref'],
    parents: { record_id: 'records', field_def_id: 'field_defs' },
  }),
  value_edits: t({
    file: ['id', 'record_id', 'field_def_id', 'old_num', 'old_text', 'old_ref', 'new_num', 'new_text', 'new_ref', 'edited_at', 'base_ids'],
    stamps: ['device_id', 'operator_id', 'hlc'],
    registers: [],
    local: [],
    parents: { record_id: 'records', field_def_id: 'field_defs' },
  }),
  expected_lists: t({
    identity: true,
    file: ['id', 'chip_type_id'],
    stamps: [...STD, 'imported_at'],
    registers: [{ col: 'name', quiet: () => true }, deleted],
    parents: { chip_type_id: 'chip_types' },
  }),
  expected_chips: t({ identity: true, file: ['id', 'list_id', 'chip_id', 'position'], caches: ['checked_in_at'], parents: { list_id: 'expected_lists', chip_id: 'records' } }),
  photos: t({
    file: ['id', 'chip_id', 'record_id', 'field_def_id', 'sha256', 'rel_path', 'bytes', 'kind', 'labels_json', 'taken_at'],
    parents: { chip_id: 'records', record_id: 'records', field_def_id: 'field_defs' },
  }),
  saved_views: t({ file: ['id', 'chip_type_id'], registers: [{ col: 'name' }, { col: 'config_json' }, deleted], parents: { chip_type_id: 'chip_types' } }),
  sync_sets: t({ file: ['id', 'tbl', 'row_id', 'col', 'value', 'base_ids', 'head_event_id', 'at'], stamps: ['device_id', 'operator_id', 'hlc'], registers: [], local: [] }),
};

/** A chip's records row is identity: the chip type and version are caches, from its first event. */
export const CHIP_RECORD: TableSpec = { ...SYNCED['records']!, identity: true, file: ['id', 'kind'], caches: ['chip_type_id', 'setup_version_id'], parents: OP };

export const LOCAL_TABLES = ['app_meta', 'sync_outbox', 'sync_parked', 'sync_applied', 'sync_seen', 'sync_files', 'sync_cards'];

/** Parents first, so an outbox copy of a whole database applies in one pass. */
export const TABLE_ORDER = [
  'operators', 'devices', 'materials', 'tool_types', 'chip_types', 'setup_versions', 'step_defs', 'phase_defs', 'choice_lists', 'choice_items', 'choice_aliases',
  'field_defs', 'layer_defs', 'fixtures', 'tools', 'recipes', 'records', 'chips', 'runs', 'run_slots', 'chip_events', 'field_values', 'value_edits',
  'expected_lists', 'expected_chips', 'photos', 'saved_views', 'sync_sets',
];

export function specOf(tbl: string, row?: Record<string, unknown>): TableSpec {
  if (tbl === 'records' && row?.['kind'] === 'chip') return CHIP_RECORD;
  const s = SYNCED[tbl];
  if (!s) throw new Error(`${tbl} is not a synced table`);
  return s;
}

export function registerOf(tbl: string, col: string): RegisterSpec {
  const r = SYNCED[tbl]?.registers.find((x) => x.col === col);
  if (!r) throw new Error(`${tbl}.${col} is not a register`);
  return r;
}

/** The key of a row as one string: its id, or its key columns joined by U+001F. */
export function pkOf(spec: TableSpec, row: Record<string, unknown>): string {
  return spec.pk.map((c) => String(row[c])).join('\u001f');
}
