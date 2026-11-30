// Adversary C's file-layer repros (worktree agent-a76e3f52ddacf382c, adversary/filelayer.adv.test.ts),
// ported from docs/sync-proto/files.test.ts to the real adapter over FakeFolder, assertions kept. A fact
// with a parent on another device is a real chain: A checks a chip in, B mounts it, A logs a pass on B's run.
// Then the author's convergence tests: any order, duplicates, a failure at every statement of a merge.
import { describe, expect, it } from 'vitest';
import { adapterInternals, createDataAdapter } from '../adapter';
import { createSqlJsTransport } from '../sqljs-transport';
import { testNative } from '../test-helpers';
import type { Statement } from '../transport';
import type { RunId } from '../types';
import { Crash } from './folder';
import { decodeFile, encodeFile } from './format';
import { checkIn, chip, dump, exchange, lp, mount, world, type Dev } from './world';

let n = 0;
async function team(names = ['LAPTOP-1', 'LAPTOP-2'], opts: { phone?: boolean } = {}) {
  const w = world('2026-11-24T08:00:00Z');
  const ds: Dev[] = [];
  for (const name of names) ds.push(await w.device(name));
  await ds[0]!.a.createChipTypeFromTemplate('lpdn2');
  await exchange(ds);
  const phone = opts.phone ? await w.device('Phone', { noFolder: true }) : null;
  if (phone) await phone.a.createChipTypeFromTemplate('lpdn2');
  return { ...w, ds, phone };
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
/** A raw copy of a device's database file on another install: same device id, same epoch. */
async function copyOf(d: Dev, w: ReturnType<typeof world>, name: string): Promise<Dev> {
  const t = await createSqlJsTransport({ data: d.t.db.export() });
  const native = testNative();
  const a = await createDataAdapter({ transport: t, native, deviceId: d.id, now: () => new Date(w.clock.now()), syncFolder: w.folder });
  return { name, id: d.id, a, t, i: adapterInternals(a), folder: w.folder, native };
}

describe('sanity: the happy paths still hold', () => {
  it('round trip, repeat no-op, junk and Box conflict-copy names ignored', async () => {
    const { folder, ds: [A, B] } = await team();
    const rows = [await write(A!), await write(A!)];
    const p = (await A!.i.engine.publish())!;
    const bytes = folder.files.get(p)!.bytes;
    folder.files.set(p.replace('.ctsync', ' (1).ctsync'), { bytes, mtime: 0, onlineOnly: false });
    folder.files.set(p.replace('.ctsync', " (Jin's conflicted copy).ctsync"), { bytes, mtime: 0, onlineOnly: false });
    folder.files.set(p.replace(/[^/]+$/, '.partial-abc'), { bytes: bytes.slice(0, 10), mtime: 0, onlineOnly: false });
    await B!.i.engine.read();
    expect(await has(B!, rows)).toBe(true);
    expect((await B!.a.syncStatus()).ignored).toBe(3);
    const before = await dump(B!);
    expect(await B!.i.engine.applyFile(decodeFile(bytes), null, null)).toBe('no-op');
    expect(await dump(B!)).toEqual(before);
  });

  it('zero-length then truncated then complete: retried, then applied', async () => {
    const { folder, clock, ds: [A, B] } = await team();
    const rows = [await write(A!), await write(A!), await write(A!)];
    const p = (await A!.i.engine.publish())!;
    const full = folder.files.get(p)!.bytes;
    folder.files.set(p, { bytes: new Uint8Array(0), mtime: 1, onlineOnly: false });
    await B!.i.engine.read();
    clock.tick(0.5);
    folder.files.set(p, { bytes: full.slice(0, full.length - 20), mtime: 2, onlineOnly: false });
    await B!.i.engine.read();
    expect(await has(B!, [rows[0]!])).toBe(false);
    clock.tick(0.5);
    folder.files.set(p, { bytes: full, mtime: 3, onlineOnly: false });
    await B!.i.engine.read();
    expect(await has(B!, rows)).toBe(true);
  });

  it('three devices, cross-device chains, 30 read orders converge', async () => {
    for (let seed = 0; seed < 30; seed++) {
      const w = await team(['A', 'B', 'C']);
      const ds = w.ds;
      let last = await write(ds[0]!);
      await ds[0]!.i.engine.publish();
      for (let i = 0; i < 6; i++) {
        const d = ds[(i + seed) % 3]!;
        await d.i.engine.read();
        last = (await has(d, [last])) && i % 2 === 0 ? await mountChip(d, last) : await write(d);
        await d.i.engine.publish();
      }
      const D = await w.device('D');
      for (const d of [...ds, D].sort(() => Math.sin(seed++) - 0.5)) await d.i.engine.read();
      for (const d of [...ds, D]) await d.i.engine.read();
      expect(await recordIds(D)).toEqual(await recordIds(ds[0]!));
      expect(await recordIds(ds[1]!)).toEqual(await recordIds(ds[2]!));
    }
  }, 120_000);
});

describe('adversary C: every BREAK now holds', () => {
  async function chain(A: Dev, B: Dev) {
    const run = await write(A);
    await A.i.engine.publish();
    await B.i.engine.read();
    const p = await mountChip(B, run);
    await B.i.engine.publish();
    await A.i.engine.read();
    const fix = await pass(A, p);
    await A.i.engine.publish();
    return [run, p, fix];
  }

  it('F1 whole sync folder deleted, a laptop joins: every row arrives (no covering file, no deps to deadlock on)', async () => {
    const w = await team();
    const [A, B] = w.ds as [Dev, Dev];
    const rows = await chain(A, B);
    w.folder.removeTree('');
    w.clock.tick(1);
    await A.i.engine.selfCheck();
    await B.i.engine.selfCheck();
    const D = await w.device('LAPTOP-3');
    for (let i = 0; i < 5; i++) {
      await D.i.engine.read();
      w.clock.tick(0.5);
    }
    console.log('F1 LAPTOP-3 records:', (await recordIds(D)).length, 'of', (await recordIds(A)).length, 'parked', (await D.a.syncStatus()).parked);
    expect(await has(D, rows)).toBe(true);
  });

  it('F1b own folder deleted: a reader that was behind gets everything', async () => {
    const w = await team(['LAPTOP-1', 'LAPTOP-2', 'LAPTOP-3']);
    const [A, B, C] = w.ds as [Dev, Dev, Dev];
    const rows = await chain(A, B);
    w.folder.removeTree(`devices/${A.id}/`);
    await A.i.engine.selfCheck();
    for (let i = 0; i < 5; i++) await C.i.engine.read();
    expect(await has(C, rows)).toBe(true);
  });

  it('F2 a restored snapshot: the restored device notices its lost stream, takes a new id, and readers get the new work', async () => {
    const w = await team();
    const [A, B] = w.ds as [Dev, Dev];
    await write(A);
    await write(A);
    await A.i.engine.publish();
    const snap = await copyOf(A, w, 'snapshot'); // the database file as the snapshot kept it
    w.clock.tick(60);
    const lost = [await write(A), await write(A)];
    await A.i.engine.publish(); // published under the old stream, then the database goes back
    const R = await copyOf(snap, w, 'LAPTOP-1 restored');
    const verdict = await R.i.engine.adoptOrClone(); // on start: a file of its stream it can't rebuild
    await R.i.engine.read(); // merges its old self, the lost rows included
    const after = await write(R);
    const p = await R.i.engine.publish();
    await R.i.engine.selfCheck();
    for (let i = 0; i < 5; i++) await B.i.engine.read();
    console.log('F2 verdict', verdict, 'new id', R.i.deviceId.slice(0, 8), 'published', p);
    expect(verdict).toBe('clone');
    expect(await has(B, [after])).toBe(true);
    expect(await has(R, lost)).toBe(true);
  });

  it('F2b phone restored on a reinstall: Export changes under the new id imports', async () => {
    const { ds: [L], phone, ...w } = await team(['LAPTOP-1'], { phone: true });
    const P = phone!;
    await write(P);
    await write(P);
    await L!.i.engine.importFile((await P.i.engine.exportFile()).bytes);
    const restored = await createSqlJsTransport({ data: P.t.db.export() });
    const a = await createDataAdapter({ transport: restored, native: testNative(), deviceId: P.id, now: () => new Date(w.clock.now()) });
    const R: Dev = { ...P, a, t: restored, i: adapterInternals(a) };
    await R.i.engine.newDeviceId();
    const c = await write(R);
    const r = await L!.i.engine.importFile((await R.i.engine.exportFile()).bytes);
    console.log('F2b import result:', r);
    expect(await has(L!, [c])).toBe(true);
  });

  it('F3 two installs on one device id and epoch: the shorter overlapping file is read, its rows kept', async () => {
    const w = await team(['LAPTOP-1', 'LAPTOP-3']);
    const [A, C] = w.ds as [Dev, Dev];
    await write(A);
    await write(A);
    await A.i.engine.publish();
    const B = await copyOf(A, w, 'LAPTOP-1 copy');
    for (let i = 0; i < 3; i++) await write(A);
    await A.i.engine.publish();
    await C.i.engine.read();
    const bRun = await write(B);
    const bPass = await mountChip(B, bRun);
    await B.i.engine.publish(); // same seqs as A's, other rows, other name
    await C.i.engine.read();
    const verdict = await B.i.engine.adoptOrClone(); // B finds A's file in its stream that it cannot rebuild
    const republished = await B.i.engine.publish();
    for (let i = 0; i < 3; i++) await C.i.engine.read();
    console.log('F3 B verdict:', verdict, 'B republished:', republished);
    expect(verdict).toBe('clone');
    expect(await has(C, [bRun, bPass])).toBe(true);
  });

  it('F3b the same clone publishes once more before it notices: nothing is skipped, nothing fails a foreign key', async () => {
    const w = await team(['LAPTOP-1', 'LAPTOP-3']);
    const [A, C] = w.ds as [Dev, Dev];
    await write(A);
    await write(A);
    await A.i.engine.publish();
    const B = await copyOf(A, w, 'LAPTOP-1 copy');
    for (let i = 0; i < 3; i++) await write(A);
    await A.i.engine.publish();
    await C.i.engine.read();
    const bRun = await write(B);
    await write(B);
    await B.i.engine.publish();
    w.clock.tick(0.5);
    await mountChip(B, bRun);
    await B.i.engine.publish();
    await write(A);
    await A.i.engine.publish();
    for (let i = 0; i < 3; i++) await C.i.engine.read();
    const s = await C.a.syncStatus();
    console.log('F3b C gaps:', JSON.stringify(s.gaps), 'parked', s.parked, 'errors', s.errors.length);
    expect(await has(C, [bRun])).toBe(true);
    expect(await recordIds(C)).toEqual([...new Set([...(await recordIds(A)), ...(await recordIds(B))])].sort());
  });

  it('F4 crash after rename, before the record: the rebuild gives the same bytes, so it is adopted', async () => {
    const { ds: [A], clock } = await team(['LAPTOP-1']);
    await write(A!);
    await write(A!);
    await expect(A!.i.engine.publish({ crash: 'afterRename' })).rejects.toThrow(Crash);
    clock.tick(0.1);
    const verdict = await A!.i.engine.adoptOrClone();
    console.log('F4 verdict after restart:', verdict);
    expect(verdict).toBe('adopted');
    expect(await A!.i.engine.publish()).toBeNull(); // nothing left to publish, no second copy
  });

  for (const crash of ['beforeRelay', 'afterRelay', 'afterCommit'] as const) {
    it(`F5 crash during import (${crash}): the phone's rows reach every laptop, re-import is safe`, async () => {
      const { ds: [A, B], phone, folder } = await team(['LAPTOP-1', 'LAPTOP-2'], { phone: true });
      const c = await write(phone!);
      const file = (await phone!.i.engine.exportFile()).bytes;
      await expect(A!.i.engine.importFile(file, { crash })).rejects.toThrow(Crash);
      await A!.i.engine.read(); // the next poll: a relay copy written before the crash is applied and adopted
      if (crash === 'beforeRelay') await A!.i.engine.importFile(file); // nothing happened, so Jin imports again
      const m = await mountChip(A!, c);
      await A!.i.engine.publish();
      const again = await A!.i.engine.importFile(file);
      await A!.i.engine.selfCheck();
      const later = await write(A!);
      await A!.i.engine.publish();
      for (let i = 0; i < 5; i++) await B!.i.engine.read();
      console.log(`F5 (${crash}) re-import:`, again, 'relay files:', [...folder.files.keys()].filter((k) => k.includes('/relay/')).length);
      expect(again).toBe('already imported');
      expect(await has(B!, [c, m, later])).toBe(true);
    });
  }

  it('F6 an online-only file unreadable for an hour: other files go on, and it applies once Box is back', async () => {
    const { ds: [A, B], folder, clock } = await team();
    const r1 = await write(A!);
    const p = (await A!.i.engine.publish())!;
    folder.files.get(p)!.onlineOnly = true;
    folder.offline = true;
    for (let i = 0; i < 125; i++) {
      await B!.i.engine.read();
      clock.tick(0.5);
    }
    expect((await B!.a.syncStatus()).damaged.map((f) => f.path)).toContain(p); // shown in Sync status
    const r0 = await write(A!);
    await A!.i.engine.publish(); // a later file is not held behind the unreadable one
    await B!.i.engine.read();
    expect(await has(B!, [r0])).toBe(true);
    folder.offline = false;
    await A!.i.engine.selfCheck();
    const r2 = await write(A!);
    await A!.i.engine.publish();
    for (let i = 0; i < 10; i++) await B!.i.engine.read();
    expect(await has(B!, [r1, r2])).toBe(true);
  });
});

describe("author's convergence tests on the real file layer", () => {
  /** Three writers with cross-device parents, every file collected. */
  async function scenario() {
    const w = await team(['A', 'B', 'C']);
    const [A, B, C] = w.ds as [Dev, Dev, Dev];
    const run = await write(A);
    await A.i.engine.publish();
    await B.i.engine.read();
    const r = await mountChip(B, run);
    await B.i.engine.publish();
    await C.i.engine.read();
    await pass(C, r);
    const other = await write(C);
    await C.i.engine.publish();
    await A.i.engine.read();
    await pass(A, r);
    await A.i.engine.publish();
    await B.i.engine.read();
    await mountChip(B, other);
    await write(B);
    await B.i.engine.publish();
    for (const d of w.ds) await d.i.engine.read();
    const files = [...w.folder.files.values()].map((f) => decodeFile(f.bytes));
    return { w, files, all: [...new Set((await Promise.all(w.ds.map(recordIds))).flat())].sort(), reference: await dump(A) };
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
      const D = await w.device(`D${seed}`, { noFolder: true });
      for (const f of shuffled([...files, ...files], seed)) await D.i.engine.applyFile(f, null, null);
      expect(await recordIds(D)).toEqual(all);
      expect((await D.a.syncStatus()).parked).toBe(0);
    }
    console.log(`200 orders in ${Math.round(performance.now() - started)} ms`);
  }, 300_000);

  it('a file applied twice changes nothing', async () => {
    const { w, files } = await scenario();
    const D = await w.device('D', { noFolder: true });
    for (const f of files) await D.i.engine.applyFile(f, null, null);
    const before = await dump(D);
    for (const f of files) expect(await D.i.engine.applyFile(f, null, null)).toBe('no-op');
    expect(await dump(D)).toEqual(before);
  });

  it('the merge fails at statement k, for every k: nothing changes, and a retry equals a clean merge', async () => {
    const { w, files, all } = await scenario();
    const big = files.reduce((a, b) => (a.lines.length >= b.lines.length ? a : b));
    const base = await w.device('BASE', { noFolder: true });
    for (const f of files) if (f !== big) await base.i.engine.applyFile(f, null, null);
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
      await expect(D.i.engine.applyFile(big, null, null)).rejects.toThrow(/no_such_table/);
      armed = false;
      expect(await dump(D)).toEqual(before);
      await D.i.engine.applyFile(big, null, null);
      expect(await recordIds(D)).toEqual(all);
      if (k >= statements) break;
    }
    console.log(`merge failed at each of ${statements + 1} points`);
  }, 300_000);

  it('publish crashes before and after the rename: the next start recovers, readers see each row once', async () => {
    for (const crash of ['beforeRename', 'afterRename'] as const) {
      const { folder, ds: [A, B] } = await team();
      const rows = [await write(A!), await write(A!)];
      const files = () => [...folder.files.keys()].filter((p) => p.endsWith('.ctsync') && p.startsWith(`devices/${A!.id}/`)).length;
      const before = files();
      if (crash === 'beforeRename') folder.crashBeforeRename = true;
      await expect(A!.i.engine.publish(crash === 'afterRename' ? { crash } : {})).rejects.toThrow(Crash);
      await A!.i.engine.adoptOrClone();
      await A!.i.engine.publish();
      await B!.i.engine.read();
      expect(await has(B!, rows)).toBe(true);
      expect(files()).toBe(before + 1);
    }
  });

  it('a retired laptop whose folder was deleted: any device that merged it can publish everything it holds', async () => {
    const w = await team(['A', 'RETIRED']);
    const [A, R] = w.ds as [Dev, Dev];
    const old = [await write(R), await write(R)];
    await R.i.engine.publish();
    await A.i.engine.read();
    await mountChip(A, old[1]!);
    await A.i.engine.publish();
    w.folder.removeTree(`devices/${R.id}/`); // the retired laptop is gone with its folder
    await A.i.engine.dumpAll();
    const D = await w.device('NEW');
    await D.i.engine.read();
    const dRecords = await recordIds(D);
    expect((await recordIds(A)).every((id) => dRecords.includes(id))).toBe(true);
  });

  it('a lost phone file shows as a gap; Export everything closes it; nothing else waits on it', async () => {
    const { ds: [L], phone } = await team(['LAPTOP-1'], { phone: true });
    const P = phone!;
    const exportChanges = async () => {
      const f = await P.i.engine.exportFile();
      await P.i.engine.exported(f.to, f.epoch);
      return f.bytes;
    };
    await write(P);
    await write(P);
    await L!.i.engine.importFile(await exportChanges());
    const lost = await write(P);
    await exportChanges(); // the USB drive with this file is lost
    const kept = await write(P);
    await L!.i.engine.importFile(await exportChanges());
    const gaps = (await L!.a.syncStatus()).gaps.filter((g) => g.device === P.id);
    expect(gaps).toHaveLength(1);
    expect(await has(L!, [lost])).toBe(false);
    expect(await has(L!, [kept])).toBe(true); // nothing waited on the lost file
    await L!.i.engine.importFile((await P.i.engine.exportFile(true)).bytes);
    expect((await L!.a.syncStatus()).gaps.filter((g) => g.device === P.id)).toEqual([]);
    expect(await has(L!, [lost])).toBe(true);
  });

  it('found by the property test: earlier stamps that name an operator not here yet wait for it, then apply', async () => {
    const w = world('2026-12-01T10:00:00Z');
    const A = await w.device('LAPTOP-1');
    const B = await w.device('LAPTOP-2', { offsetMin: -120 }); // B's clock is 2 h slow, so its stamps are earlier
    const C = await w.device('LAPTOP-3');
    const bOperator = (await B.i.engine.publish())!; // B's first file: only its operator
    await A.a.createChipTypeFromTemplate('lpdn2');
    await B.a.createChipTypeFromTemplate('lpdn2'); // the same chip type and fixtures, made on both
    await A.i.engine.publish();
    const bLater = (await B.i.engine.publish())!;
    for (const p of [...w.folder.files.keys()].filter((x) => x.includes(A.id))) await C.i.engine.applyFile(decodeFile(w.folder.files.get(p)!.bytes), p, null);
    const fx = (await C.a.getSetup(lp)).fixtures[0]!.id;
    const stamps = async (d: Dev) => (await d.t.query('SELECT device_id, operator_id, hlc FROM fixtures WHERE id = ?', [fx]))[0];
    expect((await stamps(C))!['device_id']).toBe(A.id);
    await C.i.engine.applyFile(decodeFile(w.folder.files.get(bLater)!.bytes), bLater, null); // B's operator is not here yet
    expect((await stamps(C))!['device_id']).toBe(A.id);
    expect((await C.a.syncStatus()).parked).toBeGreaterThan(0);
    await C.i.engine.applyFile(decodeFile(w.folder.files.get(bOperator)!.bytes), bOperator, null);
    expect(await stamps(C)).toEqual(await stamps(B)); // the earliest stamps, once the operator they name is here
    expect((await C.a.syncStatus()).parked).toBe(0);
    await exchange([A, B, C]);
    expect(await dump(C)).toEqual(await dump(A));
  });

  it('a file with a newer schema waits; files that do not need it apply', async () => {
    const { ds: [A, B] } = await team();
    const ok = await write(A!);
    await A!.i.engine.publish();
    const future = encodeFile({ schema: 99, kind: 'changes', device: '99999999-0000-4000-8000-000000000099', epoch: 'e', from: 0, to: 1, hlc_max: 0 }, ['{"t":"materials","r":{"id":"x"},"s":{}}']);
    expect(await B!.i.engine.applyFile(decodeFile(future), 'devices/99999999-0000-4000-8000-000000000099/2026-11/x.ctsync', null)).toBe('held');
    await B!.i.engine.read();
    expect(await has(B!, [ok])).toBe(true);
  });
});
