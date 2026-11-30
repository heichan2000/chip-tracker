import type { XlsxSheet } from '../platform/native';
import { deriveRun, loadChips, loadHeights, loadRun, loadValues, type Db } from './queries';
import { eventReason, fieldByBinding, type Setup } from './setup';
import { num, numOrNull, str, strOrNull } from './sql';
import type { ChipTypeId, FieldDef, FieldValue, RunId } from './types';
import { decodeValue, displayValue } from './values';

type Cell = string | number | null;

/** Header text for a field. Labels are kept as typed (µm stays lowercase). */
function header(def: FieldDef, prefix?: string): string {
  const base = def.unit && def.binding !== 'duration' ? `${def.label} (${def.unit})` : def.binding === 'duration' ? `${def.label} (s)` : def.label;
  return prefix ? `${prefix} · ${base}` : base;
}

function cell(def: FieldDef, v: FieldValue, tools: Map<string, string>, photos: Map<string, string>): Cell {
  if (v === null) return null;
  if (typeof v === 'number') return v;
  if (def.type === 'photo') return photos.get(v) ?? v;
  return displayValue(def, v, (id) => tools.get(id));
}

function sheetName(name: string, taken: Set<string>): string {
  let base = name.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31).trim() || 'Sheet';
  let n = base;
  for (let i = 2; taken.has(n.toLowerCase()); i++) n = `${base.slice(0, 28)} ${i}`;
  taken.add(n.toLowerCase());
  base = n;
  return base;
}

/**
 * One sheet per chip type (chips × chip/step fields, latest visit), one passes sheet per chip type
 * (one row per slot reading), every status change (Events), every correction (Edits), raw values and
 * field definitions, so an export doubles as a backup.
 */
export async function buildExportSheets(db: Db): Promise<XlsxSheet[]> {
  const sheets: XlsxSheet[] = [];
  const names = new Set<string>();
  const types = await db.q('SELECT id, name FROM chip_types WHERE deleted = 0 ORDER BY created_at, id');
  const toolRows = await db.q('SELECT id, label FROM tools');
  const tools = new Map(toolRows.map((r) => [str(r, 'id'), str(r, 'label')]));
  const photoRows = await db.q('SELECT id, rel_path FROM photos');
  const photos = new Map(photoRows.map((r) => [str(r, 'id'), str(r, 'rel_path')]));

  const editRows = await db.q('SELECT e.record_id, fd.label FROM value_edits e JOIN field_defs fd ON fd.id = e.field_def_id ORDER BY e.edited_at, e.hlc, e.id');
  const editedFields = new Map<string, string[]>(); // record id → labels of its corrected fields
  for (const r of editRows) {
    const list = editedFields.get(str(r, 'record_id')) ?? [];
    if (!list.includes(str(r, 'label'))) list.push(str(r, 'label'));
    editedFields.set(str(r, 'record_id'), list);
  }

  const setups = new Map<string, Setup>();
  for (const t of types) {
    const setup = await db.setup(str(t, 'id') as ChipTypeId);
    setups.set(setup.chipType.id, setup);
    sheets.push(await chipSheet(db, setup, sheetName(setup.chipType.name, names), tools, photos));
    sheets.push(await passSheet(db, setup, sheetName(`${setup.chipType.name} passes`, names), tools, photos, editedFields));
  }
  sheets.push(await eventsSheet(db, setups, sheetName('Events', names)));
  sheets.push(await editsSheet(db, setups, sheetName('Edits', names), tools, photos));
  sheets.push(await rawSheet(db, sheetName('Raw values', names)));
  sheets.push(await defsSheet(db, sheetName('Field definitions', names)));
  return sheets;
}

async function chipSheet(db: Db, setup: Setup, name: string, tools: Map<string, string>, photos: Map<string, string>): Promise<XlsxSheet> {
  const chips = await loadChips(db.q, 'r.chip_type_id = ?', [setup.chipType.id]);
  const stepName = new Map(setup.steps.map((s) => [s.role, s.name]));
  const cols = setup.fields.filter((f) => (f.scope === 'chip' || f.scope === 'step') && f.type !== 'calc');
  const readingDef = fieldByBinding(setup, 'remaining_um');
  const versions = new Map((await db.q('SELECT id, version FROM setup_versions WHERE chip_type_id = ?', [setup.chipType.id])).map((r) => [str(r, 'id'), num(r, 'version')]));
  const recipes = new Map((await db.q('SELECT id, version FROM recipes WHERE chip_type_id = ?', [setup.chipType.id])).map((r) => [str(r, 'id'), 'v' + num(r, 'version')]));
  const steps = await db.q("SELECT id, chip_id, def_key FROM records WHERE kind = 'step' AND chip_type_id = ? AND deleted = 0 ORDER BY created_at", [setup.chipType.id]);
  const vals = await loadValues(db.q, [...steps.map((s) => str(s, 'id')), ...chips.map((c) => c.id)]);
  const heights = await loadHeights(db.q, chips.map((c) => c.id));
  const latestStep = new Map<string, string>(); // chipId:stepKey → record id (last wins)
  for (const s of steps) latestStep.set(`${str(s, 'chip_id')}:${str(s, 'def_key')}`, str(s, 'id'));
  const stepKey = new Map(setup.steps.map((s) => [s.role, s.stableKey]));

  const finals = new Map<string, string>(); // chip id → its latest Final inspection result
  for (const e of await db.q("SELECT e.chip_id, e.type FROM chip_events e JOIN records r ON r.id = e.chip_id WHERE r.chip_type_id = ? AND e.type LIKE 'final_%' AND e.deleted = 0 AND e.merge_state = 'applied' ORDER BY e.at, e.hlc, e.id", [setup.chipType.id])) {
    const result = FINAL_RESULT[str(e, 'type')];
    if (result) finals.set(str(e, 'chip_id'), result);
  }

  const head: Cell[] = ['Chip ID', 'Chip name', 'Status', 'Reason', 'Final result', 'Rework count', 'Recipe', 'Setup version', 'Created at', 'Updated at'];
  for (const f of cols) head.push(header(f, f.scope === 'step' && f.stepRole ? stepName.get(f.stepRole) : undefined));
  if (readingDef) head.push(`${header(readingDef)} · latest`);
  const rows: Cell[][] = [head];
  for (const c of chips) {
    const row: Cell[] = [c.code, c.name, c.status, eventReason(setup, c.lastEvent, c.lastReasonKey), finals.get(c.id) ?? null, c.reworkCount, c.recipeId ? (recipes.get(c.recipeId) ?? null) : null, versions.get(c.setupVersionId) ?? null, c.createdAt, c.updatedAt];
    for (const f of cols) {
      const rid = f.scope === 'chip' ? c.id : latestStep.get(`${c.id}:${stepKey.get(f.stepRole!)}`);
      const stored = rid ? vals.get(rid)?.get(f.stableKey) : undefined;
      row.push(stored ? cell(f, decodeValue(f, stored.row), tools, photos) : null);
    }
    if (readingDef) {
      const r = heights.get(c.id)?.readings;
      row.push(r?.length ? r[r.length - 1]!.value : null);
    }
    rows.push(row);
  }
  return { name, rows };
}

async function passSheet(db: Db, setup: Setup, name: string, tools: Map<string, string>, photos: Map<string, string>, editedFields: Map<string, string[]>): Promise<XlsxSheet> {
  const batch = setup.fields.filter((f) => f.scope === 'pass_batch');
  const slot = setup.fields.filter((f) => (f.scope === 'pass_slot' || f.scope === 'polish') && f.type !== 'calc');
  const removal = setup.fields.find((f) => f.type === 'calc' && f.formula === 'removal');
  const phaseLabel = new Map((setup.steps.find((s) => s.role === 'run')?.phases ?? []).map((p) => [p.stableKey, p.label]));
  const head: Cell[] = ['Chip ID', 'Fixture', 'Run started', 'Pass', 'Film phase', 'Slot', ...batch.map((f) => header(f)), ...slot.map((f) => header(f))];
  if (removal) head.push(header(removal));
  head.push('Logged at', 'Edited');
  const rows: Cell[][] = [head];
  const runIds = await db.q('SELECT ru.id FROM runs ru JOIN records r ON r.id = ru.id WHERE ru.chip_type_id = ? AND r.deleted = 0 ORDER BY ru.started_at', [setup.chipType.id]);
  for (const ri of runIds) {
    const run = await loadRun(db.q, str(ri, 'id') as RunId);
    const derived = deriveRun(run);
    const vals = await loadValues(db.q, [...run.passes.map((p) => p.id as string), ...run.passes.flatMap((p) => p.readings.map((r) => r.recordId as string))]);
    for (const p of run.passes) {
      for (const r of p.readings) {
        const code = run.slots.find((s) => s.slot === r.slot)?.chipCode ?? null;
        const row: Cell[] = [code, run.fixtureLabel, run.startedAt, p.passNo, phaseLabel.get(p.phaseKey) ?? p.phaseKey, r.slot];
        for (const f of batch) {
          const s = vals.get(p.id)?.get(f.stableKey);
          row.push(s ? cell(f, decodeValue(f, s.row), tools, photos) : null);
        }
        for (const f of slot) {
          const s = vals.get(r.recordId)?.get(f.stableKey);
          row.push(s ? cell(f, decodeValue(f, s.row), tools, photos) : null);
        }
        if (removal) row.push(derived.byRecord.get(r.recordId)?.removal ?? null);
        // Edited: this reading's corrected fields, plus corrected batch values (they show on every row of the pass).
        const edited = [...new Set([...(editedFields.get(r.recordId) ?? []), ...(editedFields.get(p.id) ?? [])])];
        row.push(p.at, edited.length ? edited.join(', ') : null);
        rows.push(row);
      }
    }
  }
  return { name, rows };
}

const FINAL_RESULT: Record<string, string> = { final_pass: 'Pass', final_pass_check_out: 'Pass', final_rework: 'Rework', final_fail: 'Fail' };

/** Every chip_events row: the status history behind counts, rework and fail reasons. */
async function eventsSheet(db: Db, setups: Map<string, Setup>, name: string): Promise<XlsxSheet> {
  const rows = await db.q(
    `SELECT e.type, e.from_status, e.to_status, e.reason_key, e.note, e.slot, e.pass_no, e.at, e.deleted,
       c.chip_code, r.chip_type_id, f.label AS fixture_label, ru.started_at AS run_started, op.name AS operator_name
     FROM chip_events e JOIN records r ON r.id = e.chip_id JOIN chips c ON c.record_id = e.chip_id LEFT JOIN operators op ON op.id = e.operator_id
     LEFT JOIN runs ru ON ru.id = e.run_id LEFT JOIN fixtures f ON f.id = ru.fixture_id
     ORDER BY e.at, e.hlc, e.id`,
  );
  const out: Cell[][] = [['Chip ID', 'Chip type', 'When', 'Event', 'From', 'To', 'Reason', 'Note', 'Fixture', 'Run started', 'Slot', 'Pass', 'Deleted', 'Logged by']];
  for (const r of rows) {
    const setup = setups.get(str(r, 'chip_type_id'));
    const key = strOrNull(r, 'reason_key');
    out.push([
      str(r, 'chip_code'),
      setup?.chipType.name ?? null,
      str(r, 'at'),
      str(r, 'type'),
      strOrNull(r, 'from_status'),
      str(r, 'to_status'),
      setup ? eventReason(setup, str(r, 'type'), key) : key,
      strOrNull(r, 'note'),
      strOrNull(r, 'fixture_label'),
      strOrNull(r, 'run_started'),
      numOrNull(r, 'slot'),
      numOrNull(r, 'pass_no'),
      r['deleted'] === 1 ? 'deleted' : null,
      strOrNull(r, 'operator_name'),
    ]);
  }
  return { name, rows: out };
}

/** Every value_edits row: what was corrected, from what, to what, and when. */
async function editsSheet(db: Db, setups: Map<string, Setup>, name: string, tools: Map<string, string>, photos: Map<string, string>): Promise<XlsxSheet> {
  const rows = await db.q(
    `SELECT e.old_num, e.old_text, e.old_ref, e.new_num, e.new_text, e.new_ref, e.edited_at,
       fd.stable_key, fd.label, fd.type, x.kind, x.seq, x.def_key, x.chip_type_id, p.seq AS pass_seq, c.chip_code, f.label AS fixture_label,
       (SELECT name FROM operators op WHERE op.id = e.operator_id) AS operator_name
     FROM value_edits e JOIN field_defs fd ON fd.id = e.field_def_id JOIN records x ON x.id = e.record_id
     LEFT JOIN records p ON p.id = x.parent_id AND x.kind = 'slot_reading'
     LEFT JOIN runs ru ON ru.id = CASE WHEN x.kind = 'pass' THEN x.parent_id WHEN x.kind = 'slot_reading' THEN p.parent_id END
     LEFT JOIN fixtures f ON f.id = ru.fixture_id
     LEFT JOIN chips c ON c.record_id = COALESCE(x.chip_id, CASE WHEN x.kind = 'chip' THEN x.id END)
     ORDER BY e.edited_at, e.hlc, e.id`,
  );
  const out: Cell[][] = [['Chip ID', 'Record', 'Field', 'Old', 'New', 'Edited at', 'Logged by']];
  for (const r of rows) {
    const setup = setups.get(str(r, 'chip_type_id'));
    const def = setup?.fields.find((f) => f.stableKey === str(r, 'stable_key'));
    const value = (side: 'old' | 'new'): Cell => {
      const raw = { value_num: r[`${side}_num`] ?? null, value_text: r[`${side}_text`] ?? null, value_ref: r[`${side}_ref`] ?? null };
      const v = decodeValue({ type: str(r, 'type') as FieldDef['type'] }, raw);
      return def ? cell(def, v, tools, photos) : v;
    };
    const kind = str(r, 'kind');
    const fixture = strOrNull(r, 'fixture_label') ?? 'run';
    const record =
      kind === 'slot_reading'
        ? `${fixture} · pass ${numOrNull(r, 'pass_seq') ?? '—'} · slot ${numOrNull(r, 'seq') ?? '—'}`
        : kind === 'pass'
          ? `${fixture} · pass ${numOrNull(r, 'seq') ?? '—'}`
          : kind === 'step'
            ? (setup?.steps.find((st) => st.stableKey === strOrNull(r, 'def_key'))?.name ?? strOrNull(r, 'def_key') ?? 'step')
            : kind;
    out.push([strOrNull(r, 'chip_code'), record, str(r, 'label'), value('old'), value('new'), str(r, 'edited_at'), strOrNull(r, 'operator_name')]);
  }
  return { name, rows: out };
}

async function rawSheet(db: Db, name: string): Promise<XlsxSheet> {
  const rows = await db.q(
    `SELECT ct.name AS chip_type, c.chip_code, r.kind, r.def_key, r.seq, p.seq AS pass_seq, p.def_key AS pass_phase,
       fd.stable_key, fd.label, fd.type, fd.unit, fv.value_num, fv.value_text, fv.value_ref, fv.planned_num, fv.planned_text, fv.deviation_reason,
       sv.version, r.created_at
     FROM field_values fv JOIN records r ON r.id = fv.record_id JOIN field_defs fd ON fd.id = fv.field_def_id
     JOIN setup_versions sv ON sv.id = r.setup_version_id JOIN chip_types ct ON ct.id = r.chip_type_id
     LEFT JOIN records p ON p.id = r.parent_id AND r.kind = 'slot_reading'
     LEFT JOIN chips c ON c.record_id = COALESCE(r.chip_id, CASE WHEN r.kind = 'chip' THEN r.id END)
     WHERE r.deleted = 0 ORDER BY ct.name, r.created_at, fd.sort`,
  );
  const out: Cell[][] = [
    ['Chip type', 'Chip ID', 'Record', 'Step / phase', 'Pass', 'Slot', 'Field key', 'Field', 'Type', 'Unit', 'Number', 'Text', 'Ref', 'Planned number', 'Planned text', 'Deviation reason', 'Setup version', 'Logged at'],
  ];
  for (const r of rows) {
    const kind = str(r, 'kind');
    out.push([
      str(r, 'chip_type'),
      strOrNull(r, 'chip_code'),
      kind,
      kind === 'slot_reading' ? strOrNull(r, 'pass_phase') : strOrNull(r, 'def_key'),
      kind === 'slot_reading' ? numOrNull(r, 'pass_seq') : kind === 'pass' ? numOrNull(r, 'seq') : null,
      kind === 'slot_reading' ? numOrNull(r, 'seq') : null,
      str(r, 'stable_key'),
      str(r, 'label'),
      str(r, 'type'),
      strOrNull(r, 'unit'),
      numOrNull(r, 'value_num'),
      strOrNull(r, 'value_text'),
      strOrNull(r, 'value_ref'),
      numOrNull(r, 'planned_num'),
      strOrNull(r, 'planned_text'),
      strOrNull(r, 'deviation_reason'),
      num(r, 'version'),
      str(r, 'created_at'),
    ]);
  }
  return { name, rows: out };
}

async function defsSheet(db: Db, name: string): Promise<XlsxSheet> {
  const rows = await db.q(
    `SELECT ct.name AS chip_type, sv.version, fd.*, s.name AS step_name FROM field_defs fd
     JOIN setup_versions sv ON sv.id = fd.setup_version_id JOIN chip_types ct ON ct.id = sv.chip_type_id
     LEFT JOIN step_defs s ON s.id = fd.step_def_id
     WHERE ct.deleted = 0 ORDER BY ct.name, sv.version, COALESCE(s.position, 0), fd.sort`,
  );
  const out: Cell[][] = [['Chip type', 'Setup version', 'Key', 'Label', 'Type', 'Unit', 'Scope', 'Step', 'Min', 'Max', 'Options', 'Binding', 'Role', 'Hidden', 'Sort']];
  for (const r of rows) {
    out.push([
      str(r, 'chip_type'),
      num(r, 'version'),
      str(r, 'stable_key'),
      str(r, 'label'),
      str(r, 'type'),
      strOrNull(r, 'unit'),
      str(r, 'scope'),
      strOrNull(r, 'step_name'),
      numOrNull(r, 'spec_min'),
      numOrNull(r, 'spec_max'),
      strOrNull(r, 'options_json'),
      strOrNull(r, 'binding'),
      strOrNull(r, 'role'),
      r['hidden'] === 1 ? 'hidden' : null,
      num(r, 'sort'),
    ]);
  }
  return { name, rows: out };
}
