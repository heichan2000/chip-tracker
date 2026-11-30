/**
 * Pure planners: (current state, input) → the statements of one transaction.
 * The adapter loads the state, calls one planner and runs `transport.tx` once.
 */
import { stamped, sync, touched, type Ctx } from './ctx';
import { fail } from './errors';
import { ids, nameKey } from './identity';
import { transition, type TransitionName } from './lifecycle';
import type { ChipData, RunData } from './queries';
import { lastPassNo, runningSlots } from './queries';
import { listFor, stepOf, type Recipe, type Setup } from './setup';
import { insert, set, update } from './sql';
import type { Row, SqlValue, Statement } from './transport';
import type {
  CheckInInput,
  ChipId,
  ChipStatus,
  FieldDef,
  FieldInput,
  FieldScope,
  FieldValue,
  FinalInspectionInput,
  FixtureId,
  PassId,
  PhaseKey,
  RecordId,
  RemoveChipInput,
  RunId,
  StartRunInput,
} from './types';
import { decodeValue, encodeValue, planNewValues } from './values';

// ---------- Lifecycle ----------

interface EventExtra {
  reasonKey?: string | null;
  note?: string | null;
  runId?: RunId | null;
  slot?: number | null;
  passNo?: number | null;
  stepRecordId?: RecordId | null;
  /** mount: set run/slot/recipe; leave: clear run/slot; undefined: keep. */
  place?: { runId: RunId; slot: number; recipeId: string | null } | 'clear';
}

/** One status change: validates the transition, writes chip_events and the new status. */
export function planTransition(ctx: Ctx, chip: { id: ChipId; status: ChipStatus | null }, name: TransitionName, versionId: string, extra: EventExtra = {}): { to: ChipStatus; statements: Statement[] } {
  const to = transition(chip.status, name, extra.reasonKey ?? null);
  const set: Record<string, SqlValue> = { status: to, ...touched(ctx) };
  if (extra.place === 'clear') Object.assign(set, { run_id: null, slot: null });
  else if (extra.place) Object.assign(set, { run_id: extra.place.runId, slot: extra.place.slot, recipe_id: extra.place.recipeId });
  const statements: Statement[] = [
    insert('chip_events', {
      id: ctx.id(),
      chip_id: chip.id,
      type: name,
      from_status: chip.status,
      to_status: to,
      reason_key: extra.reasonKey ?? null,
      note: extra.note ?? null,
      run_id: extra.runId ?? null,
      slot: extra.slot ?? null,
      pass_no: extra.passNo ?? null,
      step_record_id: extra.stepRecordId ?? null,
      at: ctx.now,
      setup_version_id: versionId,
      ...sync(ctx),
    }),
  ];
  if (chip.status !== null) statements.push(update('chips', set, { record_id: chip.id }));
  return { to, statements };
}

function checkReason(setup: Setup, purpose: 'reject_reason' | 'fail_reason', key: string | null | undefined): void {
  if (!key) return;
  const list = listFor(setup, purpose);
  if (!list?.items.some((i) => i.key === key)) fail('invalid_input', `unknown reason "${key}"`);
}

function defMap(fields: FieldDef[]): Map<string, FieldDef> {
  return new Map(fields.map((f) => [f.id as string, f]));
}

function stepFields(setup: Setup, scope: FieldScope, role: FieldDef['stepRole']): FieldDef[] {
  return setup.fields.filter((f) => f.scope === scope && f.stepRole === role && f.type !== 'calc');
}

function newRecord(ctx: Ctx, setup: Setup, r: { id?: string; kind: string; parentId?: string | null; chipId?: string | null; defKey?: string | null; seq?: number | null }): { id: string; statement: Statement } {
  const id = r.id ?? ctx.id();
  return {
    id,
    statement: insert('records', {
      id,
      kind: r.kind,
      parent_id: r.parentId ?? null,
      chip_type_id: setup.chipType.id,
      setup_version_id: setup.versionId,
      def_key: r.defKey ?? null,
      chip_id: r.chipId ?? null,
      seq: r.seq ?? null,
      ...sync(ctx),
    }),
  };
}

function newChip(ctx: Ctx, setup: Setup, code: string, name: string | null, status: ChipStatus): { id: ChipId; statements: Statement[] } {
  // A chip's id comes from its code (design section 3), so two devices that check one chip in hold one chip.
  const rec = newRecord(ctx, setup, { id: ids.chip(code), kind: 'chip' });
  const statements = [rec.statement, insert('chips', { record_id: rec.id, chip_code: code, chip_name: name, status, run_id: null, slot: null, recipe_id: null, ...stamped(ctx) }), set(ctx, 'chips', rec.id, 'chip_code', code)];
  if (name != null) statements.push(set(ctx, 'chips', rec.id, 'chip_name', name));
  return { id: rec.id as ChipId, statements };
}

// ---------- Expected list import ----------

const ID_HEADERS = new Set(['chipid', 'id', 'barcode', 'chip']);

function cellText(c: string | number | null | undefined): string {
  if (c == null) return '';
  if (typeof c === 'number') return Number.isFinite(c) ? String(c) : '';
  return c.trim();
}

/** Finds the chip-ID column (header chip id / id / barcode / chip, any case; else the first column). */
export function parseExpectedCells(cells: (string | number | null)[][]): { column: number; headerMatched: boolean; codes: string[]; blanks: number } {
  const header = (cells[0] ?? []).map((c) => cellText(c).toLowerCase().replace(/[\s_\-.#]+/g, ''));
  const hit = header.findIndex((h) => ID_HEADERS.has(h));
  const column = hit >= 0 ? hit : 0;
  const rows = hit >= 0 ? cells.slice(1) : cells;
  let blanks = 0;
  const codes: string[] = [];
  for (const r of rows) {
    const code = cellText(r[column]);
    if (!code) blanks++;
    else codes.push(code);
  }
  return { column, headerMatched: hit >= 0, codes, blanks };
}

/**
 * An expected list is the file (design section 3): its id comes from its codes in file order, and every
 * code gets its row at its position, known to this device or not. Only an unknown code gets a new chip.
 * known: chip ids by nameKey(code).
 */
export function planImport(ctx: Ctx, setup: Setup, listName: string, codes: string[], known: Map<string, ChipId>): { statements: Statement[]; imported: string[]; duplicates: number } {
  const inFile = new Set<string>();
  const unique = codes.filter((c) => !inFile.has(nameKey(c)) && !!inFile.add(nameKey(c)));
  const listId = ids.expectedList(setup.chipType.id, unique);
  const name = listName.trim() || 'Expected list';
  const out: Statement[] = [insert('expected_lists', { id: listId, chip_type_id: setup.chipType.id, name, imported_at: ctx.now, ...sync(ctx) }), set(ctx, 'expected_lists', listId, 'name', name)];
  const imported: string[] = [];
  let duplicates = codes.length - unique.length;
  unique.forEach((code, i) => {
    let chipId = known.get(nameKey(code));
    if (chipId) duplicates++;
    else {
      const chip = newChip(ctx, setup, code, null, 'expected');
      chipId = chip.id;
      out.push(...chip.statements, ...planTransition(ctx, { id: chip.id, status: null }, 'expect', setup.versionId).statements);
      imported.push(code);
    }
    out.push(insert('expected_chips', { id: ids.expectedChip(listId, chipId), list_id: listId, chip_id: chipId, position: i + 1, checked_in_at: null, ...sync(ctx) }));
  });
  return { statements: out, imported, duplicates };
}

// ---------- Check-In ----------

export function planCheckIn(ctx: Ctx, setup: Setup, existing: ChipData | null, expectedRowId: string | null, input: CheckInInput): { chipId: ChipId; stepRecordId: RecordId; status: ChipStatus; statements: Statement[] } {
  const code = input.chipCode.trim();
  if (!code) fail('invalid_input', 'scan or type the chip ID');
  if (existing && existing.chipTypeId !== setup.chipType.id) fail('invalid_input', `${code} belongs to another chip type`);
  const name: TransitionName = input.result === 'accept' ? 'accept' : 'reject';
  const reasonKey = input.result === 'reject' ? (input.rejectReasonKey ?? null) : null;
  checkReason(setup, 'reject_reason', reasonKey);
  const out: Statement[] = [];
  let chipId: ChipId;
  let from: ChipStatus | null = null;
  if (existing) {
    chipId = existing.id;
    from = existing.status;
    if (existing.deleted) out.push(set(ctx, 'records', chipId, 'deleted', 0));
    if (input.chipName != null) out.push(set(ctx, 'chips', chipId, 'chip_name', input.chipName));
  } else {
    const to = transition(null, name, reasonKey);
    const chip = newChip(ctx, setup, code, input.chipName ?? null, to);
    chipId = chip.id;
    out.push(...chip.statements);
  }
  const step = newRecord(ctx, setup, { kind: 'step', parentId: chipId, chipId, defKey: stepOf(setup, 'check_in').stableKey });
  out.push(step.statement);
  out.push(...planNewValues(ctx, step.id as RecordId, defMap(stepFields(setup, 'step', 'check_in')), input.values));
  const t = planTransition(ctx, { id: chipId, status: from }, name, setup.versionId, { reasonKey, stepRecordId: step.id as RecordId });
  out.push(...t.statements);
  if (expectedRowId) out.push(update('expected_chips', { checked_in_at: ctx.now, ...touched(ctx) }, { id: expectedRowId }));
  return { chipId, stepRecordId: step.id as RecordId, status: t.to, statements: out };
}

// ---------- Mount ----------

export function planStartRun(
  ctx: Ctx,
  setup: Setup,
  fixture: { id: FixtureId; chipTypeId: string; slots: number; busy: boolean; label: string },
  chips: Map<ChipId, ChipData>,
  input: StartRunInput,
  recipe: Recipe | null,
  firstPhase: PhaseKey | null,
): { runId: RunId; statements: Statement[]; chips: number } {
  if (fixture.chipTypeId !== setup.chipType.id) fail('invalid_input', `${fixture.label} is not a ${setup.chipType.name} fixture`);
  if (fixture.busy) fail('fixture_busy', `${fixture.label} is on the machine right now`);
  if (input.slots.length !== fixture.slots) fail('invalid_input', `${fixture.label} has ${fixture.slots} slots`);
  const placed = input.slots.map((id, i) => ({ id, slot: i + 1 })).filter((x): x is { id: ChipId; slot: number } => x.id !== null);
  if (!placed.length) fail('invalid_input', 'Place at least one chip first.');
  if (new Set(placed.map((p) => p.id)).size !== placed.length) fail('invalid_input', 'a chip can only be in one slot');
  const run = newRecord(ctx, setup, { kind: 'run' });
  const runId = run.id as RunId;
  const out: Statement[] = [
    run.statement,
    insert('runs', { id: runId, fixture_id: fixture.id, chip_type_id: setup.chipType.id, recipe_id: recipe?.id ?? null, phase_key: firstPhase, started_at: ctx.now, ended_at: null, ...stamped(ctx) }),
  ];
  if (firstPhase) out.push(set(ctx, 'runs', runId, 'phase_key', firstPhase));
  for (const p of placed) {
    const chip = chips.get(p.id) ?? fail('not_found', 'chip not found');
    if (chip.chipTypeId !== setup.chipType.id) fail('invalid_input', `${chip.code} is not a ${setup.chipType.name} chip`);
    out.push(insert('run_slots', { run_id: runId, slot: p.slot, chip_id: p.id, off_status: null, off_after_pass: null, off_at: null, ...stamped(ctx) }));
    out.push(...planTransition(ctx, { id: chip.id, status: chip.status }, 'mount', setup.versionId, { runId, slot: p.slot, place: { runId, slot: p.slot, recipeId: recipe?.id ?? null } }).statements);
  }
  return { runId, statements: out, chips: placed.length };
}

// ---------- Passes ----------

export function presetsFor(setup: Setup, recipe: Recipe | null, phaseKey: string): Map<string, FieldValue> {
  const presets = recipe?.values.phases[phaseKey]?.presets ?? {};
  const out = new Map<string, FieldValue>();
  for (const [stableKey, v] of Object.entries(presets)) {
    const def = setup.fields.find((f) => f.stableKey === stableKey);
    if (def && v !== null && v !== undefined) out.set(def.id, v);
  }
  return out;
}

export function planPass(
  ctx: Ctx,
  setup: Setup,
  run: RunData,
  recipe: Recipe | null,
  input: { phaseKey: PhaseKey; batch: FieldInput[]; readings: { slot: number; values: FieldInput[] }[] },
  slotScopes: FieldScope[],
): { passId: PassId; passNo: number; statements: Statement[] } {
  if (run.endedAt) fail('invalid_transition', `${run.fixtureLabel}'s run has ended`);
  const phases = stepOf(setup, 'run').phases;
  if (!phases.some((p) => p.stableKey === input.phaseKey)) fail('invalid_input', `unknown film phase ${input.phaseKey}`);
  const running = new Map(runningSlots(run).map((s) => [s.slot, s]));
  if (!running.size) fail('invalid_transition', 'No chips running on this fixture.');
  const seen = new Set<number>();
  for (const r of input.readings) {
    if (!running.has(r.slot)) fail('invalid_input', `slot ${r.slot} is not running`);
    if (seen.has(r.slot)) fail('invalid_input', `slot ${r.slot} given twice`);
    seen.add(r.slot);
  }
  const passNo = lastPassNo(run) + 1;
  const pass = newRecord(ctx, setup, { kind: 'pass', parentId: run.id, defKey: input.phaseKey, seq: passNo });
  const out: Statement[] = [pass.statement];
  out.push(...planNewValues(ctx, pass.id as RecordId, defMap(stepFields(setup, 'pass_batch', 'run')), input.batch, presetsFor(setup, recipe, input.phaseKey)));
  const slotDefs = defMap(setup.fields.filter((f) => slotScopes.includes(f.scope) && f.stepRole === 'run' && f.type !== 'calc'));
  for (const r of input.readings) {
    const s = running.get(r.slot)!;
    const rec = newRecord(ctx, setup, { kind: 'slot_reading', parentId: pass.id, chipId: s.chipId, seq: r.slot });
    out.push(rec.statement, ...planNewValues(ctx, rec.id as RecordId, slotDefs, r.values));
  }
  if (run.phaseKey !== input.phaseKey) out.push(set(ctx, 'runs', run.id, 'phase_key', input.phaseKey));
  return { passId: pass.id as PassId, passNo, statements: out };
}

// ---------- Leaving the fixture ----------

function planOff(ctx: Ctx, run: RunData, slot: number, off: 'stand_by' | 'rework' | 'fail' | 'unmounted'): Statement {
  return update('run_slots', { off_status: off, off_after_pass: lastPassNo(run) || null, off_at: ctx.now, ...touched(ctx) }, { run_id: run.id, slot });
}

function planEndRun(ctx: Ctx, run: RunData): Statement {
  return update('runs', { ended_at: ctx.now, ...touched(ctx) }, { id: run.id });
}

/** Every running chip → Final inspection; the run ends and the fixture is free. */
export function planUnmount(ctx: Ctx, run: RunData, chips: Map<ChipId, ChipData>, except: Set<number> = new Set()): { statements: Statement[]; moved: number } {
  const out: Statement[] = [];
  let moved = 0;
  for (const s of runningSlots(run)) {
    if (except.has(s.slot)) continue;
    const chip = chips.get(s.chipId) ?? fail('not_found', 'chip not found');
    out.push(planOff(ctx, run, s.slot, 'unmounted'));
    out.push(...planTransition(ctx, chip, 'unmount', run.setupVersionId, { runId: run.id, slot: s.slot, passNo: lastPassNo(run) || null, place: 'clear' }).statements);
    moved++;
  }
  out.push(planEndRun(ctx, run));
  return { statements: out, moved };
}

/** Slots polished on the run's one-at-a-time phase (a reading on a pass of that phase). */
export function polishedSlots(setup: Setup, run: RunData): Set<number> | null {
  const phase = stepOf(setup, 'run').phases.find((p) => p.stableKey === run.phaseKey);
  if (!phase?.oneAtATime) return null;
  const done = new Set<number>();
  for (const p of run.passes) if (p.phaseKey === phase.stableKey) for (const r of p.readings) done.add(r.slot);
  return done;
}

export function planRemove(ctx: Ctx, setup: Setup, run: RunData, chips: Map<ChipId, ChipData>, input: RemoveChipInput): { statements: Statement[]; chip: ChipData; status: ChipStatus; runEnded: boolean } {
  if (run.endedAt) fail('invalid_transition', `${run.fixtureLabel}'s run has ended`);
  const slot = runningSlots(run).find((s) => s.slot === input.slot) ?? fail('invalid_transition', `Slot ${input.slot} is already out of the fixture.`);
  const chip = chips.get(slot.chipId) ?? fail('not_found', 'chip not found');
  const name: TransitionName = input.outcome === 'stand_by' ? 'stand_by' : input.outcome === 'rework' ? 'remove_rework' : 'remove_fail';
  const reasonKey = input.outcome === 'stand_by' ? null : (input.reasonKey ?? null);
  checkReason(setup, 'fail_reason', reasonKey);
  const t = planTransition(ctx, chip, name, setup.versionId, { reasonKey, note: input.note ?? null, runId: run.id, slot: input.slot, passNo: lastPassNo(run) || null, place: 'clear' });
  const out: Statement[] = [planOff(ctx, run, input.slot, input.outcome), ...t.statements];
  const left = runningSlots(run).filter((s) => s.slot !== input.slot);
  let runEnded = false;
  if (!left.length) {
    out.push(planEndRun(ctx, run));
    runEnded = true;
  } else {
    // one-at-a-time polish: if every chip still on the fixture is polished, the polish is complete
    const polished = polishedSlots(setup, run);
    if (polished && left.every((s) => polished.has(s.slot))) {
      out.push(...planUnmount(ctx, run, chips, new Set([input.slot])).statements);
      runEnded = true;
    }
  }
  return { statements: out, chip, status: t.to, runEnded };
}

// ---------- Final inspection, Check-Out ----------

export function planFinal(ctx: Ctx, setup: Setup, chip: ChipData, input: FinalInspectionInput): { statements: Statement[]; status: ChipStatus } {
  const name: TransitionName = input.result === 'pass' ? (input.checkOutNow ? 'final_pass_check_out' : 'final_pass') : input.result === 'rework' ? 'final_rework' : 'final_fail';
  const reasonKey = input.result === 'pass' ? null : (input.reasonKey ?? null);
  checkReason(setup, 'fail_reason', reasonKey);
  const step = newRecord(ctx, setup, { kind: 'step', parentId: chip.id, chipId: chip.id, defKey: stepOf(setup, 'final').stableKey });
  const out: Statement[] = [step.statement, ...planNewValues(ctx, step.id as RecordId, defMap(stepFields(setup, 'step', 'final')), input.values)];
  const t = planTransition(ctx, chip, name, setup.versionId, { reasonKey, stepRecordId: step.id as RecordId });
  out.push(...t.statements);
  return { statements: out, status: t.to };
}

// ---------- Corrections ----------

export interface CorrectionTarget {
  recordId: RecordId;
  def: FieldDef;
  /** Stored row for this field's stable key on the record, if any (it may use an older version's def id). */
  existing: { fieldDefId: string; row: Row } | null;
  value: FieldValue;
}

const SCOPES_BY_KIND: Record<string, FieldScope[]> = {
  chip: ['chip'],
  layer: ['layer'],
  step: ['step'],
  pass: ['pass_batch'],
  slot_reading: ['pass_slot', 'polish'],
};

export function planCorrections(ctx: Ctx, targets: (CorrectionTarget & { recordKind: string })[]): { statements: Statement[]; changed: { recordId: RecordId; def: FieldDef; old: FieldValue; new: FieldValue }[] } {
  const out: Statement[] = [];
  const changed: { recordId: RecordId; def: FieldDef; old: FieldValue; new: FieldValue }[] = [];
  const touchedRecords = new Set<string>();
  for (const t of targets) {
    if (!(SCOPES_BY_KIND[t.recordKind] ?? []).includes(t.def.scope)) fail('invalid_input', `${t.def.label} is not logged on this record`);
    if (t.def.type === 'calc') fail('invalid_input', `${t.def.label} is calculated`);
    const next = encodeValue(t.def, t.value);
    const oldValue = t.existing ? decodeValue(t.def, t.existing.row) : null;
    const newValue = next.value_num ?? next.value_text ?? next.value_ref;
    if (oldValue === newValue) continue;
    const old = t.existing?.row;
    const defId = t.existing?.fieldDefId ?? t.def.id;
    if (t.existing) out.push(update('field_values', { ...next, ...touched(ctx) }, { record_id: t.recordId, field_def_id: defId }));
    // A first value for a blank field is a correction: the edit below is the fact, this row only caches it.
    else out.push(insert('field_values', { record_id: t.recordId, field_def_id: defId, ...next, planned_num: null, planned_text: null, deviation_reason: null, updated_at: ctx.now, device_id: ctx.deviceId, operator_id: ctx.operatorId }, { cache: true }));
    out.push(
      insert('value_edits', {
        id: ctx.id(),
        record_id: t.recordId,
        field_def_id: defId,
        old_num: (old?.['value_num'] as number | null | undefined) ?? null,
        old_text: (old?.['value_text'] as string | null | undefined) ?? null,
        old_ref: (old?.['value_ref'] as string | null | undefined) ?? null,
        new_num: next.value_num,
        new_text: next.value_text,
        new_ref: next.value_ref,
        edited_at: ctx.now,
        device_id: ctx.deviceId,
        operator_id: ctx.operatorId,
        hlc: ctx.hlc(),
      }),
    );
    if (!touchedRecords.has(t.recordId)) {
      touchedRecords.add(t.recordId);
      out.push(update('records', { ...touched(ctx) }, { id: t.recordId }));
    }
    changed.push({ recordId: t.recordId, def: t.def, old: oldValue, new: newValue });
  }
  return { statements: out, changed };
}
