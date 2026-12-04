// Migration 003 on databases the v2 app logged (fixtures/), ported from docs/sync-proto/migration.test.ts:
// the author's re-key check (views unchanged on the 83-chip sample) and adversary B's F3b, F4a, F4b
// (worktree agent-a3fca6a10aaee8907), plus legacy twins, deletes, pre-sync laptops and typed reasons.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { adapterInternals, createDataAdapter } from '../adapter';
import { ids } from '../identity';
import { REWORK_EVENTS, type TransitionName } from '../lifecycle';
import { migrate } from '../migrations';
import { buildMap } from '../migrations/003-rekey';
import { freshAdapter, testNative } from '../test-helpers';
import type { SqlTransport } from '../transport';
import type { DataAdapter } from '../types';
import { loadFixture } from './fixtures/load';
import { foldChip, type Ev } from './fold';
import { world } from './world';

async function everyView(a: DataAdapter): Promise<unknown> {
  const types = await a.listChipTypes();
  const chips = await a.chips();
  const out: Record<string, unknown> = { types, chips, home: await a.home(), gp: await a.grindPolishView(), tools: await a.toolsView(), xlsx: await a.buildExportSheets() };
  for (const ty of types) {
    out['setup:' + ty.name] = await a.getSetup(ty.id);
    out['analyze:' + ty.name] = await a.analyze(ty.id);
    out['mount:' + ty.name] = await a.mountView(ty.id);
    out['recipes:' + ty.name] = await a.recipes(ty.id);
    out['checkin:' + ty.name] = await a.checkInView(ty.id);
  }
  for (const c of chips.rows) {
    const d = await a.chipDetail(c.chipId);
    out['chip:' + c.chipCode] = d;
    for (const it of d.timeline) {
      if (it.runId && !out['run:' + it.runId]) {
        const run = await a.fixtureRunView(it.runId);
        out['run:' + it.runId] = run;
        for (const p of run.passes) out['pass:' + p.passId] = await a.passView(p.passId);
      }
    }
  }
  return out;
}

const open = (t: SqlTransport, deviceId = 'phone-1') => createDataAdapter({ transport: t, native: testNative(), deviceId, now: () => new Date('2026-11-23T10:30:00Z') });

/** Folds every chip from its backfilled base links and compares with the stored status, rework count and head. */
async function foldMatchesStored(t: SqlTransport) {
  const bad: string[] = [];
  for (const c of await t.query('SELECT record_id, chip_code, status, head_event_id FROM chips')) {
    const rows = await t.query('SELECT id, type, reason_key, run_id, slot, base_event_id, setup_version_id, hlc, device_id FROM chip_events WHERE chip_id = ?', [c['record_id']!]);
    const evs: Ev[] = rows.map((r) => ({ id: String(r['id']), type: String(r['type']) as TransitionName, reason: (r['reason_key'] as string) ?? null, run: (r['run_id'] as string) ?? null, slot: (r['slot'] as number) ?? null, base: (r['base_event_id'] as string) ?? null, chipType: 'x', version: String(r['setup_version_id']), hlc: Number(r['hlc']), device: String(r['device_id']) }));
    const f = foldChip(evs);
    const stored = rows.filter((r) => REWORK_EVENTS.includes(String(r['type']) as TransitionName)).length;
    const head = (c['head_event_id'] as string | null) ?? null;
    if (f.state !== c['status'] || f.rework !== stored || f.conflicts || f.head !== head) bad.push(`${String(c['chip_code'])}: fold ${f.state}/${f.rework}/${f.head} stored ${String(c['status'])}/${stored}/${head}`);
  }
  return bad;
}

async function hlcMonotonic(t: SqlTransport) {
  const bad: string[] = [];
  for (const r of await t.query("SELECT m.name FROM sqlite_master m WHERE m.type = 'table' AND m.name != 'sync_outbox' AND EXISTS (SELECT 1 FROM pragma_table_info(m.name) WHERE name = 'hlc')")) {
    const hs = (await t.query(`SELECT hlc FROM ${String(r['name'])} ORDER BY rowid`)).map((x) => Number(x['hlc']));
    if (hs.some((h, i) => !h || (i > 0 && h <= hs[i - 1]!))) bad.push(String(r['name']));
  }
  return bad;
}

/** The path of the first difference, with both values, or null. */
function firstDiff(a: unknown, b: unknown, path = ''): string | null {
  if (JSON.stringify(a) === JSON.stringify(b)) return null;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const d = firstDiff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
      if (d) return d;
    }
  }
  return `${path}: ${JSON.stringify(a)?.slice(0, 300)} vs ${JSON.stringify(b)?.slice(0, 300)}`;
}

/** The fixture views predate the sync screens: their marks (G8) and card flags are new keys, left out of the comparison. */
const SYNC_MARKS = new Set(['card', 'eventId', 'device', 'mergeState', 'duplicateOf', 'cardKey']);
const withoutSyncMarks = (k: string, v: unknown) => (SYNC_MARKS.has(k) ? undefined : v);

const clean = async (t: SqlTransport) => ({ fk: await t.query('PRAGMA foreign_key_check'), integrity: (await t.query('PRAGMA integrity_check'))[0]!['integrity_check'] });

/** Replaces every old id, and every typed item's old key, by what the re-key made of it. */
async function substitution(t: SqlTransport) {
  const { map, typedItems } = await buildMap(t);
  const pairs: [string, string][] = [];
  for (const m of map.values()) for (const [o, n] of m) pairs.push([o, n]);
  for (const [oldId, it] of typedItems) pairs.push([`"${it.oldKey}"`, `"${map.get('choice_items')?.get(oldId) ?? oldId}"`]);
  return (json: string) => pairs.reduce((s, [o, n]) => s.split(o).join(n), json);
}

describe('migration 003 on a database the v2 app logged', () => {
  for (const asV1Phone of [false, true]) {
    it(`the 83-chip sample${asV1Phone ? ', as the v1 phone after 002' : ''}: one transaction, every view unchanged after id substitution, folds equal stored state`, async () => {
      const legacy = await loadFixture('v2-sample', { asV1Phone });
      const sub = await substitution(legacy);
      const expected = sub(gunzipSync(readFileSync(new URL(`./fixtures/${asV1Phone ? 'v1-phone' : 'v2'}-sample.views.json.gz`, import.meta.url))).toString('utf8'));
      const native = testNative();
      const started = performance.now();
      const r = await migrate(legacy, native);
      const ms = performance.now() - started;
      expect(native.snapshots).toEqual(['pre-migration']);
      expect(await clean(legacy)).toEqual({ fk: [], integrity: 'ok' });
      console.log('sample migration 003', JSON.stringify({ asV1Phone, ms: Math.round(ms), ...r.rekey, kept: r.rekey?.kept.length }));
      const a = await open(legacy);
      expect(await foldMatchesStored(legacy)).toEqual([]);
      expect(await hlcMonotonic(legacy)).toEqual([]);
      const lp = (await a.listChipTypes()).find((x) => x.name === 'LPDN2')!;
      expect(lp.id).toBe(ids.chipType('LPDN2'));
      const some = (await a.chips()).rows[0]!;
      expect(some.chipId).toBe(ids.chip(some.chipCode));
      expect(firstDiff(JSON.parse(JSON.stringify(await everyView(a), withoutSyncMarks)), JSON.parse(expected))).toBe(null);
      // the rebuilt table takes a second v2: the version number is no longer unique
      const v = (await legacy.query('SELECT * FROM setup_versions WHERE chip_type_id = ? LIMIT 1', [lp.id]))[0]!;
      await legacy.tx([{ sql: 'INSERT INTO setup_versions (id, chip_type_id, version, notes, created_at, updated_at, device_id, deleted) VALUES (?, ?, ?, NULL, ?, ?, ?, 0)', params: ['twin', lp.id, v['version'] as number, '2026-12-01', '2026-12-01', 'laptop'] }]);
    }, 120_000);
  }
});

describe('migration 003 repros (adversary B F3b, F4a, F4b) and legacy cases', () => {
  it('F3b a list imported three times on the phone re-keys: duplicates keep their ids, nothing aborts', async () => {
    const t = await loadFixture('v2-list-three-times');
    const r = await migrate(t, testNative());
    console.log('F3b kept', JSON.stringify(r.rekey!.kept.map((k) => k.tbl)));
    // Imports 2 and 3 added no rows (every code was known), so they share one key: one keeps its random id.
    expect(r.rekey!.kept.filter((k) => k.tbl === 'expected_lists')).toHaveLength(1);
    expect(await t.query('SELECT COUNT(*) AS n FROM expected_lists')).toEqual([{ n: 3 }]);
    expect(await clean(t)).toEqual({ fk: [], integrity: 'ok' });
  });

  it('F4a phone clock stepped back 4 s between check-in and mount: the backfilled fold equals chips.status', async () => {
    const t = await loadFixture('v2-clock-back');
    await migrate(t, testNative());
    const evs = await t.query('SELECT type, at, hlc FROM chip_events WHERE chip_id = ? ORDER BY rowid', [ids.chip('K-1')]);
    console.log('F4a', JSON.stringify(evs));
    expect(await foldMatchesStored(t)).toEqual([]);
    expect(String(evs[1]!['at']) < String(evs[0]!['at'])).toBe(true);
    expect(Number(evs[1]!['hlc'])).toBeGreaterThan(Number(evs[0]!['hlc'])); // monotonic although `at` went back
  });

  it('F4b field_values is WITHOUT ROWID: the plan never reads its rowid and gives it no hlc', async () => {
    const t = await loadFixture('v2-sample');
    const r = await migrate(t, testNative());
    expect(r.rekey!.statements).toBeGreaterThan(0);
    const cols = (await t.query("SELECT name FROM pragma_table_info('field_values')")).map((x) => x['name']);
    expect(cols).not.toContain('hlc');
    expect(await t.query('SELECT rowid FROM field_values').then(() => 'ok', (e: Error) => e.message)).toMatch(/no such column: rowid/);
  }, 120_000);

  it('legacy twins and deletes: a deleted LPDN2 keeps its id, the live one takes the deterministic id; deletes become register facts', async () => {
    const t = await loadFixture('v2-twins-and-delete');
    const { map } = await buildMap(t);
    const live = String((await t.query('SELECT id FROM chip_types WHERE deleted = 0'))[0]!['id']);
    const old = String((await t.query('SELECT id FROM chip_types WHERE deleted = 1'))[0]!['id']);
    const r = await migrate(t, testNative());
    expect(map.get('chip_types')!.get(live)).toBe(ids.chipType('LPDN2'));
    expect(r.rekey!.kept.find((k) => k.tbl === 'chip_types')?.id).toBe(old);
    expect(await clean(t)).toEqual({ fk: [], integrity: 'ok' });
    const head = (await t.query('SELECT head_event_id FROM chips WHERE record_id = ?', [ids.chip('Z-1')]))[0]!['head_event_id'];
    expect(await t.query("SELECT tbl, value, head_event_id FROM sync_sets WHERE row_id = ? AND col = 'deleted'", [ids.chip('Z-1')])).toEqual([{ tbl: 'records', value: '1', head_event_id: head }]);
    expect(await t.query("SELECT COUNT(*) AS n FROM sync_sets WHERE tbl = 'chip_types' AND col = 'deleted' AND row_id = ?", [old])).toEqual([{ n: 1 }]);
    // Checking Z-1 in again finds the same chip, so it is restored or refused, never made twice.
    const a = await open(t);
    await adapterInternals(a).setOperator(await adapterInternals(a).addOperator('Mei'));
    await expect(a.checkIn({ chipTypeId: ids.chipType('LPDN2') as never, chipCode: 'Z-1', result: 'accept', values: [] })).rejects.toMatchObject({ code: 'invalid_transition' });
    expect(await t.query("SELECT COUNT(*) AS n FROM records WHERE kind = 'chip'")).toEqual([{ n: 1 }]);
  });

  it('laptops that logged before sync: one template v1 and one chip id on both; a hand-edited v1 stays apart; a fresh install makes the same v1', async () => {
    const rowsOf = async (t: SqlTransport) => {
      const one = async (sql: string) => (await t.query(sql)).map((r) => Object.values(r).join(' ')).sort();
      return {
        versions: await one('SELECT id, version FROM setup_versions'),
        fields: await one('SELECT id FROM field_defs'),
        lists: await one('SELECT id FROM choice_lists'),
        items: await one('SELECT id, key FROM choice_items'),
        fixtures: await one('SELECT id FROM fixtures'),
        recipes: await one('SELECT id FROM recipes'),
      };
    };
    const laptop = async (name: 'a' | 'b' | 'c') => {
      const t = await loadFixture(`v2-laptop-${name}`);
      await migrate(t, testNative());
      expect(await clean(t)).toEqual({ fk: [], integrity: 'ok' });
      const chip = (await t.query("SELECT id, setup_version_id FROM records WHERE id = ?", [ids.chip('X-1')])).map((r) => Object.values(r).join(' '));
      return { ...(await rowsOf(t)), chip, current: (await t.query("SELECT value FROM sync_sets WHERE col = 'current_setup_version_id'")).map((r) => r['value']) };
    };
    const A = await laptop('a');
    const B = await laptop('b');
    const C = await laptop('c');
    console.log('pre-sync laptops', JSON.stringify({ A: A.versions, B: B.versions, C: C.versions }));
    expect(B).toEqual(A);
    expect(C.versions).not.toEqual(A.versions);
    expect(C.chip[0]!.split(' ')[0]).toBe(A.chip[0]!.split(' ')[0]); // the same chip either way
    // A laptop installed after sync ships makes LPDN2 from the same template: the same v1, lists, items, fixtures and recipe.
    const fresh = await freshAdapter();
    await fresh.adapter.createChipTypeFromTemplate('lpdn2');
    const { chip: _c, current: _k, ...migrated } = A;
    expect(await rowsOf(fresh.transport)).toEqual(migrated);
  });

  it('legacy typed reasons "Chip >5µm" and "Chip <5µm": two items, and each old key resolves to its own label', async () => {
    const t = await loadFixture('v2-typed-reasons');
    const keys = (await t.query("SELECT key FROM choice_items WHERE label LIKE 'Chip %' ORDER BY rowid")).map((r) => String(r['key']));
    console.log('legacy keys', keys); // the old slugKey: chip_5_m and chip_5_m_2
    expect(keys).toEqual(['chip_5_m', 'chip_5_m_2']);
    await migrate(t, testNative());
    const newList = ids.choiceList(ids.chipType('LPDN2'), 'reject_reasons');
    const resolve = async (key: string) => (await t.query('SELECT i.id, i.label FROM choice_aliases a JOIN choice_items i ON i.id = a.item_id WHERE a.list_id = ? AND a.key = ?', [newList, key]))[0];
    expect((await resolve('chip_5_m'))!['id']).toBe(ids.choiceItem(newList, 'Chip >5µm'));
    expect((await resolve('chip_5_m_2'))!['label']).toBe('Chip <5µm');
    const ev = (await t.query("SELECT reason_key FROM chip_events WHERE type = 'reject'"))[0]!;
    expect(ev['reason_key']).toBe('chip_5_m_2'); // the logged value is never rewritten
    expect(await clean(t)).toEqual({ fk: [], integrity: 'ok' });
    const detail = JSON.stringify(await (await open(t)).chipDetail(ids.chip('R-1') as never));
    expect(detail).toContain('Chip <5µm');
    expect(detail).not.toContain('Chip >5µm');
  });

  it('a chip still expected at the upgrade: deleting it on the phone makes no card on the laptop that imports it', async () => {
    const t = await loadFixture('v2-sample', { asV1Phone: true });
    await migrate(t, testNative());
    const phone = await createDataAdapter({ transport: t, native: testNative({ device: 'phone' }), deviceId: 'phone-1', now: () => new Date('2026-11-30T08:00:00Z') });
    await adapterInternals(phone).setOperator(await adapterInternals(phone).addOperator('Jin'));
    const waiting = (await t.query("SELECT record_id FROM chips WHERE status = 'expected' LIMIT 1"))[0];
    expect(waiting).toBeDefined();
    await phone.deleteChip(String(waiting!['record_id']) as never);
    let file: Uint8Array = new Uint8Array();
    await phone.exportSyncFile({ everything: true, save: async (_n, b) => ((file = b), true) });
    const laptop = await world('2026-11-30T09:00:00Z').device('DESK-1');
    expect(await laptop.a.importSyncFile(file)).toMatchObject({ result: 'applied', waiting: 0, newCards: 0 });
  }, 120_000);

  it('the outbox holds every row the database held before sync, parents first, once', async () => {
    const t = await loadFixture('v2-sample');
    await migrate(t, testNative());
    const tables = (await t.query('SELECT tbl, MIN(seq) AS first FROM sync_outbox GROUP BY tbl ORDER BY first')).map((r) => String(r['tbl']));
    expect(tables.indexOf('chip_types')).toBeLessThan(tables.indexOf('records'));
    expect(tables.indexOf('records')).toBeLessThan(tables.indexOf('chip_events'));
    const n = (await t.query('SELECT COUNT(*) AS n FROM sync_outbox'))[0]!['n'];
    await migrate(t, testNative()); // opening again does not copy twice
    expect((await t.query('SELECT COUNT(*) AS n FROM sync_outbox'))[0]!['n']).toBe(n);
    expect(Number(n)).toBeGreaterThan(1000);
  }, 120_000);
});
