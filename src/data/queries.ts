import { fail } from './errors';
import { ids } from './identity';
import { REWORK_EVENTS } from './lifecycle';
import { loadSetup, type Setup } from './setup';
import { num, numOrNull, placeholders, str, strOrNull } from './sql';
import type { Row, SqlTransport, SqlValue } from './transport';
import type {
  ChipId,
  ChipStatus,
  ChipTypeId,
  FixtureId,
  PassId,
  PhaseKey,
  RecipeId,
  RecordId,
  RunId,
  SetupVersionId,
  SlotState,
} from './types';

export type Query = SqlTransport['query'];

/** Read access shared by views and commands. Setups are cached per version (versions never change). */
export interface Db {
  q: Query;
  setup(chipTypeId: ChipTypeId, versionId?: SetupVersionId): Promise<Setup>;
  invalidate(): void;
}

export function createDb(q: Query): Db {
  let cache = new Map<string, Promise<Setup>>();
  return {
    q,
    setup(chipTypeId, versionId) {
      const key = `${chipTypeId}:${versionId ?? 'current'}`;
      let p = cache.get(key);
      if (!p) {
        p = loadSetup(q, chipTypeId, versionId);
        p.catch(() => cache.delete(key));
        cache.set(key, p);
      }
      return p;
    },
    invalidate() {
      cache = new Map();
    },
  };
}

/** Runs a query with an IN list in chunks. `sql` contains `(?)` where the list goes as `IN (%)`. */
export async function queryIn(q: Query, sql: string, ids: string[], params: SqlValue[] = []): Promise<Row[]> {
  const out: Row[] = [];
  for (let i = 0; i < ids.length; i += 400) {
    const chunk = ids.slice(i, i + 400);
    out.push(...(await q(sql.replace('%', placeholders(chunk.length)), [...chunk, ...params])));
  }
  return out;
}

// ---------- Chips ----------

export interface ChipData {
  id: ChipId;
  chipTypeId: ChipTypeId;
  setupVersionId: SetupVersionId;
  createdAt: string;
  code: string;
  name: string | null;
  status: ChipStatus;
  runId: RunId | null;
  slot: number | null;
  recipeId: RecipeId | null;
  updatedAt: string;
  /** Soft-deleted: only loaded when asked for (a check-in of a deleted chip restores it). */
  deleted: boolean;
  headEventId: string | null;
  reworkCount: number;
  lastReasonKey: string | null;
  lastEvent: string | null;
}

const REWORK_IN = REWORK_EVENTS.map((e) => `'${e}'`).join(', ');

const CHIP_SELECT = `SELECT r.id, r.chip_type_id, r.setup_version_id, r.created_at, r.deleted,
  c.chip_code, c.chip_name, c.status, c.run_id, c.slot, c.recipe_id, c.updated_at, c.head_event_id,
  (SELECT COUNT(*) FROM chip_events e WHERE e.chip_id = r.id AND e.deleted = 0 AND e.merge_state = 'applied' AND e.type IN (${REWORK_IN})) AS rework_count,
  COALESCE((SELECT e.reason_key FROM chip_events e WHERE e.id = c.head_event_id),
    (SELECT e.reason_key FROM chip_events e WHERE e.chip_id = r.id AND e.deleted = 0 AND e.merge_state = 'applied' ORDER BY e.at DESC, e.hlc DESC, e.id DESC LIMIT 1)) AS last_reason,
  COALESCE((SELECT e.type FROM chip_events e WHERE e.id = c.head_event_id),
    (SELECT e.type FROM chip_events e WHERE e.chip_id = r.id AND e.deleted = 0 AND e.merge_state = 'applied' ORDER BY e.at DESC, e.hlc DESC, e.id DESC LIMIT 1)) AS last_event
  FROM chips c JOIN records r ON r.id = c.record_id WHERE 1 = 1`;

function toChip(r: Row): ChipData {
  return {
    id: str(r, 'id') as ChipId,
    chipTypeId: str(r, 'chip_type_id') as ChipTypeId,
    setupVersionId: str(r, 'setup_version_id') as SetupVersionId,
    createdAt: str(r, 'created_at'),
    code: str(r, 'chip_code'),
    name: strOrNull(r, 'chip_name'),
    status: str(r, 'status') as ChipStatus,
    runId: strOrNull(r, 'run_id') as RunId | null,
    slot: numOrNull(r, 'slot'),
    recipeId: strOrNull(r, 'recipe_id') as RecipeId | null,
    updatedAt: str(r, 'updated_at'),
    deleted: r['deleted'] === 1,
    headEventId: strOrNull(r, 'head_event_id'),
    reworkCount: num(r, 'rework_count'),
    lastReasonKey: strOrNull(r, 'last_reason'),
    lastEvent: strOrNull(r, 'last_event'),
  };
}

export async function loadChips(q: Query, where = '', params: SqlValue[] = [], opts: { withDeleted?: boolean } = {}): Promise<ChipData[]> {
  const rows = await q(`${CHIP_SELECT}${opts.withDeleted ? '' : ' AND r.deleted = 0'}${where ? ' AND ' + where : ''} ORDER BY r.created_at, c.chip_code`, params);
  return rows.map(toChip);
}

export async function loadChip(q: Query, id: ChipId): Promise<ChipData> {
  return (await loadChips(q, 'r.id = ?', [id]))[0] ?? fail('not_found', 'chip not found');
}

/** A chip by its code: the id the code computes, else (a legacy twin that kept its id) the code itself. */
export async function findChipByCode(q: Query, code: string, opts: { withDeleted?: boolean } = {}): Promise<ChipData | null> {
  return (await loadChips(q, '(r.id = ? OR c.chip_code = ? COLLATE NOCASE)', [ids.chip(code), code.trim()], opts)).sort((a, b) => Number(b.id === ids.chip(code)) - Number(a.id === ids.chip(code)))[0] ?? null;
}

// ---------- Heights: Check-In start and readings ----------

export interface HeightReading {
  runId: RunId;
  runStartedAt: string;
  passId: PassId;
  passNo: number;
  phaseKey: PhaseKey;
  slot: number;
  recordId: RecordId;
  value: number;
  at: string;
}

export interface ChipHeights {
  /** Latest Check-In pre-measure (start_um binding). */
  start: number | null;
  /** Every reading (remaining_um binding), in run then pass order. */
  readings: HeightReading[];
}

export async function loadHeights(q: Query, chipIds: ChipId[]): Promise<Map<ChipId, ChipHeights>> {
  const out = new Map<ChipId, ChipHeights>();
  for (const id of chipIds) out.set(id, { start: null, readings: [] });
  if (!chipIds.length) return out;
  const starts = await queryIn(
    q,
    `SELECT st.chip_id, fv.value_num FROM records st
     JOIN field_values fv ON fv.record_id = st.id JOIN field_defs fd ON fd.id = fv.field_def_id AND fd.binding = 'start_um'
     WHERE st.kind = 'step' AND st.deleted = 0 AND st.chip_id IN (%) ORDER BY st.created_at`,
    chipIds,
  );
  for (const r of starts) {
    const h = out.get(str(r, 'chip_id') as ChipId);
    if (h && typeof r['value_num'] === 'number') h.start = r['value_num'];
  }
  const readings = await queryIn(
    q,
    `SELECT sr.id, sr.chip_id, sr.seq AS slot, p.id AS pass_id, p.seq AS pass_no, p.def_key, p.created_at, ru.id AS run_id, ru.started_at, fv.value_num
     FROM records sr JOIN records p ON p.id = sr.parent_id JOIN runs ru ON ru.id = p.parent_id
     JOIN field_values fv ON fv.record_id = sr.id JOIN field_defs fd ON fd.id = fv.field_def_id AND fd.binding = 'remaining_um'
     WHERE sr.kind = 'slot_reading' AND sr.deleted = 0 AND p.deleted = 0 AND sr.chip_id IN (%) AND fv.value_num IS NOT NULL
     ORDER BY ru.started_at, p.seq`,
    chipIds,
  );
  for (const r of readings) {
    out.get(str(r, 'chip_id') as ChipId)?.readings.push({
      runId: str(r, 'run_id') as RunId,
      runStartedAt: str(r, 'started_at'),
      passId: str(r, 'pass_id') as PassId,
      passNo: num(r, 'pass_no'),
      phaseKey: str(r, 'def_key') as PhaseKey,
      slot: num(r, 'slot'),
      recordId: str(r, 'id') as RecordId,
      value: num(r, 'value_num'),
      at: str(r, 'created_at'),
    });
  }
  return out;
}

/** Height a chip starts a run at: its last reading on an earlier run, else the Check-In pre-measure. */
export function startFor(h: ChipHeights | undefined, run: { id: RunId; startedAt: string }): number | null {
  if (!h) return null;
  const earlier = h.readings.filter((r) => r.runId !== run.id && r.runStartedAt <= run.startedAt);
  return earlier.length ? earlier[earlier.length - 1]!.value : h.start;
}

export function latestOf(h: ChipHeights | undefined): number | null {
  if (!h || !h.readings.length) return null;
  return h.readings[h.readings.length - 1]!.value;
}

// ---------- Runs ----------

export type OffStatus = 'stand_by' | 'rework' | 'fail' | 'unmounted';

export interface RunSlotData {
  slot: number;
  chipId: ChipId;
  chipCode: string;
  offStatus: OffStatus | null;
  offAfterPass: number | null;
}

export interface PassReadingData {
  recordId: RecordId;
  chipId: ChipId;
  slot: number;
  value: number | null;
}

export interface PassData {
  id: PassId;
  passNo: number;
  phaseKey: PhaseKey;
  at: string;
  readings: PassReadingData[];
}

export interface RunData {
  id: RunId;
  fixtureId: FixtureId;
  fixtureLabel: string;
  fixtureSlots: number;
  chipTypeId: ChipTypeId;
  setupVersionId: SetupVersionId;
  recipeId: RecipeId | null;
  phaseKey: PhaseKey | null;
  startedAt: string;
  endedAt: string | null;
  slots: RunSlotData[];
  passes: PassData[];
  starts: Map<ChipId, number | null>;
  edited: Set<PassId>;
}

export async function loadRun(q: Query, runId: RunId): Promise<RunData> {
  const rows = await q(
    `SELECT ru.*, f.label AS fixture_label, f.slots AS fixture_slots, r.setup_version_id
     FROM runs ru JOIN fixtures f ON f.id = ru.fixture_id JOIN records r ON r.id = ru.id WHERE ru.id = ? AND r.deleted = 0`,
    [runId],
  );
  const r = rows[0] ?? fail('not_found', 'run not found');
  const slotRows = await q(
    'SELECT s.slot, s.chip_id, s.off_status, s.off_after_pass, c.chip_code FROM run_slots s JOIN chips c ON c.record_id = s.chip_id WHERE s.run_id = ? ORDER BY s.slot',
    [runId],
  );
  const passRows = await q(
    `SELECT p.id AS pass_id, p.seq AS pass_no, p.def_key, p.created_at, sr.id AS rec_id, sr.chip_id, sr.seq AS slot, fv.value_num
     FROM records p
     LEFT JOIN records sr ON sr.parent_id = p.id AND sr.kind = 'slot_reading' AND sr.deleted = 0
     LEFT JOIN field_values fv ON fv.record_id = sr.id AND fv.field_def_id IN (SELECT id FROM field_defs WHERE binding = 'remaining_um')
     WHERE p.parent_id = ? AND p.kind = 'pass' AND p.deleted = 0
     ORDER BY p.seq, sr.seq`,
    [runId],
  );
  const passes: PassData[] = [];
  for (const pr of passRows) {
    let p = passes[passes.length - 1];
    if (!p || p.id !== pr['pass_id']) {
      p = { id: str(pr, 'pass_id') as PassId, passNo: num(pr, 'pass_no'), phaseKey: str(pr, 'def_key') as PhaseKey, at: str(pr, 'created_at'), readings: [] };
      passes.push(p);
    }
    if (pr['rec_id'] != null) p.readings.push({ recordId: str(pr, 'rec_id') as RecordId, chipId: str(pr, 'chip_id') as ChipId, slot: num(pr, 'slot'), value: numOrNull(pr, 'value_num') });
  }
  const editRows = await q(
    `SELECT DISTINCT CASE WHEN x.kind = 'pass' THEN x.id ELSE x.parent_id END AS pass_id
     FROM value_edits e JOIN records x ON x.id = e.record_id
     WHERE (x.kind = 'pass' AND x.parent_id = ?) OR (x.kind = 'slot_reading' AND x.parent_id IN (SELECT id FROM records WHERE parent_id = ? AND kind = 'pass'))`,
    [runId, runId],
  );
  const slots: RunSlotData[] = slotRows.map((s) => ({
    slot: num(s, 'slot'),
    chipId: str(s, 'chip_id') as ChipId,
    chipCode: str(s, 'chip_code'),
    offStatus: strOrNull(s, 'off_status') as OffStatus | null,
    offAfterPass: numOrNull(s, 'off_after_pass'),
  }));
  const run = { id: runId, startedAt: str(r, 'started_at') };
  const heights = await loadHeights(q, slots.map((s) => s.chipId));
  return {
    id: runId,
    fixtureId: str(r, 'fixture_id') as FixtureId,
    fixtureLabel: str(r, 'fixture_label'),
    fixtureSlots: num(r, 'fixture_slots'),
    chipTypeId: str(r, 'chip_type_id') as ChipTypeId,
    setupVersionId: str(r, 'setup_version_id') as SetupVersionId,
    recipeId: strOrNull(r, 'recipe_id') as RecipeId | null,
    phaseKey: strOrNull(r, 'phase_key') as PhaseKey | null,
    startedAt: run.startedAt,
    endedAt: strOrNull(r, 'ended_at'),
    slots,
    passes,
    starts: new Map(slots.map((s) => [s.chipId, startFor(heights.get(s.chipId), run)])),
    edited: new Set(editRows.map((e) => str(e, 'pass_id') as PassId)),
  };
}

export async function openRunIds(q: Query): Promise<RunId[]> {
  const rows = await q('SELECT ru.id FROM runs ru JOIN records r ON r.id = ru.id WHERE ru.ended_at IS NULL AND r.deleted = 0 ORDER BY ru.started_at');
  return rows.map((r) => str(r, 'id') as RunId);
}

export async function fixtureRunCounts(q: Query): Promise<Map<string, { runs: number; openRunId: RunId | null }>> {
  const rows = await q(
    `SELECT ru.fixture_id, COUNT(*) AS n, MAX(CASE WHEN ru.ended_at IS NULL THEN ru.id END) AS open_id
     FROM runs ru JOIN records r ON r.id = ru.id WHERE r.deleted = 0 GROUP BY ru.fixture_id`,
  );
  return new Map(rows.map((r) => [str(r, 'fixture_id'), { runs: num(r, 'n'), openRunId: strOrNull(r, 'open_id') as RunId | null }]));
}

// ---------- Derived numbers on a run (never stored) ----------

const round = (x: number) => Math.round(x * 10000) / 10000;

export interface DerivedReading {
  passId: PassId;
  passNo: number;
  phaseKey: PhaseKey;
  recordId: RecordId;
  value: number | null;
  previous: number | null;
  removal: number | null;
}

export interface DerivedRun {
  bySlot: Map<number, { start: number | null; last: number | null; readings: DerivedReading[] }>;
  byRecord: Map<RecordId, DerivedReading>;
  passAvg: Map<PassId, number | null>;
}

/** removal = previous reading − this reading (first pass: run start); pass average = mean removal. */
export function deriveRun(run: RunData): DerivedRun {
  const bySlot: DerivedRun['bySlot'] = new Map();
  const byRecord = new Map<RecordId, DerivedReading>();
  for (const s of run.slots) {
    let prev = run.starts.get(s.chipId) ?? null;
    let last: number | null = null;
    const readings: DerivedReading[] = [];
    for (const p of run.passes) {
      const rd = p.readings.find((x) => x.slot === s.slot && x.chipId === s.chipId);
      if (!rd) continue;
      const d: DerivedReading = {
        passId: p.id,
        passNo: p.passNo,
        phaseKey: p.phaseKey,
        recordId: rd.recordId,
        value: rd.value,
        previous: prev,
        removal: prev != null && rd.value != null ? round(prev - rd.value) : null,
      };
      readings.push(d);
      byRecord.set(rd.recordId, d);
      if (rd.value != null) {
        prev = rd.value;
        last = rd.value;
      }
    }
    bySlot.set(s.slot, { start: run.starts.get(s.chipId) ?? null, last, readings });
  }
  const passAvg = new Map<PassId, number | null>();
  for (const p of run.passes) {
    const rem = p.readings.map((r) => byRecord.get(r.recordId)?.removal).filter((x): x is number => x != null);
    passAvg.set(p.id, rem.length ? round(rem.reduce((a, b) => a + b, 0) / rem.length) : null);
  }
  return { bySlot, byRecord, passAvg };
}

export function slotState(run: RunData, slot: number): SlotState {
  const s = run.slots.find((x) => x.slot === slot);
  if (!s) return 'empty';
  return s.offStatus ?? 'running';
}

export function runningSlots(run: RunData): RunSlotData[] {
  if (run.endedAt) return [];
  return run.slots.filter((s) => s.offStatus === null);
}

export function lastPassNo(run: RunData): number {
  return run.passes.length ? run.passes[run.passes.length - 1]!.passNo : 0;
}

// ---------- Field values on records, keyed by stable key ----------

export interface StoredRow {
  fieldDefId: string;
  stableKey: string;
  row: Row;
}

/** Values of records, keyed by record id then field stable key (so any setup version maps to current defs). */
export async function loadValues(q: Query, recordIds: string[]): Promise<Map<string, Map<string, StoredRow>>> {
  const out = new Map<string, Map<string, StoredRow>>();
  const rows = await queryIn(
    q,
    `SELECT fv.*, fd.stable_key FROM field_values fv JOIN field_defs fd ON fd.id = fv.field_def_id WHERE fv.record_id IN (%)`,
    recordIds,
  );
  for (const r of rows) {
    const rid = str(r, 'record_id');
    let m = out.get(rid);
    if (!m) out.set(rid, (m = new Map()));
    m.set(str(r, 'stable_key'), { fieldDefId: str(r, 'field_def_id'), stableKey: str(r, 'stable_key'), row: r });
  }
  return out;
}

export async function toolLabels(q: Query): Promise<Map<string, string>> {
  const rows = await q('SELECT id, label FROM tools');
  return new Map(rows.map((r) => [str(r, 'id'), str(r, 'label')]));
}
