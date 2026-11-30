import type { Native } from '../platform/native';
import {
  parseExpectedCells,
  planCheckIn,
  planCorrections,
  planFinal,
  planImport,
  planPass,
  planRemove,
  planStartRun,
  planTransition,
  planUnmount,
  polishedSlots,
  type CorrectionTarget,
} from './commands';
import { sync, type Ctx } from './ctx';
import { fail } from './errors';
import { ids, nameKey, operatorIdOf } from './identity';
import { buildExportSheets } from './excel';
import { EXCEL_DEFAULT_AT, isClockTime, type ExcelSave } from './excelSave';
import { migrate, SCHEMA_VERSION } from './migrations';
import { createEngine, type Engine } from './sync/engine';
import type { SyncFolder } from './sync/folder';
import { headerOf } from './sync/format';
import { createDb, findChipByCode, loadChip, loadChips, loadRun, loadValues, runningSlots, toolLabels, type ChipData } from './queries';
import { applySetupChanges, parseTemplate, phaseViews, planChoiceItem, planCreateChipType, planFixture, planRecipe, planSetupVersion, stepOf, type ChipTypeTemplate } from './setup';
import { insert, set, str, strOrNull, uuid } from './sql';
import { capture, heads } from './sync/capture';
import { defaultLabel, deviceLabels } from './sync/labels';
import { syncCardsView } from './syncCardsView';
import { cacheUpdates, cardAndValueStatements, recompute, touchedBy } from './sync/recompute';
import { mergeHlc, nextHlc } from './sync/hlc';
import { MergeError, planMerge, type Line, type MergePlan } from './sync/merge';
import { NotReady } from './sync/folder';
import iceman from './templates/iceman.json';
import lpdn2 from './templates/lpdn2.json';
import type { SqlTransport, SqlValue, Statement } from './transport';
import type { ChipId, ChipTypeId, DataAdapter, SyncCard, SyncImportResult, FieldValue, FixtureId, MaterialId, Operator, OperatorId, PhotoId, RecipeRef, RecordId, Settings, ToolId } from './types';
import { displayValue } from './values';
import * as views from './views';

export const TEMPLATES: Record<string, ChipTypeTemplate> = { lpdn2: parseTemplate(lpdn2), iceman: parseTemplate(iceman) };

export interface AdapterOptions {
  transport: SqlTransport;
  native: Native;
  /** Defaults to the id stored in app_meta, created on first open. */
  deviceId?: string;
  /** Clock, injectable for tests and the sample seed. */
  now?: () => Date;
  /** A shared folder, in tests. None: this device only exports and imports files, as every installed app does. */
  syncFolder?: SyncFolder | null;
  /** Opens the folder kept in app_meta. Browser dev and tests only: the installed app passes none, so a saved path is never opened. */
  openSyncFolder?: (path: string) => SyncFolder;
}

/** Hooks for the sample seed and tests (not part of the screens' contract). */
export interface AdapterInternals {
  transport: SqlTransport;
  /** The clock commands stamp with. */
  now(): () => Date;
  setNow(now: () => Date): void;
  deviceId: string;
  /** Merges rows from another device in one transaction (design section 5). src names where they came from. */
  merge(lines: Line[], src: string): Promise<MergePlan>;
  /** This device's outbox rows with from < seq <= to. */
  outbox(from?: number, to?: number): Promise<{ seq: number; line: string; hlc: number }[]>;
  /** The file layer, for tests that crash it at each step. */
  engine: Engine;
}

const internalsOf = new WeakMap<DataAdapter, AdapterInternals>();

export function adapterInternals(a: DataAdapter): AdapterInternals {
  return internalsOf.get(a) ?? fail('not_found', 'not an adapter from createDataAdapter');
}

const SETTING_DEFAULTS: Settings = { motion: true, vibrate: true, checkOutNowDefault: false, snapshotOnClose: true, cameraFallback: true };

export async function createDataAdapter(opts: AdapterOptions): Promise<DataAdapter> {
  const t = opts.transport;
  const native = opts.native;
  await migrate(t, native);
  let clock = opts.now ?? (() => new Date());
  let deviceId = opts.deviceId ?? (await ensureDeviceId(t));
  const db = createDb((sql, params) => t.query(sql, params));
  let operatorId = await pickedOperator(t);
  let hlc = Number((await t.query("SELECT value FROM app_meta WHERE key = 'hlc'"))[0]?.['value'] ?? 0);
  /** A context that may have no operator: only adding the first operator needs it. */
  const anyCtx = (): Ctx => ({
    now: clock().toISOString(),
    deviceId,
    operatorId,
    id: uuid,
    hlc: () => (hlc = nextHlc(hlc, clock().getTime())),
  });
  /** Every write starts here, so no row is ever logged without who logged it. */
  const ctx = (): Ctx => ({ ...anyCtx(), operatorId: operatorId ?? fail('operator_required', "Pick who's logging first.") });

  /** One device, one writer: commands and merges run one at a time, so a merge never plans against a command in flight. */
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(f: () => Promise<T>): Promise<T> => {
    const p = queue.then(f, f);
    queue = p.catch(() => undefined);
    return p;
  };

  async function merge(lines: Line[], src: string, extra: Statement[] = []): Promise<MergePlan> {
    const plan = await planMerge(t.query, lines, src, clock().toISOString());
    hlc = mergeHlc(hlc, plan.hlcMax);
    await t.tx([...plan.statements, ...extra, { sql: "INSERT INTO app_meta (key, value) VALUES ('hlc', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", params: [String(hlc)] }]);    db.invalidate();
    return plan;
  }

  const engine = createEngine({
    q: (sql, params) => t.query(sql, params),
    tx: (s) => (s.length ? t.tx(s) : Promise.resolve()),
    folder: opts.syncFolder ?? null,
    schema: SCHEMA_VERSION,
    device: () => deviceId,
    async setDevice(id) {
      await t.tx([{ sql: "INSERT INTO app_meta (key, value) VALUES ('device_id', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", params: [id] }]);
      deviceId = id;
    },
    merge,
    snapshot: (reason) => native.snapshot(reason),
    now: () => clock().getTime(),
    label: myLabel,
    async beforeShip() {
      if ((await t.query('SELECT 1 FROM devices WHERE id = ?', [deviceId])).length) return;
      const c = anyCtx();
      const l = await myLabel();
      await run([insert('devices', { id: deviceId, label: l, ...sync(c) }), set(c, 'devices', deviceId, 'label', l)]);
    },
  });

  const pickedFolder = (await t.query("SELECT value FROM app_meta WHERE key = 'sync.folder_path'"))[0]?.['value'];
  if (pickedFolder && opts.openSyncFolder) engine.setFolder(opts.openSyncFolder(String(pickedFolder)), String(pickedFolder));

  /** G1: the synced label, else one picked before this device took a new id, else where a label starts. */
  async function myLabel(): Promise<string> {
    const row = (await t.query('SELECT label FROM devices WHERE id = ?', [deviceId]))[0];
    if (row) return str(row, 'label');
    const kept = (await t.query("SELECT value FROM app_meta WHERE key = 'sync.label'"))[0]?.['value'];
    if (kept) return String(kept);
    const op = operatorId ? (await t.query('SELECT name FROM operators WHERE id = ?', [operatorId]))[0] : undefined;
    return defaultLabel(native.device, await native.deviceName(), op ? str(op, 'name') : null);
  }

  /** One command, one transaction: its rows, their outbox copies, the caches and cards they change, and the clock. */
  async function run(statements: Statement[]): Promise<void> {
    if (!statements.length) return;
    const c = await capture(t.query, statements);
    const r = await recompute(t.query, touchedBy(c.rows), c.rows);
    const all = [...c.statements, ...cacheUpdates(r.caches), ...cardAndValueStatements(r)];
    all.push({ sql: "INSERT INTO app_meta (key, value) VALUES ('hlc', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", params: [String(hlc)] });
    await t.tx(all);
  }

  /** One app_meta row of this device: not a synced table, so it never reaches the outbox. */
  async function excelSave(): Promise<ExcelSave> {
    const saved = (await t.query("SELECT value FROM app_meta WHERE key = 'excel.save'"))[0]?.['value'];
    return { auto: false, at: EXCEL_DEFAULT_AT, autoSince: null, savedAt: null, error: null, ...(saved ? (JSON.parse(String(saved)) as Partial<ExcelSave>) : {}) };
  }
  const putExcel = (s: ExcelSave) => t.tx([{ sql: "INSERT INTO app_meta (key, value) VALUES ('excel.save', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", params: [JSON.stringify(s)] }]);

  async function settings(): Promise<Settings> {
    const rows = await t.query("SELECT key, value FROM app_meta WHERE key LIKE 'settings.%'");
    const s: Settings = { ...SETTING_DEFAULTS };
    for (const r of rows) {
      const k = str(r, 'key').slice('settings.'.length) as keyof Settings;
      if (k in s) s[k] = r['value'] === '1';
    }
    return s;
  }

  async function chipsById(ids: ChipId[]): Promise<Map<ChipId, ChipData>> {
    const m = new Map<ChipId, ChipData>();
    for (const id of ids) m.set(id, await loadChip(db.q, id));
    return m;
  }

  async function correctionTargets(edits: { recordId: RecordId; fieldDefId: string; value: FieldValue }[]) {
    const out: (CorrectionTarget & { recordKind: string })[] = [];
    for (const e of edits) {
      const rows = await t.query('SELECT id, kind, chip_type_id FROM records WHERE id = ? AND deleted = 0', [e.recordId]);
      const rec = rows[0] ?? fail('not_found', 'record not found');
      const setup = await db.setup(str(rec, 'chip_type_id') as ChipTypeId);
      // the given def may be from any version: resolve it to the current version by stable key
      const defRows = await t.query('SELECT stable_key FROM field_defs WHERE id = ?', [e.fieldDefId]);
      const stableKey = defRows[0] ? str(defRows[0], 'stable_key') : fail('not_found', 'field not found');
      const def = setup.fields.find((f) => f.stableKey === stableKey) ?? fail('not_found', 'field not found');
      const stored = (await loadValues(db.q, [e.recordId])).get(e.recordId)?.get(stableKey);
      out.push({ recordId: e.recordId, recordKind: str(rec, 'kind'), def, existing: stored ? { fieldDefId: stored.fieldDefId, row: stored.row } : null, value: e.value });
    }
    return out;
  }

  const adapter: DataAdapter = {
    // ---------- Setup ----------
    listTemplates: () => Object.values(TEMPLATES).map((x) => ({ key: x.key, name: x.name, description: x.description })),

    async createChipTypeFromTemplate(templateKey) {
      const tpl = TEMPLATES[templateKey] ?? fail('not_found', `no template ${templateKey}`);
      const dup = await t.query('SELECT id FROM chip_types WHERE name = ? COLLATE NOCASE AND deleted = 0', [tpl.name]);
      if (dup.length) fail('duplicate', `${tpl.name} already exists`);
      const mats = await t.query('SELECT id, name FROM materials WHERE deleted = 0');
      const tts = await t.query('SELECT stable_key FROM tool_types WHERE deleted = 0');
      const r = planCreateChipType(ctx(), tpl, { materials: new Map(mats.map((m) => [str(m, 'name').toLowerCase(), str(m, 'id')])), toolTypes: new Set(tts.map((x) => str(x, 'stable_key'))) });
      await run(r.statements);
      db.invalidate();
      return r.chipTypeId;
    },

    listChipTypes: () => views.chipTypeSummaries(db),
    getSetup: (id, version) => views.setupView(db, id, version),

    async saveSetup(chipTypeId, changes, notes) {
      const setup = await db.setup(chipTypeId);
      const c = ctx();
      const applied = applySetupChanges(c, setup, changes);
      // The number is fixed now, the highest this device knows plus 1; the current version is a register (design section 3).
      const version = Number((await t.query('SELECT MAX(version) AS v FROM setup_versions WHERE chip_type_id = ?', [chipTypeId]))[0]?.['v'] ?? 0) + 1;
      const v = planSetupVersion(c, chipTypeId, version, applied.spec, notes ?? null, setup.versionId);
      await run([...applied.statements, ...v.statements]);
      db.invalidate();
      return { version, versionId: v.versionId };
    },

    async addFixture(chipTypeId, label, slots) {
      await db.setup(chipTypeId);
      const l = label.trim();
      if (!l) fail('invalid_input', 'name the fixture');
      if (!Number.isInteger(slots) || slots < 1 || slots > 64) fail('invalid_input', 'Slots must be 1 to 64.');
      const dup = await t.query('SELECT id FROM fixtures WHERE label = ? COLLATE NOCASE AND deleted = 0', [l]);
      if (dup.length) fail('duplicate', `${l} already exists`);
      const c = ctx();
      const id = ids.fixture(chipTypeId, l) as FixtureId;
      await run(planFixture(c, id, chipTypeId, l, slots));
      return id;
    },

    async addChoiceItem(listId, label) {
      const l = label.trim();
      if (!l) fail('invalid_input', 'name the option');
      const rows = await t.query('SELECT key, label FROM choice_items WHERE list_id = ?', [listId]);
      if (!(await t.query('SELECT id FROM choice_lists WHERE id = ?', [listId])).length) fail('not_found', 'list not found');
      const same = rows.find((r) => nameKey(str(r, 'label')) === nameKey(l));
      if (same) return str(same, 'key');
      // A typed item's id comes from its label and its key is its id, so the same words on two devices are one item.
      const id = ids.choiceItem(listId, l);
      await run(planChoiceItem(ctx(), id, listId, id, l, rows.length));
      db.invalidate();
      return id;
    },

    async addMaterial(name) {
      const n = name.trim();
      if (!n) fail('invalid_input', 'name the material');
      const dup = await t.query('SELECT id FROM materials WHERE name = ? COLLATE NOCASE AND deleted = 0', [n]);
      if (dup.length) return str(dup[0]!, 'id') as MaterialId;
      const c = ctx();
      const id = ids.material(n) as MaterialId;
      await run([insert('materials', { id, name: n, ...sync(c) }), set(c, 'materials', id, 'name', n)]);
      db.invalidate();
      return id;
    },

    // ---------- Work loop ----------
    home: () => views.home(db, clock()),
    checkInView: (chipTypeId) => views.checkInView(db, clock(), chipTypeId),

    async importExpectedList(chipTypeId, cells, listName) {
      const setup = await db.setup(chipTypeId);
      const parsed = parseExpectedCells(cells);
      await native.snapshot('pre-import');
      const known = await t.query('SELECT record_id, chip_code FROM chips');
      const plan = planImport(ctx(), setup, listName, parsed.codes, new Map(known.map((k) => [nameKey(str(k, 'chip_code')), str(k, 'record_id') as ChipId])));
      await run(plan.statements);
      return { listName: listName.trim() || 'Expected list', column: parsed.column, headerMatched: parsed.headerMatched, imported: plan.imported.length, skippedBlank: parsed.blanks, skippedDuplicate: plan.duplicates, codes: plan.imported };
    },

    async checkIn(input) {
      const setup = await db.setup(input.chipTypeId);
      const existing = await findChipByCode(db.q, input.chipCode, { withDeleted: true });
      const exp = existing ? await t.query('SELECT id FROM expected_chips WHERE chip_id = ? AND checked_in_at IS NULL AND deleted = 0', [existing.id]) : [];
      const plan = planCheckIn(ctx(), setup, existing, exp[0] ? str(exp[0], 'id') : null, input);
      await run(plan.statements);
      const ev = await t.query("SELECT id FROM chip_events WHERE chip_id = ? AND type IN ('accept','reject') ORDER BY at DESC, rowid DESC LIMIT 1", [plan.chipId]);
      const row = await views.checkInSessionRow(db, setup, str(ev[0]!, 'id'));
      const p = await views.expectedProgress(db, input.chipTypeId);
      return { chipId: plan.chipId, stepRecordId: plan.stepRecordId, row, next: p.current, progress: p.progress };
    },

    mountView: (chipTypeId) => views.mountView(db, chipTypeId),

    async startRun(input) {
      const fx = await t.query('SELECT id, chip_type_id, label, slots FROM fixtures WHERE id = ? AND deleted = 0', [input.fixtureId]);
      const f = fx[0] ?? fail('not_found', 'fixture not found');
      const chipTypeId = str(f, 'chip_type_id') as ChipTypeId;
      const setup = await db.setup(chipTypeId);
      const busy = (await t.query('SELECT id FROM runs WHERE fixture_id = ? AND ended_at IS NULL', [input.fixtureId])).length > 0;
      const chips = await chipsById(input.slots.filter((x): x is ChipId => x !== null));
      const phases = phaseViews(setup, setup.recipe);
      const first = phases.find((p) => p.used) ?? phases[0] ?? null;
      const plan = planStartRun(
        ctx(),
        setup,
        { id: input.fixtureId, chipTypeId: chipTypeId, slots: Number(f['slots']), busy, label: str(f, 'label') },
        chips,
        input,
        setup.recipe,
        first ? first.key : null,
      );
      await run(plan.statements);
      return { runId: plan.runId, chips: plan.chips };
    },

    grindPolishView: () => views.grindPolishView(db),
    fixtureRunView: (runId) => views.fixtureRunView(db, runId),

    async setRunPhase(runId, phaseKey) {
      const r = await loadRun(db.q, runId);
      if (r.endedAt) fail('invalid_transition', 'the run has ended');
      const setup = await db.setup(r.chipTypeId);
      if (!stepOf(setup, 'run').phases.some((p) => p.stableKey === phaseKey)) fail('invalid_input', `unknown film phase ${phaseKey}`);
      if (r.phaseKey !== phaseKey) await run([set(ctx(), 'runs', runId, 'phase_key', phaseKey)]);
    },

    passEntryView: (runId) => views.passEntryView(db, runId),

    async logPass(input) {
      const c = await views.runContext(db, input.runId);
      const plan = planPass(ctx(), c.setup, c.run, c.recipe, input, ['pass_slot']);
      await run(plan.statements);
      const after = await views.fixtureRunView(db, input.runId);
      const pe = await views.passEntryView(db, input.runId);
      return { passId: plan.passId, passNo: plan.passNo, readings: input.readings.length, nearSlots: after.nearSlots, film: pe.filmByPhase[input.phaseKey] ?? null };
    },

    passView: (passId) => views.passView(db, passId),

    async correctValues(edits) {
      if (!edits.length) return { changed: 0, edits: [] };
      const targets = await correctionTargets(edits);
      const plan = planCorrections(ctx(), targets);
      await run(plan.statements);
      const operatorName = (await adapter.operators()).current?.name ?? null;
      const changed = plan.changed.map((x) => x.recordId as string);
      const rec = changed.length ? await t.query(`SELECT id, seq, kind FROM records WHERE id IN (${changed.map(() => '?').join(', ')})`, changed) : [];
      const slotOf = new Map(rec.filter((r) => r['kind'] === 'slot_reading').map((r) => [str(r, 'id'), Number(r['seq'])]));
      const tools = await toolLabels(db.q);
      return {
        changed: plan.changed.length,
        edits: plan.changed.map((x) => ({
          at: ctx().now,
          recordId: x.recordId,
          fieldLabel: x.def.label,
          unit: x.def.unit,
          slot: slotOf.get(x.recordId) ?? null,
          old: x.old,
          new: x.new,
          oldDisplay: displayValue(x.def, x.old, (id) => tools.get(id)),
          newDisplay: displayValue(x.def, x.new, (id) => tools.get(id)),
          by: operatorName,
        })),
      };
    },

    async removeChip(input) {
      const c = await views.runContext(db, input.runId);
      const chips = await chipsById(runningSlots(c.run).map((s) => s.chipId));
      const plan = planRemove(ctx(), c.setup, c.run, chips, input);
      await run(plan.statements);
      const after = await loadChip(db.q, plan.chip.id);
      return { chipId: after.id, chipCode: after.code, status: after.status, reworkCount: after.reworkCount, runEnded: plan.runEnded };
    },

    polishView: (runId) => views.polishView(db, runId),

    async polishOne(input) {
      const c = await views.runContext(db, input.runId);
      const phase = c.phase;
      if (!phase?.oneAtATime) fail('invalid_transition', 'this phase polishes as a batch: log a pass instead');
      const cx = ctx();
      const plan = planPass(cx, c.setup, c.run, c.recipe, { phaseKey: phase.key, batch: input.batch, readings: [{ slot: input.slot, values: input.values }] }, ['pass_slot', 'polish']);
      const statements = [...plan.statements];
      const polished = polishedSlots(c.setup, c.run) ?? new Set<number>();
      polished.add(input.slot);
      const running = runningSlots(c.run);
      const finished = running.every((s) => polished.has(s.slot));
      if (finished) {
        const chips = await chipsById(running.map((s) => s.chipId));
        const withPass = { ...c.run, passes: [...c.run.passes, { id: plan.passId, passNo: plan.passNo, phaseKey: phase.key, at: cx.now, readings: [] }] };
        statements.push(...planUnmount(cx, withPass, chips).statements);
      }
      await run(statements);
      const next = running.find((s) => !polished.has(s.slot));
      return { passId: plan.passId, passNo: plan.passNo, finished, runEnded: finished, next: next ? { slot: next.slot, chipCode: next.chipCode } : null };
    },

    async unmountRun(runId) {
      const r = await loadRun(db.q, runId);
      if (r.endedAt) fail('invalid_transition', 'the run has ended');
      const chips = await chipsById(runningSlots(r).map((s) => s.chipId));
      const plan = planUnmount(ctx(), r, chips);
      await run(plan.statements);
      return { moved: plan.moved, runEnded: true };
    },

    async finalInspectionView(chipId) {
      return views.finalInspectionView(db, (await settings()).checkOutNowDefault, chipId);
    },

    async finalInspection(input) {
      const chip = await loadChip(db.q, input.chipId);
      const setup = await db.setup(chip.chipTypeId);
      const plan = planFinal(ctx(), setup, chip, input);
      await run(plan.statements);
      const after = await loadChip(db.q, input.chipId);
      const next = (await loadChips(db.q, "c.status = 'final'")).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))[0];
      return { status: after.status, reworkCount: after.reworkCount, next: next ? { chipId: next.id, chipCode: next.code } : null };
    },

    async checkOut(chipId) {
      const chip = await loadChip(db.q, chipId);
      const plan = planTransition(ctx(), chip, 'check_out', chip.setupVersionId);
      await run(plan.statements);
      return { status: plan.to };
    },

    // ---------- Chips ----------
    chips: (filter) => views.chipsView(db, filter),
    chipDetail: async (chipId) => views.chipDetail(db, chipId, await deviceLabels(t.query, deviceId, await myLabel())),
    scanLookup: (code) => views.scanLookup(db, code),

    async deleteChip(chipId) {
      const chip = await loadChip(db.q, chipId);
      if (chip.status === 'on_fixture') fail('invalid_transition', 'remove the chip from its fixture first');
      await run([set(ctx(), 'records', chipId, 'deleted', 1, { headOfChip: chipId })]);
    },

    async addPhoto(input) {
      const chip = await loadChip(db.q, input.chipId);
      const saved = await native.savePhoto(input.jpeg);
      const c = ctx();
      const id = c.id();
      const statements: Statement[] = [
        insert('photos', {
          id,
          chip_id: chip.id,
          record_id: input.recordId ?? chip.id,
          field_def_id: input.fieldDefId ?? null,
          sha256: saved.sha256,
          rel_path: saved.relPath,
          bytes: saved.bytes,
          kind: input.kind ?? null,
          labels_json: input.labels?.length ? JSON.stringify(input.labels) : null,
          taken_at: c.now,
          ...sync(c),
        }),
      ];
      if (input.fieldDefId && input.recordId) {
        // A photo on an existing record is a correction, blank field or not: it writes an edit row.
        statements.push(...planCorrections(c, await correctionTargets([{ recordId: input.recordId, fieldDefId: input.fieldDefId, value: id }])).statements);
      }
      await run(statements);
      return { photoId: id as PhotoId, saved };
    },

    // ---------- Analyze, tools, recipes ----------
    analyze: (chipTypeId) => views.analyze(db, chipTypeId),
    toolsView: () => views.toolsView(db),

    async addTool(input) {
      const tt = await t.query('SELECT id FROM tool_types WHERE stable_key = ? AND deleted = 0', [input.toolTypeKey]);
      const typeId = tt[0] ? str(tt[0], 'id') : fail('not_found', `no tool type ${input.toolTypeKey}`);
      const l = input.label.trim();
      if (!l) fail('invalid_input', 'name the tool');
      const c = ctx();
      const id = c.id() as ToolId;
      await run([insert('tools', { id, tool_type_id: typeId, label: l, barcode: input.barcode ?? null, phase_key: input.phaseKey ?? null, in_service_at: c.now, retired_at: null, notes: null, ...sync(c) }), set(c, 'tools', id, 'label', l)]);
      return id;
    },

    async setToolRetired(toolId, retired) {
      const c = ctx();
      await run([set(c, 'tools', toolId, 'retired_at', retired ? c.now : null)]);
    },

    recipes: (chipTypeId) => views.recipesView(db, chipTypeId),

    async createRecipeVersion(chipTypeId, values, changeNote) {
      const setup = await db.setup(chipTypeId);
      const step = stepOf(setup, 'run');
      const version = Number((await t.query('SELECT MAX(version) AS v FROM recipes WHERE chip_type_id = ? AND step_key = ?', [chipTypeId, step.stableKey]))[0]?.['v'] ?? 0) + 1;
      const c = ctx();
      const id = c.id();
      await run(planRecipe(c, id, chipTypeId, step.stableKey, version, JSON.stringify(values), changeNote, setup.recipe?.id ?? null));
      db.invalidate();
      return { id, version, label: 'v' + version } as RecipeRef;
    },

    // ---------- Operators ----------
    async operators() {
      const rows = await t.query(
        `SELECT o.id, o.name, o.hidden, (SELECT MAX(e.at) FROM chip_events e WHERE e.operator_id = o.id) AS last_at
         FROM operators o WHERE o.deleted = 0 ORDER BY last_at IS NULL, last_at DESC, o.name COLLATE NOCASE`,
      );
      const all: Operator[] = rows.map((r) => ({ id: str(r, 'id') as OperatorId, name: str(r, 'name'), hidden: r['hidden'] === 1, lastAt: strOrNull(r, 'last_at') }));
      const confirmed = (await t.query("SELECT value FROM app_meta WHERE key = 'operator_confirmed_at'"))[0]?.['value'];
      return { current: all.find((o) => o.id === operatorId) ?? null, confirmedAt: confirmed ? String(confirmed) : null, list: all.filter((o) => !o.hidden) };
    },

    async addOperator(name) {
      const n = name.normalize('NFC').trim().replace(/\s+/g, ' ');
      if (!nameKey(n)) fail('invalid_input', 'Type a name.');
      const id = operatorIdOf(n) as OperatorId;
      const c = anyCtx();
      // The same name again (any case or spacing) is the same operator; a hidden one comes back.
      const have = (await t.query('SELECT hidden, deleted FROM operators WHERE id = ?', [id]))[0];
      if (!have) await run([insert('operators', { id, name: n, hidden: 0, ...sync(c) }), set(c, 'operators', id, 'name', n)]);
      else await run([...(have['hidden'] === 1 ? [set(c, 'operators', id, 'hidden', 0)] : []), ...(have['deleted'] === 1 ? [set(c, 'operators', id, 'deleted', 0)] : [])]);
      return id;
    },

    async setOperator(id) {
      if (!(await t.query('SELECT id FROM operators WHERE id = ? AND deleted = 0', [id])).length) fail('not_found', 'operator not found');
      const meta = (key: string, value: string) => ({ sql: 'INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', params: [key, value] });
      await run([meta('operator_id', id), meta('operator_confirmed_at', clock().toISOString())]);
      operatorId = id;
    },

    async setOperatorHidden(id, hidden) {
      await run([set(ctx(), 'operators', id, 'hidden', hidden ? 1 : 0)]);
    },

    // ---------- Settings, Excel ----------
    getSettings: settings,

    async updateSettings(patch) {
      const statements = Object.entries(patch)
        .filter(([k, v]) => k in SETTING_DEFAULTS && typeof v === 'boolean')
        .map(([k, v]) => ({ sql: 'INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', params: [`settings.${k}`, v ? '1' : '0'] }));
      await run(statements);
      return settings();
    },

    buildExportSheets: () => buildExportSheets(db),

    excelSave,
    setExcelSave: (patch) =>
      serial(async () => {
        if (patch.at !== undefined && !isClockTime(patch.at)) fail('invalid_input', 'Type a time like 17:00.');
        const was = await excelSave();
        await putExcel({
          ...was,
          ...(patch.at === undefined ? {} : { at: patch.at }),
          ...(patch.auto === undefined || patch.auto === was.auto ? {} : { auto: patch.auto, autoSince: patch.auto ? clock().toISOString() : null }),
        });
        return excelSave();
      }),
    // In the queue, so no command changes the data while the sheets are read.
    saveExcel: () =>
      serial(async () => {
        const at = clock().toISOString();
        let result: Pick<ExcelSave, 'error'> & Partial<Pick<ExcelSave, 'savedAt'>>;
        try {
          await native.saveWorkbook(await buildExportSheets(db));
          result = { savedAt: at, error: null };
        } catch (e) {
          result = { error: { at, message: e instanceof Error ? e.message : String(e) } };
        }
        await putExcel({ ...(await excelSave()), ...result });
        return excelSave();
      }),

    // ---------- Sync ----------
    async syncCards() {
      const rows = await t.query('SELECT key, kind, tbl, row_id, col, detail FROM sync_cards ORDER BY kind, key');
      return rows.map((r) => {
        const detail = JSON.parse(str(r, 'detail')) as Record<string, unknown>;
        const kind = str(r, 'kind') as SyncCard['kind'];
        const choices =
          kind === 'fork' ? (detail['groups'] as { id: string }[][]).map((g) => g[0]!.id) : kind === 'deleted' ? ['restore', 'keep'] : (detail['heads'] as { id: string }[]).map((h) => h.id);
        return { key: str(r, 'key'), kind, tbl: str(r, 'tbl'), rowId: str(r, 'row_id'), col: strOrNull(r, 'col'), detail, choices };
      });
    },

    syncCardsView: async () => syncCardsView(db, await adapter.syncCards(), await deviceLabels(t.query, deviceId, await myLabel())),

    /** A choice writes a fact that names what it saw, so every device closes the card once it merges it (design section 6). */
    async resolveCard(key, choice) {
      const card = (await adapter.syncCards()).find((x) => x.key === key) ?? fail('not_found', 'card not found');
      if (!card.choices.includes(choice)) fail('invalid_input', 'not a choice of this card');
      const c = ctx();
      if (card.kind === 'deleted') {
        await run([set(c, 'records', card.rowId, 'deleted', choice === 'keep' ? 1 : 0, choice === 'keep' ? { headOfChip: card.rowId } : {})]);
      } else if (card.kind === 'register') {
        const [tbl, col] = card.col!.split('.') as [string, string];
        const head = (card.detail['heads'] as { id: string; value: SqlValue }[]).find((h) => h.id === choice)!;
        await run([set(c, tbl, card.rowId, col, head.value)]);
      } else if (card.kind === 'value') {
        const head = (card.detail['heads'] as { id: string; value: [SqlValue, SqlValue, SqlValue] }[]).find((h) => h.id === choice)!;
        const cur = (await t.query('SELECT value_num, value_text, value_ref FROM field_values WHERE record_id = ? AND field_def_id = ?', [card.rowId, card.col!]))[0] ?? {};
        const [n, x, r] = head.value;
        await run([insert('value_edits', { id: c.id(), record_id: card.rowId, field_def_id: card.col!, old_num: cur['value_num'] ?? null, old_text: cur['value_text'] ?? null, old_ref: cur['value_ref'] ?? null, new_num: n, new_text: x, new_ref: r, edited_at: c.now, device_id: c.deviceId, operator_id: c.operatorId, hlc: c.hlc() })]);
      } else {
        // A pick names the picks of this fork it saw; picks of the chip's other forks stay theirs.
        const members = new Set((card.detail['groups'] as { id: string }[][]).flat().map((e) => e.id));
        const picks = (await t.query("SELECT id, value, base_ids FROM sync_sets WHERE tbl = 'chips' AND row_id = ? AND col = 'pick'", [card.rowId])).filter((p) => members.has(JSON.parse(str(p, 'value')) as string));
        await run([set(c, 'chips', card.rowId, 'pick', choice, { base: heads(picks.map((p) => ({ id: str(p, 'id'), base: JSON.parse(str(p, 'base_ids')) as string[] }))) })]);
      }
      db.invalidate();
    },

    syncStatus: () => engine.status(),
    syncNow: () => serial(() => engine.syncNow()),
    /** G9: what the import did, for the summary on board 23. A file that can't be read or merged changes nothing. */
    importSyncFile: (bytes) =>
      serial(async () => {
        const at = clock().toISOString();
        const before = await engine.status();
        let plan: MergePlan | null = null;
        let relayed = false;
        let result: SyncImportResult['result'];
        let error: string | null = null;
        try {
          result = await engine.importFile(bytes, { onPlan: (p) => (plan = p), onRelay: () => (relayed = true) });
        } catch (e) {
          if (!(e instanceof NotReady || e instanceof MergeError)) throw e;
          result = 'error';
          error = `The file is damaged or not a Chip Tracker sync file (${e.message}).`;
        }
        const after = await engine.status();
        if (result === 'error' && !error) error = after.errors.at(-1)?.error ?? 'The file could not be merged.';
        let h: ReturnType<typeof headerOf> | null = null;
        try {
          h = headerOf(bytes);
        } catch {
          h = null; // not even a header line
        }
        const labels = await deviceLabels(t.query, deviceId, await myLabel());
        const merged = plan as MergePlan | null;
        return {
          result,
          error,
          device: h ? labels(h.device) : null,
          deviceId: h?.device ?? null,
          from: h ? h.from + 1 : null,
          to: h?.to ?? null,
          rows: h?.rows ?? null,
          inserted: merged?.inserted ?? 0,
          waiting: merged?.parked ?? 0,
          newCards: Math.max(0, after.cards - before.cards),
          relayed,
          at,
        };
      }),
    exportSyncFile: (o) =>
      serial(async () => {
        const f = await engine.exportFile(o.everything);
        const h = headerOf(f.bytes);
        const saved = await o.save(`chip-tracker-${deviceId.slice(0, 8)}-${h.from}-${h.to}.ctsync`, f.bytes);
        if (saved) await engine.exported(f.to, f.epoch);
        return { saved, rows: h.rows };
      }),

    setSyncFolder: (path) =>
      serial(async () => {
        const p = path?.trim() || null;
        if (p && !opts.openSyncFolder) fail('invalid_input', 'This device has no shared folder.');
        await t.tx([
          p
            ? { sql: "INSERT INTO app_meta (key, value) VALUES ('sync.folder_path', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", params: [p] }
            : { sql: "DELETE FROM app_meta WHERE key = 'sync.folder_path'" },
        ]);
        engine.setFolder(p ? opts.openSyncFolder!(p) : null, p);
        return engine.syncNow();
      }),

    async setDeviceLabel(label) {
      const l = label.normalize('NFC').trim().replace(/\s+/g, ' ');
      if (!l) fail('invalid_input', 'Type a label.');
      const c = anyCtx();
      const have = (await t.query('SELECT 1 FROM devices WHERE id = ?', [deviceId])).length > 0;
      await run([
        ...(have ? [] : [insert('devices', { id: deviceId, label: l, ...sync(c) })]),
        set(c, 'devices', deviceId, 'label', l),
        { sql: "INSERT INTO app_meta (key, value) VALUES ('sync.label', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", params: [l] },
      ]);
    },
  };

  // Every command that writes waits for the one before it, and for any merge.
  const writers = [
    'createChipTypeFromTemplate', 'saveSetup', 'addFixture', 'addChoiceItem', 'addMaterial', 'importExpectedList', 'checkIn', 'startRun', 'setRunPhase', 'logPass', 'correctValues',
    'removeChip', 'polishOne', 'unmountRun', 'finalInspection', 'checkOut', 'deleteChip', 'addPhoto', 'addTool', 'setToolRetired', 'createRecipeVersion', 'addOperator', 'setOperator',
    'setOperatorHidden', 'updateSettings', 'resolveCard', 'setDeviceLabel',
  ] as const;
  for (const k of writers) {
    const f = adapter[k] as (...args: unknown[]) => Promise<unknown>;
    (adapter as unknown as Record<string, unknown>)[k] = (...args: unknown[]) => serial(() => f(...args));
  }

  internalsOf.set(adapter, {
    transport: t,
    now: () => clock,
    setNow(now) {
      clock = now;
    },
    get deviceId() {
      return deviceId;
    },
    merge: (lines, src) => serial(() => merge(lines, src)),
    engine,
    async outbox(from = 0, to = Number.MAX_SAFE_INTEGER) {
      return (await t.query('SELECT seq, line, hlc FROM sync_outbox WHERE seq > ? AND seq <= ? ORDER BY seq', [from, to])).map((r) => ({ seq: Number(r['seq']), line: str(r, 'line'), hlc: Number(r['hlc']) }));
    },
  });
  return adapter;
}

async function pickedOperator(t: SqlTransport): Promise<string | null> {
  const rows = await t.query("SELECT m.value FROM app_meta m JOIN operators o ON o.id = m.value WHERE m.key = 'operator_id' AND o.deleted = 0");
  return rows[0]?.['value'] ? String(rows[0]['value']) : null;
}

async function ensureDeviceId(t: SqlTransport): Promise<string> {
  const rows = await t.query("SELECT value FROM app_meta WHERE key = 'device_id'");
  if (rows[0]?.['value']) return String(rows[0]['value']);
  const id = uuid();
  await t.tx([{ sql: "INSERT INTO app_meta (key, value) VALUES ('device_id', ?)", params: [id] }]);
  return id;
}
