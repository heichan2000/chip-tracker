/** View models. Everything here is computed from records on read; nothing is a stored total. */
import { fail } from './errors';
import { FAIL_EVENTS, IN_PROGRESS, badgeOf } from './lifecycle';
import { polishedSlots } from './commands';
import {
  deriveRun,
  fixtureRunCounts,
  latestOf,
  loadChip,
  loadChips,
  loadHeights,
  loadRun,
  loadValues,
  openRunIds,
  queryIn,
  runningSlots,
  slotState,
  startFor,
  toolLabels,
  type ChipData,
  type Db,
  type RunData,
  type StoredRow,
} from './queries';
import { entryFields, fieldByBinding, listFor, loadRecipes, phaseViews, reasonLabel, stepViews, type Recipe, type Setup } from './setup';
import { num, numOrNull, str, strOrNull } from './sql';
import type { Labels } from './sync/labels';
import { isOpenCard } from './sync/recompute';
import type { Row } from './transport';
import type {
  AnalyzeView,
  ChipDetailView,
  ChipId,
  ChipRow,
  ChipsFilter,
  ChipsView,
  ChoiceOption,
  ChipTypeId,
  ChipTypeSummary,
  CheckInSessionRow,
  CheckInView,
  EditLogEntry,
  ExpectedChipRef,
  FieldDef,
  FieldInput,
  FieldValue,
  FieldValueView,
  FinalInspectionView,
  FixtureId,
  FixtureRunView,
  FixtureView,
  GrindPolishView,
  HomeView,
  MountView,
  NextAction,
  PassEntryView,
  PassId,
  PassSummary,
  PassView,
  PhaseKey,
  PhaseView,
  PhotoId,
  PolishView,
  RecipeId,
  RecipeView,
  RecordId,
  RunCard,
  RunId,
  RunSlotView,
  ScanResult,
  SetupView,
  SetupVersionId,
  StepRole,
  TimelineItem,
  ToolId,
  ToolRef,
  ToolView,
  ToolsView,
} from './types';
import { decodeValue, displayValue, formatNumber, valueView } from './values';

const ROUTE: StepRole[] = ['check_in', 'mount', 'run', 'final', 'check_out'];
/** The route step where an ending event happens. */
const FAIL_STEP: Record<string, StepRole> = { reject: 'check_in', remove_fail: 'run', final_fail: 'final' };
const DEFAULT_STEP_NAMES: Record<StepRole, string> = { check_in: 'Check-In', mount: 'Mount', run: 'Grind & Polish', final: 'Final inspection', check_out: 'Check-Out' };

export function localDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function startOfLocalDay(d: Date): string {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).toISOString();
}

async function chipTypeIds(db: Db): Promise<ChipTypeId[]> {
  const rows = await db.q('SELECT id FROM chip_types WHERE deleted = 0 ORDER BY created_at, id');
  return rows.map((r) => str(r, 'id') as ChipTypeId);
}

async function recipeById(db: Db, chipTypeId: ChipTypeId, id: RecipeId | null): Promise<Recipe | null> {
  if (!id) return null;
  return (await loadRecipes(db.q, chipTypeId)).find((r) => r.id === id) ?? null;
}

async function fixtures(db: Db, chipTypeId?: ChipTypeId): Promise<(FixtureView & { chipTypeId: ChipTypeId })[]> {
  const rows = await db.q(
    `SELECT id, chip_type_id, label, slots FROM fixtures WHERE deleted = 0 ${chipTypeId ? 'AND chip_type_id = ?' : ''} ORDER BY label`,
    chipTypeId ? [chipTypeId] : [],
  );
  const counts = await fixtureRunCounts(db.q);
  return rows.map((r) => {
    const c = counts.get(str(r, 'id'));
    return {
      id: str(r, 'id') as FixtureId,
      chipTypeId: str(r, 'chip_type_id') as ChipTypeId,
      label: str(r, 'label'),
      slots: num(r, 'slots'),
      runs: c?.runs ?? 0,
      busy: !!c?.openRunId,
      openRunId: c?.openRunId ?? null,
    };
  });
}

// ---------- Setup ----------

/**
 * A setup by version id, or by number. Two devices can make the same number (design section 3), so a number
 * names the current version when it has that number, else the earliest version with it.
 */
export async function setupView(db: Db, chipTypeId: ChipTypeId, version?: number | SetupVersionId): Promise<SetupView> {
  let versionId: SetupVersionId | undefined;
  if (typeof version === 'string') versionId = version;
  else if (version !== undefined) {
    const rows = await db.q(
      'SELECT v.id FROM setup_versions v JOIN chip_types ct ON ct.id = v.chip_type_id WHERE v.chip_type_id = ? AND v.version = ? ORDER BY v.id = ct.current_setup_version_id DESC, v.hlc, v.device_id',
      [chipTypeId, version],
    );
    versionId = rows[0] ? (str(rows[0], 'id') as SetupVersionId) : fail('not_found', `no setup v${version}`);
  }
  const s = await db.setup(chipTypeId, versionId);
  // Old item keys resolve inside the data layer; screens see only the items.
  const shown = (items: ChoiceOption[]) => items.filter((i) => !i.aliasOf);
  const mats = await db.q('SELECT id, name FROM materials WHERE deleted = 0 ORDER BY name');
  return {
    chipType: s.chipType,
    versionId: s.versionId,
    version: s.version,
    steps: stepViews(s),
    fields: s.fields.map((f) => ({ ...f, options: shown(f.options) })),
    layers: s.layers,
    choiceLists: s.lists.map((l) => ({ ...l, items: shown(l.items) })),
    fixtures: (await fixtures(db, chipTypeId)).map(({ chipTypeId: _c, ...f }) => f),
    materials: mats.map((m) => ({ id: str(m, 'id') as SetupView['materials'][number]['id'], name: str(m, 'name') })),
    recipe: s.recipe ? { id: s.recipe.id, version: s.recipe.version, label: s.recipe.label } : null,
  };
}

export async function chipTypeSummaries(db: Db): Promise<ChipTypeSummary[]> {
  const out: ChipTypeSummary[] = [];
  const fx = await fixtures(db);
  for (const id of await chipTypeIds(db)) {
    const s = await db.setup(id);
    const n = await db.q('SELECT COUNT(*) AS n FROM records WHERE kind = ? AND chip_type_id = ? AND deleted = 0', ['chip', id]);
    out.push({ ...s.chipType, setupVersion: s.version, steps: s.steps.length, fixtures: fx.filter((f) => f.chipTypeId === id).length, chips: num(n[0]!, 'n') });
  }
  return out;
}

// ---------- Shared bits ----------

interface RunContext {
  run: RunData;
  setup: Setup;
  recipe: Recipe | null;
  phases: PhaseView[];
  phase: PhaseView | null;
  derived: ReturnType<typeof deriveRun>;
}

async function runContext(db: Db, runId: RunId): Promise<RunContext> {
  const run = await loadRun(db.q, runId);
  const setup = await db.setup(run.chipTypeId);
  const recipe = await recipeById(db, run.chipTypeId, run.recipeId);
  const phases = phaseViews(setup, recipe);
  return { run, setup, recipe, phases, phase: phases.find((p) => p.key === run.phaseKey) ?? null, derived: deriveRun(run) };
}

function nearOf(phase: PhaseView | null, v: number | null): boolean {
  return v != null && phase?.switchAt != null && v <= phase.switchAt;
}

function nearSlots(c: RunContext): number[] {
  return runningSlots(c.run)
    .filter((s) => nearOf(c.phase, c.derived.bySlot.get(s.slot)?.last ?? null))
    .map((s) => s.slot);
}

function switchTarget(c: RunContext): PhaseView | null {
  if (!c.phase) return null;
  return c.phases.find((p) => p.position > c.phase!.position && p.used) ?? null;
}

/** Values of a record mapped onto current field defs by stable key. Hidden fields show only when they hold data. */
function valuesFor(recordId: RecordId, defs: FieldDef[], stored: Map<string, StoredRow> | undefined, tools: Map<string, string>): FieldValueView[] {
  return defs
    .filter((d) => d.type !== 'calc' && (!d.hidden || stored?.has(d.stableKey)))
    .map((d) => valueView(recordId, d, stored?.get(d.stableKey)?.row, (id) => tools.get(id)));
}

function recipeRef(r: Recipe | null) {
  return r ? { id: r.id, version: r.version, label: r.label } : null;
}

function nowText(setup: Setup, c: ChipData, extra: { fixtureLabel?: string | null; last?: number | null }): string {
  const unit = fieldByBinding(setup, 'remaining_um')?.unit ?? null;
  switch (c.status) {
    case 'expected':
      return 'Expected · not checked in yet';
    case 'waiting_mount':
      return c.reworkCount ? 'Rework · waiting to mount' : 'Waiting to mount';
    case 'on_fixture':
      return `${extra.fixtureLabel ?? 'On a fixture'} · slot ${c.slot ?? '—'}${extra.last != null ? ` · ${formatNumber(extra.last, unit)} left` : ''}`;
    case 'final':
      return 'Waiting final inspection';
    case 'check_out':
      return 'Passed · waiting check-out';
    case 'checked_out':
      return 'Checked out · in MES';
    case 'fail': {
      const r = reasonLabel(setup, 'fail_reason', c.lastReasonKey);
      return r ? `Fail · ${r}` : 'Fail';
    }
    case 'rejected': {
      const r = reasonLabel(setup, 'reject_reason', c.lastReasonKey);
      return r ? `Rejected at Check-In · ${r}` : 'Rejected at Check-In';
    }
  }
}

function nextActionOf(c: ChipData, fixtureLabel: string | null, terminal: NextAction | null): NextAction | null {
  switch (c.status) {
    case 'expected':
      return { kind: 'check_in', label: 'START CHECK-IN', chipTypeId: c.chipTypeId };
    case 'waiting_mount':
      return { kind: 'mount', label: 'MOUNT THIS CHIP', chipTypeId: c.chipTypeId };
    case 'on_fixture':
      return c.runId ? { kind: 'open_run', label: `OPEN RUN · ${fixtureLabel ?? ''}`.trim(), runId: c.runId, slot: c.slot ?? 1 } : null;
    case 'final':
      return { kind: 'final', label: 'INSPECT NOW' };
    case 'check_out':
      return { kind: 'check_out', label: 'CHECK OUT' };
    default:
      return terminal;
  }
}

async function fixtureLabelsByRun(db: Db): Promise<Map<string, string>> {
  const rows = await db.q('SELECT ru.id, f.label FROM runs ru JOIN fixtures f ON f.id = ru.fixture_id WHERE ru.ended_at IS NULL');
  return new Map(rows.map((r) => [str(r, 'id'), str(r, 'label')]));
}

async function toolUses(db: Db): Promise<Map<string, number>> {
  const rows = await db.q(
    `SELECT fv.value_ref AS id, COUNT(*) AS n FROM field_values fv
     JOIN field_defs fd ON fd.id = fv.field_def_id JOIN records r ON r.id = fv.record_id
     WHERE fd.type = 'tool' AND r.deleted = 0 AND fv.value_ref IS NOT NULL GROUP BY fv.value_ref`,
  );
  return new Map(rows.map((r) => [str(r, 'id'), num(r, 'n')]));
}

export async function toolsList(db: Db): Promise<ToolView[]> {
  const uses = await toolUses(db);
  const rows = await db.q('SELECT t.*, tt.stable_key AS type_key FROM tools t JOIN tool_types tt ON tt.id = t.tool_type_id WHERE t.deleted = 0 ORDER BY t.label');
  return rows.map((r) => ({
    toolId: str(r, 'id') as ToolId,
    label: str(r, 'label'),
    toolTypeKey: str(r, 'type_key'),
    phaseKey: strOrNull(r, 'phase_key') as PhaseKey | null,
    uses: uses.get(str(r, 'id')) ?? 0,
    inServiceAt: strOrNull(r, 'in_service_at'),
    retiredAt: strOrNull(r, 'retired_at'),
  }));
}

/** The in-service tool of a type for a phase: not retired, latest in service first. */
function inServiceFor(tools: ToolView[], typeKey: string | null, phaseKey: string): ToolRef | null {
  if (!typeKey) return null;
  const t = tools
    .filter((x) => x.toolTypeKey === typeKey && x.phaseKey === phaseKey && !x.retiredAt)
    .sort((a, b) => (b.inServiceAt ?? '').localeCompare(a.inServiceAt ?? ''))[0];
  return t ? { toolId: t.toolId, label: t.label, uses: t.uses } : null;
}

// ---------- Home ----------

export async function home(db: Db, now: Date): Promise<HomeView> {
  const types = await chipTypeIds(db);
  const statusRows = await db.q('SELECT c.status, COUNT(*) AS n FROM chips c JOIN records r ON r.id = c.record_id WHERE r.deleted = 0 GROUP BY c.status');
  const byStatus = new Map(statusRows.map((r) => [str(r, 'status'), num(r, 'n')]));
  const rw = await db.q(
    `SELECT COUNT(*) AS n FROM chips c JOIN records r ON r.id = c.record_id WHERE r.deleted = 0 AND c.status = 'waiting_mount'
     AND EXISTS (SELECT 1 FROM chip_events e WHERE e.chip_id = c.record_id AND e.deleted = 0 AND e.merge_state = 'applied' AND e.type IN ('remove_rework','final_rework'))`,
  );
  const failedForRework = num(rw[0]!, 'n');
  const names = { ...DEFAULT_STEP_NAMES };
  if (types[0]) for (const s of (await db.setup(types[0])).steps) names[s.role] = s.name;
  const runs = await Promise.all((await openRunIds(db.q)).map((id) => runContext(db, id)));
  const counts: Record<StepRole, number> = {
    check_in: byStatus.get('expected') ?? 0,
    mount: (byStatus.get('waiting_mount') ?? 0) - failedForRework,
    run: byStatus.get('on_fixture') ?? 0,
    final: byStatus.get('final') ?? 0,
    check_out: byStatus.get('check_out') ?? 0,
  };
  return {
    today: localDate(now),
    fixturesRunning: runs.length,
    steps: ROUTE.map((role) => ({ role, label: names[role], count: counts[role] })),
    failedForRework,
    nearSwitch: runs.reduce((n, c) => n + nearSlots(c).length, 0),
    chipTypes: types.length,
  };
}

// ---------- Check-In ----------

interface ExpectedRow {
  rowId: string;
  listId: string;
  listName: string;
  chipId: ChipId;
  chipCode: string;
  status: string;
}

async function expectedRows(db: Db, chipTypeId?: ChipTypeId): Promise<ExpectedRow[]> {
  const rows = await db.q(
    `SELECT ec.id, ec.list_id, l.name, ec.chip_id, c.chip_code, c.status FROM expected_chips ec
     JOIN expected_lists l ON l.id = ec.list_id JOIN chips c ON c.record_id = ec.chip_id JOIN records r ON r.id = ec.chip_id
     WHERE ec.deleted = 0 AND l.deleted = 0 AND r.deleted = 0 ${chipTypeId ? 'AND l.chip_type_id = ?' : ''}
     ORDER BY l.imported_at, l.id, ec.position`,
    chipTypeId ? [chipTypeId] : [],
  );
  return rows.map((r) => ({ rowId: str(r, 'id'), listId: str(r, 'list_id'), listName: str(r, 'name'), chipId: str(r, 'chip_id') as ChipId, chipCode: str(r, 'chip_code'), status: str(r, 'status') }));
}

export async function expectedProgress(
  db: Db,
  chipTypeId: ChipTypeId,
): Promise<{ current: ExpectedChipRef | null; upcoming: ExpectedChipRef[]; progress: { done: number; total: number } | null; allDone: boolean }> {
  const rows = await expectedRows(db, chipTypeId);
  const cur = rows.find((r) => r.status === 'expected');
  const listId = cur?.listId ?? rows[rows.length - 1]?.listId;
  if (!listId) return { current: null, upcoming: [], progress: null, allDone: false };
  const inList = rows.filter((r) => r.listId === listId);
  const done = inList.filter((r) => r.status !== 'expected').length;
  const ref = (r: (typeof rows)[number]): ExpectedChipRef => ({ chipId: r.chipId, chipCode: r.chipCode, listName: r.listName });
  return {
    current: cur ? ref(cur) : null,
    upcoming: inList.filter((r) => r.status === 'expected').map(ref),
    progress: { done, total: inList.length },
    allDone: !cur,
  };
}

export async function checkInSessionRow(db: Db, setup: Setup, eventId: string): Promise<CheckInSessionRow> {
  return (await sessionRows(db, setup, 'e.id = ?', [eventId]))[0] ?? fail('not_found', 'check-in not found');
}

async function sessionRows(db: Db, setup: Setup, where: string, params: (string | number)[]): Promise<CheckInSessionRow[]> {
  const rows = await db.q(
    `SELECT e.id, e.chip_id, e.type, e.reason_key, e.at, e.step_record_id, c.chip_code FROM chip_events e
     JOIN chips c ON c.record_id = e.chip_id JOIN records r ON r.id = e.chip_id
     WHERE r.deleted = 0 AND e.deleted = 0 AND e.type IN ('accept','reject') AND ${where} ORDER BY e.at DESC, e.hlc DESC, e.id DESC`,
    params,
  );
  const startDef = fieldByBinding(setup, 'start_um');
  const vals = await loadValues(db.q, rows.map((r) => strOrNull(r, 'step_record_id')).filter((x): x is string => !!x));
  return rows.map((r) => {
    const stored = startDef ? vals.get(strOrNull(r, 'step_record_id') ?? '')?.get(startDef.stableKey) : undefined;
    const start = stored && startDef ? decodeValue(startDef, stored.row) : null;
    const accepted = r['type'] === 'accept';
    return {
      chipId: str(r, 'chip_id') as ChipId,
      chipCode: str(r, 'chip_code'),
      result: accepted ? 'accepted' : 'rejected',
      start: typeof start === 'number' ? start : null,
      startUnit: startDef?.unit ?? null,
      startLabel: startDef?.label ?? null,
      reasonLabel: accepted ? null : reasonLabel(setup, 'reject_reason', strOrNull(r, 'reason_key')),
      at: str(r, 'at'),
    };
  });
}

export async function defaultCheckInType(db: Db): Promise<ChipTypeId | null> {
  const next = (await expectedRows(db)).find((r) => r.status === 'expected');
  if (next) {
    const rows = await db.q('SELECT chip_type_id FROM records WHERE id = ?', [next.chipId]);
    return str(rows[0]!, 'chip_type_id') as ChipTypeId;
  }
  return (await chipTypeIds(db))[0] ?? null;
}

export async function checkInView(db: Db, now: Date, chipTypeId?: ChipTypeId): Promise<CheckInView> {
  const typeId = chipTypeId ?? (await defaultCheckInType(db));
  if (!typeId) return { chipType: null, current: null, upcoming: [], progress: null, allDone: false, fields: [], rejectReasons: [], rejectReasonListId: null, session: [] };
  const setup = await db.setup(typeId);
  const p = await expectedProgress(db, typeId);
  const list = listFor(setup, 'reject_reason');
  return {
    chipType: setup.chipType,
    ...p,
    fields: entryFields(setup, 'step', 'check_in'),
    rejectReasons: list?.items.filter((i) => !i.hidden) ?? [],
    rejectReasonListId: list?.id ?? null,
    session: await sessionRows(db, setup, 'r.chip_type_id = ? AND e.at >= ?', [typeId, startOfLocalDay(now)]),
  };
}

// ---------- Mount ----------

export async function mountView(db: Db, chipTypeId: ChipTypeId): Promise<MountView> {
  const setup = await db.setup(chipTypeId);
  const chips = await loadChips(db.q, "r.chip_type_id = ? AND c.status = 'waiting_mount'", [chipTypeId]);
  const heights = await loadHeights(db.q, chips.map((c) => c.id));
  const startDef = fieldByBinding(setup, 'start_um');
  const order = chips
    .map((c, i) => ({ c, i }))
    .sort((a, b) => b.c.reworkCount - a.c.reworkCount || a.c.updatedAt.localeCompare(b.c.updatedAt) || a.i - b.i)
    .map((x) => x.c);
  return {
    chipType: setup.chipType,
    fixtures: (await fixtures(db, chipTypeId)).map(({ chipTypeId: _c, ...f }) => f),
    waiting: order.map((c) => {
      const h = heights.get(c.id);
      return {
        chipId: c.id,
        chipCode: c.code,
        reworkCount: c.reworkCount,
        reasonLabel: c.reworkCount ? reasonLabel(setup, 'fail_reason', c.lastReasonKey) : null,
        start: latestOf(h) ?? h?.start ?? null,
        unit: startDef?.unit ?? null,
        startLabel: startDef?.label ?? null,
      };
    }),
  };
}

// ---------- Grind & Polish, fixture run ----------

function runCard(c: RunContext): RunCard {
  const slots = Array.from({ length: c.run.fixtureSlots }, (_, i) => ({ slot: i + 1, state: slotState(c.run, i + 1) }));
  const n = (s: string) => slots.filter((x) => x.state === s).length;
  return {
    runId: c.run.id,
    fixtureId: c.run.fixtureId,
    fixtureLabel: c.run.fixtureLabel,
    chipType: c.setup.chipType,
    phase: c.phase,
    passes: c.run.passes.length,
    recipe: recipeRef(c.recipe),
    slots,
    counts: { running: n('running'), standBy: n('stand_by'), rework: n('rework'), fail: n('fail') },
    nearSwitch: nearSlots(c).length,
  };
}

export async function grindPolishView(db: Db): Promise<GrindPolishView> {
  const runs = await Promise.all((await openRunIds(db.q)).map((id) => runContext(db, id)));
  const cards = runs.map(runCard);
  return { runs: cards, chipsOnMachine: cards.reduce((a, c) => a + c.counts.running, 0), nearSwitch: cards.reduce((a, c) => a + c.nearSwitch, 0) };
}

async function passSummaries(db: Db, c: RunContext): Promise<PassSummary[]> {
  const vals = await loadValues(db.q, c.run.passes.map((p) => p.id));
  const tools = await toolLabels(db.q);
  const batchDefs = c.setup.fields.filter((f) => f.scope === 'pass_batch');
  const by = new Map(
    (await queryIn(db.q, `SELECT r.id, op.name FROM records r JOIN operators op ON op.id = r.operator_id WHERE r.id IN (%)`, c.run.passes.map((p) => p.id as string))).map((r) => [str(r, 'id'), str(r, 'name')]),
  );
  return [...c.run.passes].reverse().map((p) => {
    const phase = c.phases.find((x) => x.key === p.phaseKey);
    return {
      passId: p.id,
      passNo: p.passNo,
      phaseKey: p.phaseKey,
      phaseLabel: phase?.label ?? p.phaseKey,
      at: p.at,
      readings: p.readings.length,
      avgRemoval: c.derived.passAvg.get(p.id) ?? null,
      edited: c.run.edited.has(p.id),
      oneAtATime: !!phase?.oneAtATime && p.readings.length === 1,
      batch: valuesFor(p.id as string as RecordId, batchDefs, vals.get(p.id), tools),
      by: by.get(p.id) ?? null,
    };
  });
}

export async function fixtureRunView(db: Db, runId: RunId): Promise<FixtureRunView> {
  const c = await runContext(db, runId);
  const slots: RunSlotView[] = Array.from({ length: c.run.fixtureSlots }, (_, i) => {
    const slot = i + 1;
    const s = c.run.slots.find((x) => x.slot === slot);
    const d = c.derived.bySlot.get(slot);
    const state = slotState(c.run, slot);
    const nRead = d?.readings.filter((r) => r.value != null).length ?? 0;
    return {
      slot,
      chipId: s?.chipId ?? null,
      chipCode: s?.chipCode ?? null,
      state,
      start: d?.start ?? null,
      last: d?.last ?? null,
      near: state === 'running' && nearOf(c.phase, d?.last ?? null),
      offAfterPass: s?.offAfterPass ?? null,
      removedPerPass: d && d.start != null && d.last != null && nRead ? Math.round(((d.start - d.last) / nRead) * 10000) / 10000 : null,
      readings: (d?.readings ?? []).map((r) => ({ passId: r.passId, passNo: r.passNo, phaseKey: r.phaseKey, value: r.value, removal: r.removal })),
    };
  });
  const last = c.run.passes.length ? c.run.passes[c.run.passes.length - 1]!.passNo : 0;
  return {
    runId,
    fixtureId: c.run.fixtureId,
    fixtureLabel: c.run.fixtureLabel,
    chipType: c.setup.chipType,
    setupVersion: c.setup.version,
    recipe: recipeRef(c.recipe),
    startedAt: c.run.startedAt,
    endedAt: c.run.endedAt,
    passCount: c.run.passes.length,
    nextPassNo: last + 1,
    phases: c.phases,
    currentPhase: c.phase,
    readingField: fieldByBinding(c.setup, 'remaining_um'),
    slots,
    running: runningSlots(c.run).length,
    nearSlots: nearSlots(c),
    switchTo: switchTarget(c),
    passes: await passSummaries(db, c),
    polish: c.phases.find((p) => p.isPolish) ?? null,
  };
}

function mapInputs(stored: Map<string, StoredRow> | undefined, defs: FieldDef[]): FieldInput[] {
  const out: FieldInput[] = [];
  for (const d of defs) {
    const s = stored?.get(d.stableKey);
    if (!s) continue;
    const v = decodeValue(d, s.row);
    if (v !== null) out.push({ fieldDefId: d.id, value: v });
  }
  return out;
}

export async function passEntryView(db: Db, runId: RunId): Promise<PassEntryView> {
  const c = await runContext(db, runId);
  const batchFields = entryFields(c.setup, 'pass_batch', 'run');
  const filmField = fieldByBinding(c.setup, 'film');
  const tools = await toolsList(db);
  const prev = c.run.passes[c.run.passes.length - 1];
  const prevVals = prev ? await loadValues(db.q, [prev.id]) : new Map();
  const presets: Record<string, FieldInput[]> = {};
  const filmByPhase: Record<string, ToolRef | null> = {};
  for (const p of c.phases) {
    filmByPhase[p.key] = inServiceFor(tools, filmField?.toolTypeKey ?? null, p.key);
    const pr = c.recipe?.values.phases[p.key]?.presets ?? {};
    presets[p.key] = Object.entries(pr)
      .map(([k, v]) => ({ def: c.setup.fields.find((f) => f.stableKey === k), v }))
      .filter((x): x is { def: FieldDef; v: FieldValue } => !!x.def && x.v != null)
      .map((x) => ({ fieldDefId: x.def.id, value: x.v }));
  }
  return {
    runId,
    fixtureLabel: c.run.fixtureLabel,
    chipType: c.setup.chipType,
    passNo: (prev?.passNo ?? 0) + 1,
    phaseKey: c.run.phaseKey,
    phases: c.phases,
    batchFields,
    slotFields: entryFields(c.setup, 'pass_slot', 'run'),
    readingField: fieldByBinding(c.setup, 'remaining_um'),
    durationField: fieldByBinding(c.setup, 'duration'),
    filmField,
    filmByPhase,
    lastPass: prev ? { passNo: prev.passNo, phaseKey: prev.phaseKey, values: mapInputs(prevVals.get(prev.id), batchFields) } : null,
    presets,
    slots: runningSlots(c.run).map((s) => ({ slot: s.slot, chipId: s.chipId, chipCode: s.chipCode, last: c.derived.bySlot.get(s.slot)?.last ?? c.run.starts.get(s.chipId) ?? null })),
  };
}

async function editLog(db: Db, setup: Setup, recordIds: string[], slotOf: Map<string, number>): Promise<EditLogEntry[]> {
  const rows = await queryIn(
    db.q,
    `SELECT e.*, fd.stable_key, op.name AS operator_name FROM value_edits e JOIN field_defs fd ON fd.id = e.field_def_id LEFT JOIN operators op ON op.id = e.operator_id
     WHERE e.record_id IN (%) ORDER BY e.edited_at DESC, e.hlc DESC, e.id DESC`,
    recordIds,
  );
  const tools = await toolLabels(db.q);
  const out: EditLogEntry[] = [];
  for (const r of rows) {
    const def = setup.fields.find((f) => f.stableKey === r['stable_key']);
    if (!def) continue;
    const pick = (p: 'old' | 'new'): FieldValue => decodeValue(def, { value_num: r[`${p}_num`] ?? null, value_text: r[`${p}_text`] ?? null, value_ref: r[`${p}_ref`] ?? null });
    const o = pick('old');
    const n = pick('new');
    out.push({
      at: str(r, 'edited_at'),
      recordId: str(r, 'record_id') as RecordId,
      fieldLabel: def.label,
      unit: def.unit,
      slot: slotOf.get(str(r, 'record_id')) ?? null,
      old: o,
      new: n,
      oldDisplay: displayValue(def, o, (id) => tools.get(id)),
      newDisplay: displayValue(def, n, (id) => tools.get(id)),
      by: strOrNull(r, 'operator_name'),
    });
  }
  return out;
}

export async function passView(db: Db, passId: PassId): Promise<PassView> {
  const rows = await db.q("SELECT parent_id FROM records WHERE id = ? AND kind = 'pass' AND deleted = 0", [passId]);
  const runId = rows[0] ? (str(rows[0], 'parent_id') as RunId) : fail('not_found', 'pass not found');
  const c = await runContext(db, runId);
  const p = c.run.passes.find((x) => x.id === passId)!;
  const phase = c.phases.find((x) => x.key === p.phaseKey);
  const recIds = [p.id as string, ...p.readings.map((r) => r.recordId as string)];
  const vals = await loadValues(db.q, recIds);
  const tools = await toolLabels(db.q);
  const readingDef = fieldByBinding(c.setup, 'remaining_um');
  const slotDefs = c.setup.fields.filter((f) => (f.scope === 'pass_slot' || f.scope === 'polish') && f.binding !== 'remaining_um');
  const slotOf = new Map(p.readings.map((r) => [r.recordId as string, r.slot]));
  return {
    passId,
    runId,
    fixtureLabel: c.run.fixtureLabel,
    chipType: c.setup.chipType,
    passNo: p.passNo,
    phaseKey: p.phaseKey,
    phaseLabel: phase?.label ?? p.phaseKey,
    at: p.at,
    oneAtATime: !!phase?.oneAtATime && p.readings.length === 1,
    edited: c.run.edited.has(passId),
    isLatest: c.run.passes[c.run.passes.length - 1]?.id === passId,
    batch: valuesFor(passId as string as RecordId, c.setup.fields.filter((f) => f.scope === 'pass_batch'), vals.get(passId), tools),
    readings: p.readings.map((r) => {
      const d = c.derived.byRecord.get(r.recordId);
      const code = c.run.slots.find((s) => s.slot === r.slot)?.chipCode ?? '';
      return {
        slot: r.slot,
        chipId: r.chipId,
        chipCode: code,
        recordId: r.recordId,
        readingFieldId: readingDef?.id ?? null,
        value: r.value,
        previous: d?.previous ?? null,
        removal: d?.removal ?? null,
        values: valuesFor(r.recordId, slotDefs, vals.get(r.recordId), tools),
      };
    }),
    avgRemoval: c.derived.passAvg.get(passId) ?? null,
    edits: await editLog(db, c.setup, recIds, slotOf),
  };
}

export async function polishView(db: Db, runId: RunId): Promise<PolishView> {
  const c = await runContext(db, runId);
  const polished = polishedSlots(c.setup, c.run) ?? new Set<number>();
  const running = runningSlots(c.run);
  const nowSlot = running.find((s) => !polished.has(s.slot));
  const filmField = fieldByBinding(c.setup, 'film');
  const tools = await toolsList(db);
  return {
    runId,
    fixtureLabel: c.run.fixtureLabel,
    chipType: c.setup.chipType,
    phase: c.phase,
    queue: running.map((s) => ({ slot: s.slot, chipId: s.chipId, chipCode: s.chipCode, state: polished.has(s.slot) ? 'done' : s === nowSlot ? 'now' : 'stand_by' })),
    current: nowSlot ? { slot: nowSlot.slot, chipId: nowSlot.chipId, chipCode: nowSlot.chipCode, last: c.derived.bySlot.get(nowSlot.slot)?.last ?? null } : null,
    position: nowSlot ? running.indexOf(nowSlot) + 1 : running.length,
    finished: !!c.run.endedAt || (running.length > 0 && !nowSlot),
    batchFields: entryFields(c.setup, 'pass_batch', 'run'),
    chipFields: entryFields(c.setup, 'polish', 'run'),
    durationField: fieldByBinding(c.setup, 'duration'),
    filmField,
    film: c.phase ? inServiceFor(tools, filmField?.toolTypeKey ?? null, c.phase.key) : null,
  };
}

// ---------- Final inspection ----------

export async function finalInspectionView(db: Db, checkOutNowDefault: boolean, chipId?: ChipId): Promise<FinalInspectionView> {
  const waiting = await loadChips(db.q, "c.status = 'final'");
  waiting.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  const cur = waiting.find((c) => c.id === chipId) ?? waiting[0];
  const setup = cur ? await db.setup(cur.chipTypeId) : null;
  const list = setup ? listFor(setup, 'fail_reason') : null;
  const outs = await loadChips(db.q, "c.status = 'check_out'");
  outs.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  const names = new Map<string, string>();
  for (const c of [...waiting, ...outs]) if (!names.has(c.chipTypeId)) names.set(c.chipTypeId, (await db.setup(c.chipTypeId)).chipType.name);
  return {
    current: cur && setup ? { chipId: cur.id, chipCode: cur.code, chipType: setup.chipType, reworkCount: cur.reworkCount } : null,
    waiting: waiting.length,
    queue: waiting.map((c) => ({ chipId: c.id, chipCode: c.code, chipType: { id: c.chipTypeId, name: names.get(c.chipTypeId) ?? '' } })),
    fields: setup ? entryFields(setup, 'step', 'final') : [],
    failReasons: list?.items.filter((i) => !i.hidden) ?? [],
    failReasonListId: list?.id ?? null,
    checkOutNowDefault,
    checkOut: outs.map((c) => ({ chipId: c.id, chipCode: c.code, chipType: { id: c.chipTypeId, name: names.get(c.chipTypeId) ?? '' }, passedAt: c.updatedAt })),
  };
}

// ---------- Chips ----------

async function setupsFor(db: Db, chips: ChipData[]): Promise<Map<string, Setup>> {
  const m = new Map<string, Setup>();
  for (const c of chips) if (!m.has(c.chipTypeId)) m.set(c.chipTypeId, await db.setup(c.chipTypeId));
  return m;
}

export async function chipsView(db: Db, filter: ChipsFilter = {}): Promise<ChipsView> {
  const q = (filter.query ?? '').trim().toLowerCase();
  const group = filter.group ?? 'all';
  let chips = await loadChips(db.q, filter.chipTypeId && filter.chipTypeId !== 'all' ? 'r.chip_type_id = ?' : '', filter.chipTypeId && filter.chipTypeId !== 'all' ? [filter.chipTypeId] : []);
  const withCard = (await chipCards(db)).byChip;
  chips = chips.filter((c) => {
    if (q && !c.code.toLowerCase().includes(q) && !(c.name ?? '').toLowerCase().includes(q)) return false;
    switch (group) {
      case 'card':
        return withCard.has(c.id);
      case 'in_progress':
        return IN_PROGRESS.includes(c.status);
      case 'rework':
        return c.reworkCount > 0;
      case 'done':
        return c.status === 'checked_out';
      case 'fail_reject':
        return c.status === 'fail' || c.status === 'rejected';
      default:
        return true;
    }
  });
  chips.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.code.localeCompare(a.code));
  const setups = await setupsFor(db, chips);
  const onFx = chips.filter((c) => c.status === 'on_fixture');
  const heights = await loadHeights(db.q, onFx.map((c) => c.id));
  const fxLabels = await fixtureLabelsByRun(db);
  const rows: ChipRow[] = chips.map((c) => {
    const setup = setups.get(c.chipTypeId)!;
    const h = heights.get(c.id);
    const last = c.runId ? (h?.readings.filter((r) => r.runId === c.runId).pop()?.value ?? null) : null;
    return {
      chipId: c.id,
      chipCode: c.code,
      chipName: c.name,
      chipType: setup.chipType,
      status: c.status,
      reworkCount: c.reworkCount,
      badge: badgeOf(c.status, c.reworkCount),
      now: nowText(setup, c, { fixtureLabel: c.runId ? fxLabels.get(c.runId) : null, last }),
      updatedAt: c.updatedAt,
      card: withCard.has(c.id),
    };
  });
  return { total: rows.length, rows };
}

const EVENT_KIND: Record<string, TimelineItem['kind']> = {
  expect: 'expected',
  accept: 'checked_in',
  reject: 'rejected',
  mount: 'mounted',
  stand_by: 'stand_by',
  unmount: 'unmounted',
  remove_rework: 'rework',
  final_rework: 'rework',
  remove_fail: 'fail',
  final_fail: 'fail',
  final_pass: 'final',
  final_pass_check_out: 'final',
  check_out: 'checked_out',
};

/** Open cards on chips (two outcomes, deleted then logged): chip id → card key, and fork member event → card key. */
async function chipCards(db: Db, chipId?: ChipId): Promise<{ byChip: Map<string, string>; byEvent: Map<string, string> }> {
  const rows = await db.q(`SELECT key, kind, row_id, detail FROM sync_cards WHERE kind IN ('fork', 'deleted')${chipId ? ' AND row_id = ?' : ''} ORDER BY key`, chipId ? [chipId] : []);
  const byChip = new Map<string, string>();
  const byEvent = new Map<string, string>();
  for (const r of rows) {
    const detail = JSON.parse(str(r, 'detail')) as Record<string, unknown>;
    if (!isOpenCard(str(r, 'kind'), detail)) continue;
    if (!byChip.has(str(r, 'row_id'))) byChip.set(str(r, 'row_id'), str(r, 'key'));
    for (const g of (detail['groups'] as { id: string }[][] | undefined) ?? []) for (const e of g) byEvent.set(e.id, str(r, 'key'));
  }
  return { byChip, byEvent };
}

export async function chipDetail(db: Db, chipId: ChipId, labels: Labels): Promise<ChipDetailView> {
  const chip = await loadChip(db.q, chipId);
  const cards = await chipCards(db, chipId);
  const setup = await db.setup(chip.chipTypeId);
  const chipSetup = await db.setup(chip.chipTypeId, chip.setupVersionId);
  const heights = (await loadHeights(db.q, [chipId])).get(chipId);
  const events = await db.q(
    `SELECT e.*, f.label AS fixture_label, ru.recipe_id, ru.started_at AS run_started_at, op.name AS operator_name FROM chip_events e
     LEFT JOIN runs ru ON ru.id = e.run_id LEFT JOIN fixtures f ON f.id = ru.fixture_id LEFT JOIN operators op ON op.id = e.operator_id
     WHERE e.chip_id = ? AND e.deleted = 0 ORDER BY e.at, e.hlc, e.id`,
    [chipId],
  );
  const recipes = await loadRecipes(db.q, chip.chipTypeId);
  const phases = phaseViews(setup, null);
  const readings = await db.q(
    `SELECT sr.id, sr.seq AS slot, p.id AS pass_id, p.seq AS pass_no, p.def_key, p.created_at, p.parent_id AS run_id,
       (SELECT name FROM operators op WHERE op.id = p.operator_id) AS operator_name,
       (SELECT COUNT(*) FROM records o WHERE o.parent_id = p.id AND o.kind = 'slot_reading' AND o.deleted = 0) AS n_readings,
       (SELECT COUNT(*) FROM value_edits ve WHERE ve.record_id = sr.id) AS n_edits
     FROM records sr JOIN records p ON p.id = sr.parent_id
     WHERE sr.kind = 'slot_reading' AND sr.chip_id = ? AND sr.deleted = 0 AND p.deleted = 0 ORDER BY p.created_at, p.seq, p.id`,
    [chipId],
  );
  const stepRecs = await db.q("SELECT id, def_key, created_at FROM records WHERE kind = 'step' AND chip_id = ? AND deleted = 0 ORDER BY created_at, hlc, id", [chipId]);
  const vals = await loadValues(db.q, [...stepRecs.map((r) => str(r, 'id')), ...readings.map((r) => str(r, 'id'))]);
  const tools = await toolLabels(db.q);
  const readingDef = fieldByBinding(setup, 'remaining_um');
  const startDef = fieldByBinding(setup, 'start_um');
  const unit = readingDef?.unit ?? null;
  const stepName = (role: StepRole) => setup.steps.find((s) => s.role === role)?.name ?? DEFAULT_STEP_NAMES[role];

  const timeline: TimelineItem[] = [];
  let reworksSoFar = 0;
  const sameAs = (e: Row) =>
    events.find((x) => x['merge_state'] === 'applied' && x['type'] === e['type'] && x['run_id'] === e['run_id'] && x['slot'] === e['slot'] && x['reason_key'] === e['reason_key']);
  for (const e of events) {
    const type = str(e, 'type');
    const kind = EVENT_KIND[type] ?? 'expected';
    const passNo = numOrNull(e, 'pass_no');
    const after = passNo ? ` after pass ${passNo}` : '';
    const failReason = reasonLabel(setup, 'fail_reason', strOrNull(e, 'reason_key'));
    let text = '';
    const state = str(e, 'merge_state') as NonNullable<TimelineItem['mergeState']>;
    const item: TimelineItem = {
      at: str(e, 'at'),
      kind,
      text: '',
      tone: kind === 'rework' ? 'rework' : kind === 'fail' || kind === 'rejected' ? 'fail' : 'normal',
      by: strOrNull(e, 'operator_name'),
      eventId: str(e, 'id'),
      device: labels(str(e, 'device_id')),
      mergeState: state,
      duplicateOf: state === 'duplicate' ? (strOrNull(sameAs(e) ?? {}, 'operator_name') ?? null) : null,
      cardKey: cards.byEvent.get(str(e, 'id')) ?? null,
    };
    switch (type) {
      case 'expect':
        text = 'On the expected list';
        break;
      case 'accept': {
        const sv = vals.get(strOrNull(e, 'step_record_id') ?? '');
        const start = startDef && sv?.get(startDef.stableKey) ? decodeValue(startDef, sv.get(startDef.stableKey)!.row) : null;
        const checks = setup.fields.filter((f) => f.type === 'passfail' && f.stepRole === 'check_in').map((f) => sv?.get(f.stableKey)?.row['value_text']).filter((x) => x != null);
        const ng = checks.filter((x) => x === 'fail').length;
        text = `${stepName('check_in')} · accepted`;
        if (typeof start === 'number' && startDef) text += ` · ${formatNumber(start, startDef.unit)} ${startDef.label.toLowerCase()}`;
        if (checks.length) text += ng ? ` · ${ng} NG` : ` · ${checks.length} checks OK`;
        break;
      }
      case 'reject': {
        const r = reasonLabel(setup, 'reject_reason', strOrNull(e, 'reason_key'));
        text = `${stepName('check_in')} · REJECTED${r ? ' · ' + r.toLowerCase() : ''}`;
        break;
      }
      case 'mount': {
        const runId = str(e, 'run_id') as RunId;
        const rec = recipes.find((r) => r.id === e['recipe_id']);
        text = `${reworksSoFar ? 'Remounted' : 'Mounted'} on ${strOrNull(e, 'fixture_label') ?? 'a fixture'} · slot ${numOrNull(e, 'slot') ?? '—'}${rec ? ' · recipe ' + rec.label : ''}${reworksSoFar ? ` · rework ×${reworksSoFar}` : ''}`;
        let prev = startFor(heights, { id: runId, startedAt: strOrNull(e, 'run_started_at') ?? '' });
        item.runId = runId;
        item.passes = readings
          .filter((r) => r['run_id'] === runId)
          .map((r) => {
            const stored = readingDef ? vals.get(str(r, 'id'))?.get(readingDef.stableKey) : undefined;
            const v = stored && readingDef ? decodeValue(readingDef, stored.row) : null;
            const value = typeof v === 'number' ? v : null;
            const removal = prev != null && value != null ? Math.round((prev - value) * 10000) / 10000 : null;
            if (value != null) prev = value;
            const ph = phases.find((p) => p.key === r['def_key']);
            return {
              passId: str(r, 'pass_id') as PassId,
              passNo: num(r, 'pass_no'),
              phaseLabel: ph?.label ?? str(r, 'def_key'),
              at: str(r, 'created_at'),
              value,
              removal,
              oneAtATime: !!ph?.oneAtATime && num(r, 'n_readings') === 1,
              edited: num(r, 'n_edits') > 0,
              by: strOrNull(r, 'operator_name'),
            };
          });
        break;
      }
      case 'stand_by':
        text = `Removed${after} · STAND BY · reached the square early`;
        break;
      case 'unmount':
        text = `Unmounted · to ${stepName('final').toLowerCase()}`;
        break;
      case 'remove_rework':
        text = `Removed${after} · REWORK${failReason ? ' · ' + failReason.toLowerCase() : ''}`;
        break;
      case 'remove_fail':
        text = `Removed${after} · FAIL${failReason ? ' · ' + failReason.toLowerCase() : ''}`;
        break;
      case 'final_pass':
        text = `${stepName('final')} · PASS`;
        break;
      case 'final_pass_check_out':
        text = `${stepName('final')} · PASS · checked out`;
        break;
      case 'final_rework':
        text = `${stepName('final')} · REWORK${failReason ? ' · ' + failReason.toLowerCase() : ''}`;
        break;
      case 'final_fail':
        text = `${stepName('final')} · FAIL${failReason ? ' · ' + failReason.toLowerCase() : ''}`;
        break;
      case 'check_out':
        text = 'Checked out · logged in MES';
        break;
    }
    if ((type === 'remove_rework' || type === 'final_rework') && state === 'applied') reworksSoFar++;
    item.text = text;
    timeline.push(item);
  }
  // corrections on this chip's readings and step visits
  const slotPass = new Map(readings.map((r) => [str(r, 'id'), num(r, 'pass_no')]));
  for (const e of await editLog(db, setup, [...stepRecs.map((r) => str(r, 'id')), ...readings.map((r) => str(r, 'id'))], new Map())) {
    const p = slotPass.get(e.recordId);
    timeline.push({ at: e.at, kind: 'corrected', tone: 'normal', by: e.by, text: `${p ? `Pass ${p} reading` : e.fieldLabel} corrected · ${e.oldDisplay} → ${e.newDisplay}` });
  }
  timeline.sort((a, b) => a.at.localeCompare(b.at));

  const photoRows = await db.q(
    `SELECT ph.*, (SELECT p.seq FROM records x JOIN records p ON p.id = CASE WHEN x.kind = 'pass' THEN x.id ELSE x.parent_id END WHERE x.id = ph.record_id AND x.kind IN ('pass','slot_reading')) AS after_pass
     FROM photos ph WHERE ph.chip_id = ? AND ph.deleted = 0 ORDER BY ph.taken_at, ph.id`,
    [chipId],
  );
  const fxLabels = await fixtureLabelsByRun(db);
  const fxLabel = chip.runId ? (fxLabels.get(chip.runId) ?? null) : null;
  const last = latestOf(heights);
  const order: Record<string, number> = { expected: 0, waiting_mount: 1, on_fixture: 2, final: 3, check_out: 4, checked_out: 5 };
  const ri = order[chip.status] ?? -1;
  // A failed or rejected chip stopped at the step of its last event; the steps before it were done.
  const failedAt = ri < 0 ? ROUTE.indexOf(FAIL_STEP[chip.lastEvent ?? ''] ?? 'check_in') : -1;
  const recipe = recipes.find((r) => r.id === chip.recipeId) ?? null;
  const latestStep = (role: StepRole) => {
    const key = setup.steps.find((s) => s.role === role)?.stableKey;
    const recs = stepRecs.filter((r) => r['def_key'] === key);
    return recs[recs.length - 1];
  };
  const perChip = setup.steps.filter((s) => s.mode === 'per_chip');
  return {
    chipId,
    chipCode: chip.code,
    chipName: chip.name,
    chipType: setup.chipType,
    setupVersion: chipSetup.version,
    status: chip.status,
    badge: badgeOf(chip.status, chip.reworkCount),
    now: nowText(setup, chip, { fixtureLabel: fxLabel, last: chip.runId ? (heights?.readings.filter((r) => r.runId === chip.runId).pop()?.value ?? null) : null }),
    reworkCount: chip.reworkCount,
    recipe: recipeRef(recipe),
    start: startDef ? { value: heights?.start ?? null, unit: startDef.unit, label: startDef.label } : null,
    latest: last != null ? { value: last, unit } : null,
    route: ROUTE.map((role, i) => ({
      role,
      label: stepName(role),
      state: ri < 0 ? (i < failedAt ? 'done' : i === failedAt ? 'failed' : 'todo') : ri === 5 ? 'done' : i < ri ? 'done' : i === ri ? 'current' : 'todo',
    })),
    nextAction: nextActionOf(chip, fxLabel, null),
    timeline,
    photos: photoRows.map((p) => ({
      photoId: str(p, 'id') as PhotoId,
      relPath: str(p, 'rel_path'),
      kind: strOrNull(p, 'kind'),
      labels: p['labels_json'] ? (JSON.parse(str(p, 'labels_json')) as string[]) : [],
      takenAt: str(p, 'taken_at'),
      afterPass: numOrNull(p, 'after_pass'),
    })),
    steps: perChip.map((s) => {
      const rec = latestStep(s.role);
      const rid = (rec ? str(rec, 'id') : chipId) as RecordId;
      return { role: s.role, name: s.name, values: valuesFor(rid, setup.fields.filter((f) => f.scope === 'step' && f.stepRole === s.role), rec ? vals.get(str(rec, 'id')) : undefined, tools) };
    }),
    card: cards.byChip.get(chipId) ?? null,
  };
}

export async function scanLookup(db: Db, code: string): Promise<ScanResult> {
  const c = code.trim();
  if (!c) return { found: false, code: c };
  const rows = await loadChips(db.q, 'c.chip_code = ? COLLATE NOCASE', [c]);
  const chip = rows[0];
  if (!chip) return { found: false, code: c };
  const setup = await db.setup(chip.chipTypeId);
  const fxLabel = chip.runId ? ((await fixtureLabelsByRun(db)).get(chip.runId) ?? null) : null;
  const h = chip.runId ? (await loadHeights(db.q, [chip.id])).get(chip.id) : undefined;
  return {
    found: true,
    chipId: chip.id,
    chipCode: chip.code,
    chipType: setup.chipType,
    badge: badgeOf(chip.status, chip.reworkCount),
    now: nowText(setup, chip, { fixtureLabel: fxLabel, last: h?.readings.filter((r) => r.runId === chip.runId).pop()?.value ?? null }),
    nextAction: nextActionOf(chip, fxLabel, { kind: 'history', label: 'HISTORY' }),
  };
}

// ---------- Analyze, tools, recipes ----------

export async function analyze(db: Db, chipTypeId: ChipTypeId): Promise<AnalyzeView> {
  const setup = await db.setup(chipTypeId);
  const chips = await loadChips(db.q, 'r.chip_type_id = ?', [chipTypeId]);
  const recipes = await loadRecipes(db.q, chipTypeId);
  const finished = chips.filter((c) => c.recipeId && ['checked_out', 'check_out', 'fail'].includes(c.status));
  const passRate = [...recipes]
    .reverse()
    .map((r) => {
      const f = finished.filter((c) => c.recipeId === r.id);
      const passed = f.filter((c) => c.status !== 'fail').length;
      return { recipe: recipeRef(r)!, n: f.length, passed, rate: f.length ? Math.round((passed / f.length) * 100) : null };
    });
  const events = await db.q(
    `SELECT e.reason_key FROM chip_events e JOIN records r ON r.id = e.chip_id
     WHERE r.chip_type_id = ? AND r.deleted = 0 AND e.deleted = 0 AND e.merge_state = 'applied' AND e.type IN (${FAIL_EVENTS.map((x) => `'${x}'`).join(', ')})`,
    [chipTypeId],
  );
  const byReason = new Map<string | null, number>();
  const failItems = listFor(setup, 'fail_reason')?.items ?? [];
  for (const e of events) {
    const logged = strOrNull(e, 'reason_key');
    const k = failItems.find((i) => i.key === logged)?.aliasOf ?? logged;
    byReason.set(k, (byReason.get(k) ?? 0) + 1);
  }
  let cum = 0;
  const pareto = [...byReason.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => {
      cum += n;
      return { reasonKey: k, label: reasonLabel(setup, 'fail_reason', k) ?? '—', count: n, cumulative: Math.round((cum / events.length) * 100) };
    });
  return { chipType: setup.chipType, chips: chips.length, passRate, failEvents: events.length, pareto };
}

export async function toolsView(db: Db): Promise<ToolsView> {
  const tools = await toolsList(db);
  const types = await db.q('SELECT stable_key, name, usage_unit FROM tool_types WHERE deleted = 0 ORDER BY name');
  const typeIds = await chipTypeIds(db);
  const first = typeIds[0] ? await db.setup(typeIds[0]) : null;
  const phases = first ? phaseViews(first, null) : [];
  const groups = phases.map((p) => ({ phaseKey: p.key, label: p.label, tools: tools.filter((t) => t.phaseKey === p.key) }));
  for (const t of tools) if (t.phaseKey && !groups.some((g) => g.phaseKey === t.phaseKey)) groups.push({ phaseKey: t.phaseKey, label: t.phaseKey, tools: tools.filter((x) => x.phaseKey === t.phaseKey) });
  const fx = await fixtures(db);
  const names = new Map<string, string>();
  for (const id of typeIds) names.set(id, (await db.setup(id)).chipType.name);
  return {
    filmGroups: groups,
    tools,
    toolTypes: types.map((t) => ({ key: str(t, 'stable_key'), name: str(t, 'name'), usageUnit: str(t, 'usage_unit') })),
    fixtures: fx.map(({ chipTypeId, ...f }) => ({ ...f, chipType: { id: chipTypeId, name: names.get(chipTypeId) ?? '' } })),
  };
}

export async function recipesView(db: Db, chipTypeId: ChipTypeId): Promise<RecipeView[]> {
  const recipes = await loadRecipes(db.q, chipTypeId);
  const perRecipe = await db.q('SELECT c.recipe_id, COUNT(*) AS n FROM chips c JOIN records r ON r.id = c.record_id WHERE r.deleted = 0 AND r.chip_type_id = ? GROUP BY c.recipe_id', [chipTypeId]);
  const dev = await db.q(
    `SELECT ru.recipe_id, fv.deviation_reason, sr.chip_id FROM field_values fv
     JOIN records p ON p.id = fv.record_id AND p.kind = 'pass' AND p.deleted = 0
     JOIN runs ru ON ru.id = p.parent_id
     JOIN records sr ON sr.parent_id = p.id AND sr.kind = 'slot_reading' AND sr.deleted = 0
     WHERE ru.chip_type_id = ? AND (fv.planned_num IS NOT NULL OR fv.planned_text IS NOT NULL)`,
    [chipTypeId],
  );
  return recipes.map((r, i) => {
    const d = dev.filter((x) => x['recipe_id'] === r.id);
    const reasons = new Map<string, Set<string>>();
    for (const x of d) {
      const k = strOrNull(x, 'deviation_reason') ?? '—';
      if (!reasons.has(k)) reasons.set(k, new Set());
      reasons.get(k)!.add(str(x, 'chip_id'));
    }
    return {
      id: r.id,
      version: r.version,
      label: r.label,
      createdAt: r.createdAt,
      changeNote: r.changeNote,
      values: r.values,
      current: i === 0,
      chips: numOrNull(perRecipe.find((x) => x['recipe_id'] === r.id) ?? {}, 'n') ?? 0,
      deviated: new Set(d.map((x) => str(x, 'chip_id'))).size,
      reasons: [...reasons.entries()].map(([reason, s]) => ({ reason, count: s.size })).sort((a, b) => b.count - a.count),
    };
  });
}

export { runContext };
