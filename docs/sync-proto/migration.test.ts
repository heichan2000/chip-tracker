// THROWAWAY PROTOTYPE tests. Migration 002 on the real schema and the real adapter (sql.js): the author's
// re-key prototype (views unchanged on the 83-chip sample) and adversary B's F3b, F4a, F4b
// (worktree agent-a3fca6a10aaee8907, adversary/sync.adv.test.ts), plus legacy collisions and deletes.
import { createDataAdapter } from '../../src/data/adapter';
import { REWORK_EVENTS, type TransitionName } from '../../src/data/lifecycle';
import { seedSampleData } from '../../src/data/sample';
import { freshAdapter, values } from '../../src/data/test-helpers';
import type { SqlTransport } from '../../src/data/transport';
import type { DataAdapter } from '../../src/data/types';
import { foldChip, type Ev } from './fold';
import { ids } from './ids';
import { buildMap, migrate002 } from './rekey';

const checksOk = { ci_edge_chipping: 'pass', ci_cracks: 'pass', ci_contamination: 'pass' };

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

/** Folds every chip from its backfilled base links and compares with the stored status and rework count. */
async function foldMatchesStored(t: SqlTransport) {
  const bad: string[] = [];
  for (const c of await t.query('SELECT record_id, chip_code, status FROM chips')) {
    const rows = await t.query('SELECT id, type, reason_key, run_id, slot, base_event_id, setup_version_id, hlc, device_id FROM chip_events WHERE chip_id = ?', [c['record_id'] as string]);
    const evs: Ev[] = rows.map((r) => ({ id: String(r['id']), type: String(r['type']) as TransitionName, reason: (r['reason_key'] as string) ?? null, run: (r['run_id'] as string) ?? null, slot: (r['slot'] as number) ?? null, base: (r['base_event_id'] as string) ?? null, chipType: 'x', version: String(r['setup_version_id']), hlc: Number(r['hlc']), device: String(r['device_id']) }));
    const f = foldChip(evs);
    const stored = rows.filter((r) => REWORK_EVENTS.includes(String(r['type']) as TransitionName)).length;
    if (f.state !== c['status'] || f.rework !== stored || f.conflicts) bad.push(`${c['chip_code']}: fold ${f.state}/${f.rework} stored ${c['status']}/${stored}`);
  }
  return bad;
}

async function hlcMonotonic(t: SqlTransport) {
  const bad: string[] = [];
  for (const r of await t.query("SELECT m.name FROM sqlite_master m WHERE m.type = 'table' AND EXISTS (SELECT 1 FROM pragma_table_info(m.name) WHERE name = 'hlc')")) {
    const hs = (await t.query(`SELECT hlc FROM ${r['name']} ORDER BY rowid`)).map((x) => Number(x['hlc']));
    if (hs.some((h, i) => !h || (i > 0 && h <= hs[i - 1]!))) bad.push(String(r['name']));
  }
  return bad;
}

const clean = async (t: SqlTransport) => ({ fk: await t.query('PRAGMA foreign_key_check'), integrity: (await t.query('PRAGMA integrity_check'))[0]!['integrity_check'] });

describe('migration 002 on the real schema', () => {
  it('the 83-chip sample: one transaction, every view unchanged after id substitution, folds equal stored state', async () => {
    const h = await freshAdapter('2026-11-23T10:30:00Z');
    await seedSampleData(h.adapter);
    const before = JSON.stringify(await everyView(h.adapter));
    const started = performance.now();
    const r = await migrate002(h.transport, 'phone-device');
    const ms = performance.now() - started;
    expect(await clean(h.transport)).toEqual({ fk: [], integrity: 'ok' });
    let expected = before;
    for (const m of r.map.values()) for (const [o, n] of m) expected = expected.split(o).join(n);
    const a = await createDataAdapter({ transport: h.transport, native: h.native, deviceId: 'test-device', now: () => new Date('2026-11-23T10:30:00Z') });
    const after = JSON.stringify(await everyView(a));
    const sizes = Object.fromEntries([...r.map].map(([k, v]) => [k, v.size]));
    console.log('sample re-key', JSON.stringify({ rekeyed: sizes, kept: r.kept.length, statements: r.statements, ms: Math.round(ms), viewBytes: after.length }));
    expect(after).toBe(expected);
    expect(await foldMatchesStored(h.transport)).toEqual([]);
    expect(await hlcMonotonic(h.transport)).toEqual([]);
    const lp = (await a.listChipTypes()).find((x) => x.name === 'LPDN2')!;
    expect(lp.id).toBe(ids.chipType('LPDN2'));
    // the rebuilt tables take a second v2: the version number is no longer unique
    const v = (await h.transport.query('SELECT * FROM setup_versions WHERE chip_type_id = ? LIMIT 1', [lp.id]))[0]!;
    await h.transport.tx([{ sql: 'INSERT INTO setup_versions (id, chip_type_id, version, notes, created_at, updated_at, device_id, deleted) VALUES (?, ?, ?, NULL, ?, ?, ?, 0)', params: ['twin', lp.id, v['version'] as number, '2026-12-01', '2026-12-01', 'laptop'] }]);
    const some = (await a.chips()).rows[0]!;
    expect(some.chipId).toBe(ids.chip(some.chipCode));
  }, 120_000);

  it('F3b a list imported three times on the phone re-keys: duplicates keep their ids, nothing aborts', async () => {
    const P = await freshAdapter('2026-11-20T08:00:00Z');
    const lp = await P.adapter.createChipTypeFromTemplate('lpdn2');
    for (let i = 0; i < 3; i++) await P.adapter.importExpectedList(lp, [['Chip ID'], ['L-1'], ['L-2']], 'Lot 12');
    await expect(buildMap(P.transport)).resolves.toBeDefined();
    const r = await migrate002(P.transport, 'phone-device');
    console.log('F3b kept', JSON.stringify(r.kept.map((k) => k.tbl)));
    // Imports 2 and 3 added no rows (every code was known), so they share one key: one keeps its random id.
    expect(r.kept.filter((k) => k.tbl === 'expected_lists')).toHaveLength(1);
    expect(await P.transport.query('SELECT COUNT(*) AS n FROM expected_lists')).toEqual([{ n: 3 }]);
    expect(await clean(P.transport)).toEqual({ fk: [], integrity: 'ok' });
  });

  it('F4a phone clock stepped back 4 s between check-in and mount: the backfilled fold equals chips.status', async () => {
    const P = await freshAdapter('2026-11-20T10:00:05Z');
    const lp = await P.adapter.createChipTypeFromTemplate('lpdn2');
    const s = await P.adapter.getSetup(lp);
    await P.adapter.checkIn({ chipTypeId: lp, chipCode: 'K-1', result: 'accept', values: values(s, { ...checksOk, above_square: 150 }) });
    P.setNow('2026-11-20T10:00:01Z');
    const k1 = (await P.adapter.scanLookup('K-1')) as { chipId: string };
    await P.adapter.startRun({ fixtureId: s.fixtures[0]!.id, slots: [k1.chipId as never, null, null, null, null, null] });
    await migrate002(P.transport, 'phone-device');
    const evs = await P.transport.query("SELECT type, at, hlc FROM chip_events WHERE chip_id = ? ORDER BY rowid", [ids.chip('K-1')]);
    console.log('F4a', JSON.stringify(evs));
    expect(await foldMatchesStored(P.transport)).toEqual([]);
    expect(Number(evs[1]!['hlc'])).toBeGreaterThan(Number(evs[0]!['hlc'])); // monotonic although `at` went back
  });

  it('F4b field_values is WITHOUT ROWID: the plan never reads its rowid and gives it no hlc', async () => {
    const P = await freshAdapter('2026-11-20T10:00:00Z');
    await seedSampleData(P.adapter);
    const r = await migrate002(P.transport, 'phone-device');
    expect(r.statements).toBeGreaterThan(0);
    const cols = (await P.transport.query("SELECT name FROM pragma_table_info('field_values')")).map((x) => x['name']);
    expect(cols).not.toContain('hlc');
    expect(await P.transport.query('SELECT rowid FROM field_values').then(() => 'ok', (e: Error) => e.message)).toMatch(/no such column: rowid/);
  }, 120_000);

  it('legacy twins and deletes: a deleted LPDN2 keeps its id, the live one takes the deterministic id; deletes become register facts', async () => {
    const P = await freshAdapter('2026-11-20T08:00:00Z');
    const old = await P.adapter.createChipTypeFromTemplate('lpdn2');
    await P.transport.tx([
      { sql: 'UPDATE chip_types SET deleted = 1 WHERE id = ?', params: [old] },
      { sql: 'UPDATE fixtures SET deleted = 1 WHERE chip_type_id = ?', params: [old] },
    ]);
    const lp = await P.adapter.createChipTypeFromTemplate('lpdn2');
    const s = await P.adapter.getSetup(lp);
    const z = await P.adapter.checkIn({ chipTypeId: lp, chipCode: 'Z-1', result: 'accept', values: values(s, { ...checksOk, above_square: 140 }) });
    await P.adapter.deleteChip(z.chipId);
    const r = await migrate002(P.transport, 'phone-device');
    expect(r.map.get('chip_types')!.get(lp)).toBe(ids.chipType('LPDN2'));
    expect(r.kept.find((k) => k.tbl === 'chip_types')?.id).toBe(old);
    expect(await clean(P.transport)).toEqual({ fk: [], integrity: 'ok' });
    const sets = await P.transport.query("SELECT tbl, value FROM sync_sets WHERE row_id = ? AND col = 'deleted'", [ids.chip('Z-1')]);
    expect(sets).toEqual([{ tbl: 'records', value: '1' }]);
  });

  it('laptops that logged before sync: one template v1 and one chip id on both; a hand-edited v1 stays apart', async () => {
    const laptop = async (start: string, edit = false) => {
      const h = await freshAdapter(start);
      const lp = await h.adapter.createChipTypeFromTemplate('lpdn2');
      if (edit) await h.transport.tx([{ sql: "UPDATE field_defs SET label = 'Height' WHERE stable_key = 'above_square'" }]);
      const s = await h.adapter.getSetup(lp);
      await h.adapter.checkIn({ chipTypeId: lp, chipCode: 'X-1', result: 'accept', values: values(s, { ...checksOk, above_square: 150 }) });
      await migrate002(h.transport, `laptop-${start}`);
      expect(await clean(h.transport)).toEqual({ fk: [], integrity: 'ok' });
      const one = async (sql: string) => (await h.transport.query(sql)).map((r) => Object.values(r).join(' ')).sort();
      return {
        versions: await one('SELECT id, version FROM setup_versions'),
        fields: await one('SELECT id FROM field_defs'),
        recipes: await one('SELECT id FROM recipes'),
        chip: await one("SELECT id, setup_version_id FROM records WHERE kind = 'chip'"),
        current: await one("SELECT value FROM sync_sets WHERE col = 'current_setup'"),
      };
    };
    const A = await laptop('2026-12-01T08:00:00Z');
    const B = await laptop('2026-12-01T09:30:00Z');
    const C = await laptop('2026-12-01T10:00:00Z', true);
    console.log('pre-sync laptops', JSON.stringify({ A: A.versions, B: B.versions, C: C.versions }));
    expect(B).toEqual(A);
    expect(C.versions).not.toEqual(A.versions);
    expect(C.chip[0]!.split(' ')[0]).toBe(A.chip[0]!.split(' ')[0]); // the same chip either way
  });

  it('legacy typed reasons "Chip >5µm" and "Chip <5µm": two items, and each old key resolves to its own label', async () => {
    const P = await freshAdapter('2026-11-20T08:00:00Z');
    const lp = await P.adapter.createChipTypeFromTemplate('lpdn2');
    const list = (await P.adapter.getSetup(lp)).choiceLists.find((l) => l.purpose === 'reject_reason')!;
    const kA = await P.adapter.addChoiceItem(list.id, 'Chip >5µm');
    const kB = await P.adapter.addChoiceItem(list.id, 'Chip <5µm');
    console.log('legacy keys', kA, kB); // the old slugKey: chip_5_m and chip_5_m_2
    await P.adapter.checkIn({ chipTypeId: lp, chipCode: 'R-1', result: 'reject', rejectReasonKey: kB, values: [] });
    await migrate002(P.transport, 'phone-device');
    const newList = ids.choiceList(ids.chipType('LPDN2'), 'reject_reasons');
    const resolve = async (key: string) => (await P.transport.query('SELECT i.id, i.label FROM choice_aliases a JOIN choice_items i ON i.id = a.item_id WHERE a.list_id = ? AND a.key = ?', [newList, key]))[0];
    expect((await resolve(kA))!['id']).toBe(ids.choiceItem(newList, 'Chip >5µm'));
    expect((await resolve(kB))!['label']).toBe('Chip <5µm');
    const ev = (await P.transport.query("SELECT reason_key FROM chip_events WHERE type = 'reject'"))[0]!;
    expect(ev['reason_key']).toBe(kB); // the logged value is never rewritten
    expect(await clean(P.transport)).toEqual({ fk: [], integrity: 'ok' });
  });
});
