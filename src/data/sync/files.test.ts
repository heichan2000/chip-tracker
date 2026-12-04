// The phone file layer: the phone exports, the laptop imports. Adversary C's repros that still apply without a
// shared folder, and the author's convergence tests: any order, duplicates, a failure at every statement of a
// merge. A fact with a parent on another device is a real chain: the phone checks a chip in, the laptop mounts it.
import { describe, expect, it } from 'vitest';
import { adapterInternals, createDataAdapter } from '../adapter';
import { createSqlJsTransport } from '../sqljs-transport';
import { testNative } from '../test-helpers';
import type { Statement } from '../transport';
import type { RunId } from '../types';
import { Crash } from './engine';
import { decodeFile, encodeFile, type SyncFile } from './format';
import { checkIn, chip, dump, exchange, exportChanges, lp, mount, world, type Dev } from './world';

let n = 0;
/** A laptop and a phone, both set up from the LPDN2 template. */
async function pair() {
  const w = world('2026-11-24T08:00:00Z');
  const L = await w.device('LAPTOP-1');
  const P = await w.device('Phone', { kind: 'phone' });
  await L.a.createChipTypeFromTemplate('lpdn2');
  await P.a.createChipTypeFromTemplate('lpdn2');
  return { ...w, L, P };
}
/** A fact with no parent elsewhere: a chip checked in. */
async function write(d: Dev): Promise<string> {
  const code = `W-${++n}`;
  await checkIn(d, code);
  return chip(code);
}
/** A run on a free template fixture with the chip: its parent is the chip, wherever it was logged. */
async function mountChip(d: Dev, chipId: string): Promise<string> {
  const code = String((await d.t.query('SELECT chip_code FROM chips WHERE record_id = ?', [chipId]))[0]!['chip_code']);
  const busy = new Set((await d.t.query('SELECT fixture_id FROM runs WHERE ended_at IS NULL')).map((r) => String(r['fixture_id'])));
  const label = (await d.a.getSetup(lp)).fixtures.find((f) => !busy.has(f.id))?.label ?? (await d.a.addFixture(lp, `FX-${++n}`, 1), `FX-${n}`);
  return mount(d, label, [code]);
}
/** A pass on a run: its parent is the run record, wherever it was logged. */
async function pass(d: Dev, runId: string): Promise<string> {
  const phase = (await d.a.getSetup(lp)).steps.find((s) => s.role === 'run')!.phases[0]!.key;
  return (await d.a.logPass({ runId: runId as RunId, phaseKey: phase, batch: [], readings: [] })).passId;
}
const has = async (d: Dev, ids: string[]) => (await d.t.query(`SELECT COUNT(*) AS n FROM records WHERE id IN (${ids.map(() => '?').join(', ')})`, ids))[0]!['n'] === ids.length;
const recordIds = async (d: Dev) => (await d.t.query('SELECT id FROM records ORDER BY id')).map((r) => String(r['id']));

describe('phone files', () => {
  it('round trip; the same file again is a no-op that changes nothing', async () => {
    const { L, P } = await pair();
    const rows = [await write(P), await write(P)];
    const file = await exportChanges(P);
    expect((await L.i.engine.importFile(file)).result).toBe('applied');
    expect(await has(L, rows)).toBe(true);
    const before = await dump(L);
    expect((await L.i.engine.importFile(file)).result).toBe('already imported');
    expect(await dump(L)).toEqual(before);
  });

  it('a cut-short file is refused and changes nothing; the whole file then applies', async () => {
    const { L, P } = await pair();
    const rows = [await write(P), await write(P), await write(P)];
    const full = await exportChanges(P);
    const before = await dump(L);
    for (const bad of [new Uint8Array(0), full.slice(0, full.length - 20)]) await expect(L.i.engine.importFile(bad)).rejects.toThrow();
    expect(await dump(L)).toEqual(before);
    await L.i.engine.importFile(full);
    expect(await has(L, rows)).toBe(true);
  });

  for (const crash of ['beforeMerge', 'afterCommit'] as const) {
    it(`a crash during import (${crash}): importing again is safe and the rows arrive once`, async () => {
      const { L, P } = await pair();
      const c = await write(P);
      const file = await exportChanges(P);
      await expect(L.i.engine.importFile(file, { crash })).rejects.toThrow(Crash);
      const again = await L.i.engine.importFile(file);
      expect(again.result).toBe(crash === 'beforeMerge' ? 'applied' : 'already imported');
      expect(await has(L, [c])).toBe(true);
    });
  }

  it('a phone restored from a snapshot: its next Export changes still imports, and nothing is lost on the laptop', async () => {
    const { L, P, clock } = await pair();
    await write(P);
    await L.i.engine.importFile(await exportChanges(P));
    const snap = P.t.db.export(); // the database as the snapshot kept it
    const lost = await write(P);
    await L.i.engine.importFile(await exportChanges(P)); // exported, then the phone goes back to the snapshot
    const restored = await createSqlJsTransport({ data: snap });
    const a = await createDataAdapter({ transport: restored, native: testNative({ device: 'phone' }), deviceId: P.id, now: () => new Date(clock.now()) });
    const R: Dev = { ...P, a, t: restored, i: adapterInternals(a) };
    const after = await write(R);
    expect((await L.i.engine.importFile(await exportChanges(R))).result).toBe('applied');
    expect(await has(L, [lost, after])).toBe(true);
  });

  it('a lost phone file shows as a gap; Export everything closes it; nothing else waits on it', async () => {
    const { L, P } = await pair();
    await write(P);
    await write(P);
    await L.i.engine.importFile(await exportChanges(P));
    const lost = await write(P);
    await exportChanges(P); // the USB drive with this file is lost
    const kept = await write(P);
    await L.i.engine.importFile(await exportChanges(P));
    const gaps = (await L.a.syncStatus()).gaps.filter((g) => g.device === P.id);
    expect(gaps).toHaveLength(1);
    expect(await has(L, [lost])).toBe(false);
    expect(await has(L, [kept])).toBe(true); // nothing waited on the lost file
    await L.i.engine.importFile((await P.i.engine.exportFile(true)).bytes);
    expect((await L.a.syncStatus()).gaps.filter((g) => g.device === P.id)).toEqual([]);
    expect(await has(L, [lost])).toBe(true);
  });

  it('a file with a newer schema is held and changes nothing; files that do not need it apply', async () => {
    const { L, P } = await pair();
    const future = encodeFile({ schema: 99, kind: 'changes', device: '99999999-0000-4000-8000-000000000099', epoch: 'e', from: 0, to: 1, hlc_max: 0 }, ['{"t":"materials","r":{"id":"x"},"s":{}}']);
    const before = await dump(L);
    expect((await L.i.engine.importFile(future)).result).toBe('held');
    expect(await dump(L)).toEqual(before);
    const ok = await write(P);
    await L.i.engine.importFile(await exportChanges(P));
    expect(await has(L, [ok])).toBe(true);
  });

  it('found by the property test: earlier stamps that name an operator not here yet wait for it, then apply', async () => {
    const w = world('2026-12-01T10:00:00Z');
    const A = await w.device('LAPTOP-1');
    const B = await w.device('Phone', { kind: 'phone', offsetMin: -120 }); // B's clock is 2 h slow, so its stamps are earlier
    const C = await w.device('LAPTOP-2');
    const bOperator = await exportChanges(B); // B's first file: only its operator
    await A.a.createChipTypeFromTemplate('lpdn2');
    await B.a.createChipTypeFromTemplate('lpdn2'); // the same chip type and fixtures, made on both
    await C.i.engine.importFile(await exportChanges(A));
    const fx = (await C.a.getSetup(lp)).fixtures[0]!.id;
    const stamps = async (d: Dev) => (await d.t.query('SELECT device_id, operator_id, hlc FROM fixtures WHERE id = ?', [fx]))[0];
    expect((await stamps(C))!['device_id']).toBe(A.id);
    await C.i.engine.importFile(await exportChanges(B)); // B's operator is not here yet
    expect((await stamps(C))!['device_id']).toBe(A.id);
    expect((await C.a.syncStatus()).parked).toBeGreaterThan(0);
    await C.i.engine.importFile(bOperator);
    expect(await stamps(C)).toEqual(await stamps(B)); // the earliest stamps, once the operator they name is here
    expect((await C.a.syncStatus()).parked).toBe(0);
    await exchange([A, B, C]);
    expect(await dump(C)).toEqual(await dump(A));
  });
});

describe("author's convergence tests on the real file layer", () => {
  /** A phone and a laptop with chains across them, every exported file collected. */
  async function scenario() {
    const w = world('2026-11-24T08:00:00Z');
    const A = await w.device('Phone', { kind: 'phone' });
    const B = await w.device('LAPTOP-1');
    await A.a.createChipTypeFromTemplate('lpdn2');
    const files: SyncFile[] = [];
    const send = async (from: Dev, to: Dev) => {
      const bytes = await exportChanges(from);
      files.push(decodeFile(bytes));
      await to.i.engine.importFile(bytes);
    };
    await send(A, B);
    const run = await write(A);
    await send(A, B);
    const r = await mountChip(B, run);
    await send(B, A);
    await pass(A, r);
    const other = await write(A);
    await send(A, B);
    await pass(B, r);
    await mountChip(B, other);
    await write(B);
    await send(B, A);
    return { w, files, all: [...new Set((await Promise.all([A, B].map(recordIds))).flat())].sort(), reference: await dump(A) };
  }
  function shuffled<T>(xs: T[], seed: number): T[] {
    const a = [...xs];
    let s = seed;
    for (let i = a.length - 1; i > 0; i--) {
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      const j = s % (i + 1);
      [a[i], a[j]] = [a[j]!, a[i]!];
    }
    return a;
  }

  it('files applied in 200 orders, each file twice: the same rows, nothing parked', async () => {
    const { w, files, all } = await scenario();
    const started = performance.now();
    for (let seed = 1; seed <= 200; seed++) {
      const D = await w.device(`D${seed}`);
      for (const f of shuffled([...files, ...files], seed)) await D.i.engine.applyFile(f);
      expect(await recordIds(D)).toEqual(all);
      expect((await D.a.syncStatus()).parked).toBe(0);
    }
    console.log(`200 orders in ${Math.round(performance.now() - started)} ms`);
  }, 300_000);

  it('a file applied twice changes nothing', async () => {
    const { w, files } = await scenario();
    const D = await w.device('D');
    for (const f of files) await D.i.engine.applyFile(f);
    const before = await dump(D);
    for (const f of files) expect((await D.i.engine.applyFile(f)).result).toBe('no-op');
    expect(await dump(D)).toEqual(before);
  });

  it('the merge fails at statement k, for every k: nothing changes, and a retry equals a clean merge', async () => {
    const { w, files, all } = await scenario();
    const big = files.reduce((a, b) => (a.lines.length >= b.lines.length ? a : b));
    const base = await w.device('BASE');
    for (const f of files) if (f !== big) await base.i.engine.applyFile(f);
    const bytes = base.t.db.export();
    let statements = 0;
    for (let k = 0; ; k++) {
      const raw = await createSqlJsTransport({ data: bytes });
      let armed = false;
      const failing = {
        query: raw.query.bind(raw),
        async tx(st: Statement[]) {
          if (!armed) return raw.tx(st);
          statements = st.length;
          return raw.tx([...st.slice(0, k), { sql: 'INSERT INTO no_such_table (x) VALUES (1)' }, ...st.slice(k)]);
        },
      };
      const a = await createDataAdapter({ transport: failing, native: testNative(), deviceId: base.id, now: () => new Date(w.clock.now()) });
      const D: Dev = { ...base, a, t: raw, i: adapterInternals(a) };
      const before = await dump(D);
      armed = true;
      await expect(D.i.engine.applyFile(big)).rejects.toThrow(/no_such_table/);
      armed = false;
      expect(await dump(D)).toEqual(before);
      await D.i.engine.applyFile(big);
      expect(await recordIds(D)).toEqual(all);
      if (k >= statements) break;
    }
    console.log(`merge failed at each of ${statements + 1} points`);
  }, 300_000);
});
