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
 * (one row per slot reading), raw values and field definitions, so an export doubles as a backup.
 */
export async function buildExportSheets(db: Db): Promise<XlsxSheet[]> {
  const sheets: XlsxSheet[] = [];
  const names = new Set<string>();
  const types = await db.q('SELECT id, name FROM chip_types WHERE deleted = 0 ORDER BY created_at, rowid');
  const toolRows = await db.q('SELECT id, label FROM tools');
  const tools = new Map(toolRows.map((r) => [str(r, 'id'), str(r, 'label')]));
  const photoRows = await db.q('SELECT id, rel_path FROM photos');
  const photos = new Map(photoRows.map((r) => [str(r, 'id'), str(r, 'rel_path')]));

  for (const t of types) {
    const setup = await db.setup(str(t, 'id') as ChipTypeId);
    sheets.push(await chipSheet(db, setup, sheetName(setup.chipType.name, names), tools, photos));
    sheets.push(await passSheet(db, setup, sheetName(`${setup.chipType.name} passes`, names), tools, photos));
  }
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

  const head: Cell[] = ['Chip ID', 'Chip name', 'Status', 'Reason', 'Rework count', 'Recipe', 'Setup version', 'Created at', 'Updated at'];
  for (const f of cols) head.push(header(f, f.scope === 'step' && f.stepRole ? stepName.get(f.stepRole) : undefined));
  if (readingDef) head.push(`${header(readingDef)} · latest`);
  const rows: Cell[][] = [head];
  for (const c of chips) {
    const row: Cell[] = [c.code, c.name, c.status, eventReason(setup, c.lastEvent, c.lastReasonKey), c.reworkCount, c.recipeId ? (recipes.get(c.recipeId) ?? null) : null, versions.get(c.setupVersionId) ?? null, c.createdAt, c.updatedAt];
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

async function passSheet(db: Db, setup: Setup, name: string, tools: Map<string, string>, photos: Map<string, string>): Promise<XlsxSheet> {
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
        row.push(p.at, run.edited.has(p.id) ? 'edited' : null);
        rows.push(row);
      }
    }
  }
  return { name, rows };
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
