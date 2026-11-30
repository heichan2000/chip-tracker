// THROWAWAY PROTOTYPE tests. Adversary C's file-layer repros (worktree agent-a76e3f52ddacf382c,
// adversary/filelayer.adv.test.ts) ported to the set-based file layer, assertions unchanged. Edits to the
// scenarios: F3/F3b clone with copyDb (a raw copy keeps the same id and epoch, the hardest case; the
// original used restore, which now starts a new epoch); F3b logs gaps() instead of a watermark.
// Then the author's convergence tests: any order, duplicates, a crash at every step.
import { randomUUID } from 'node:crypto';
import { Crash, decodeFile, Device, FakeFolder, encodeFile, type Fact } from './model';

let T = Date.parse('2026-11-24T08:00:00Z');
const now = () => T;
const tick = (ms: number) => {
  T += ms;
};
function world(...labels: string[]) {
  const folder = new FakeFolder();
  folder.now = now;
  const ds = labels.map((l) => new Device(folder, randomUUID(), l, now));
  return { folder, ds };
}
const has = (d: Device, rows: { id: string }[]) => rows.every((r) => d.db.has(r.id));

describe('sanity: the happy paths still hold', () => {
  it('round trip, repeat no-op, junk and Box conflict-copy names ignored', () => {
    const { folder, ds: [A, B] } = world('LAPTOP-1', 'LAPTOP-2');
    const rows = [A!.write(), A!.write()];
    const p = A!.publish()!;
    const bytes = folder.read(p);
    folder.files.set(p.replace('.ctsync', ' (1).ctsync'), { bytes, mtime: T, onlineOnly: false });
    folder.files.set(p.replace('.ctsync', " (Jin's conflicted copy).ctsync"), { bytes, mtime: T, onlineOnly: false });
    folder.files.set(p.replace(/[^/]+$/, '.partial-abc'), { bytes: bytes.slice(0, 10), mtime: T, onlineOnly: false });
    B!.read();
    expect(has(B!, rows)).toBe(true);
    expect(B!.ignored).toBe(3);
    const before = B!.ids();
    B!.tryApply(decodeFile(bytes));
    expect(B!.ids()).toEqual(before);
  });
  it('zero-length then truncated then complete: retried, then applied', () => {
    const { folder, ds: [A, B] } = world('LAPTOP-1', 'LAPTOP-2');
    const rows = [A!.write(), A!.write(), A!.write()];
    const p = A!.publish()!;
    const full = folder.read(p);
    folder.files.set(p, { bytes: new Uint8Array(0), mtime: T, onlineOnly: false });
    B!.read();
    tick(30_000);
    folder.files.set(p, { bytes: full.slice(0, full.length - 20), mtime: T, onlineOnly: false });
    B!.read();
    expect(B!.db.size).toBe(0);
    tick(30_000);
    folder.files.set(p, { bytes: full, mtime: T, onlineOnly: false });
    B!.read();
    expect(has(B!, rows)).toBe(true);
  });
  it('three devices, causal chains, 30 shuffled read orders converge', () => {
    for (let seed = 0; seed < 30; seed++) {
      const { ds } = world('A', 'B', 'C');
      const [A, B, C] = ds as [Device, Device, Device];
      let last = A.write();
      A.publish();
      for (let i = 0; i < 6; i++) {
        const d = ds[(i + seed) % 3]!;
        d.read();
        last = d.write(d.db.has(last.id) ? last.id : null);
        d.publish();
      }
      const D = new Device(A.folder, randomUUID(), 'D', now);
      for (const d of [...ds, D].sort(() => Math.sin(seed++) - 0.5)) d.read();
      for (const d of [A, B, C, D]) d.read();
      expect(D.ids()).toEqual(A.ids());
      expect(B.ids()).toEqual(C.ids());
    }
  });
});

describe('adversary C: every BREAK now holds', () => {
  it('F1 whole sync folder deleted, a laptop joins: every row arrives (no covering file, no deps to deadlock on)', () => {
    const { folder, ds: [A, B] } = world('LAPTOP-1', 'LAPTOP-2');
    const run = A!.write(); A!.publish();
    B!.read(); const pass = B!.write(run.id); B!.publish();
    A!.read(); const fix = A!.write(pass.id); A!.publish();
    folder.removeTree('');
    tick(60_000);
    A!.selfCheck(); B!.selfCheck();
    const D = new Device(folder, randomUUID(), 'LAPTOP-3', now);
    for (let i = 0; i < 5; i++) { D.read(); tick(30_000); }
    console.log('F1 LAPTOP-3 rows:', D.db.size, 'of', A!.db.size, 'parked', D.parked.size);
    expect(has(D, [run, pass, fix])).toBe(true);
  });

  it('F1b own folder deleted: a reader that was behind gets everything', () => {
    const { folder, ds: [A, B, C] } = world('LAPTOP-1', 'LAPTOP-2', 'LAPTOP-3');
    const run = A!.write(); A!.publish();
    B!.read(); const pass = B!.write(run.id); B!.publish();
    A!.read(); const fix = A!.write(pass.id); A!.publish();
    folder.removeTree(`devices/${A!.id}/`);
    A!.selfCheck();
    for (let i = 0; i < 5; i++) { C!.read(); tick(30_000); }
    expect(has(C!, [run, pass, fix])).toBe(true);
  });

  it('F2 a restored snapshot (new epoch, then a new id): readers get the new work', () => {
    const { folder, ds: [A, B] } = world('LAPTOP-1', 'LAPTOP-2');
    A!.write(); A!.write(); A!.write(); A!.publish();
    const snap = A!.snapshot();
    tick(3600_000);
    const lost = [A!.write(), A!.write()]; A!.publish(); // published under the old stream, then the database goes back
    A!.restore(snap);
    const old = A!.newDeviceId();
    A!.read(); // merges its old self, rows 4 and 5 included
    const after = A!.write();
    const p = A!.publish();
    A!.selfCheck();
    for (let i = 0; i < 5; i++) { B!.read(); tick(30_000); }
    console.log('F2 old id', old.slice(0, 4), 'new id', A!.id.slice(0, 4), 'published', p, 'files', folder.files.size);
    expect(B!.db.has(after.id)).toBe(true);
    expect(has(A!, lost)).toBe(true);
  });

  it('F2b phone restored on a reinstall: Export changes under the new id imports', () => {
    const { ds: [L] } = world('LAPTOP-1');
    const P = new Device(null, randomUUID(), 'Phone', now);
    P.write(); P.write(); L!.importFile(P.exportChanges());
    const snap = P.snapshot();
    P.restore(snap); P.newDeviceId();
    const chip = P.write();
    const r = L!.importFile(P.exportChanges());
    console.log('F2b import result:', r);
    expect(L!.db.has(chip.id)).toBe(true);
  });

  it('F3 two installs on one device id and epoch: the shorter overlapping file is read, its rows kept', () => {
    const { folder, ds: [A, C] } = world('LAPTOP-1', 'LAPTOP-3');
    A!.write(); A!.write(); A!.publish();
    const B = new Device(folder, A!.id, 'LAPTOP-1', now);
    B.copyDb(A!.snapshot());
    A!.write(); A!.write(); A!.write(); A!.publish(); // A: (2,5]
    C!.read();
    const bRun = B.write(); const bPass = B.write(bRun.id); B.publish(); // B: (2,4], same seqs, other rows, other name
    C!.read();
    const verdict = B.adoptOrClone(); // B finds A's (2,5] in its stream that it cannot rebuild
    if (verdict === 'clone') B.newDeviceId();
    const republished = B.publish();
    for (let i = 0; i < 3; i++) { C!.read(); tick(30_000); }
    console.log('F3 B verdict:', verdict, 'B republished:', republished, 'C has B rows:', C!.db.has(bRun.id), C!.db.has(bPass.id));
    expect(has(C!, [bRun, bPass])).toBe(true);
  });

  it('F3b same clone publishes once more before it notices: nothing is skipped, nothing fails an FK', () => {
    const { folder, ds: [A, C] } = world('LAPTOP-1', 'LAPTOP-3');
    A!.write(); A!.write(); A!.publish();
    const B = new Device(folder, A!.id, 'LAPTOP-1', now);
    B.copyDb(A!.snapshot());
    A!.write(); A!.write(); A!.write(); A!.publish();
    C!.read();
    const bRun = B.write(); B.write(); B.publish();
    tick(30_000);
    B.write(bRun.id); B.write(bRun.id); B.publish();
    A!.write(); A!.publish();
    for (let i = 0; i < 3; i++) { C!.read(); tick(30_000); }
    console.log('F3b C gaps:', C!.gaps(), 'parked', C!.parked.size);
    expect(C!.db.has(bRun.id)).toBe(true);
    expect(C!.ids()).toEqual([...new Set([...A!.ids(), ...B.ids()])].sort());
  });

  it('F4 crash after rename, before the record: the rebuild gives the same bytes, so it is adopted', () => {
    const { ds: [A] } = world('LAPTOP-1');
    A!.write(); A!.write();
    expect(() => A!.publish({ crash: 'afterRename' })).toThrow(Crash);
    tick(5_000);
    const verdict = A!.adoptOrClone();
    console.log('F4 verdict after restart:', verdict);
    expect(verdict).toBe('adopted');
    expect(A!.publish()).toBeNull(); // nothing left to publish, no second copy
  });

  for (const crash of ['beforeRelay', 'afterRelay', 'afterCommit'] as const) {
    it(`F5 crash during import (${crash}): the phone's rows reach every laptop, re-import is safe`, () => {
      const { ds: [A, B] } = world('LAPTOP-1', 'LAPTOP-2');
      const P = new Device(null, randomUUID(), 'Phone', now);
      const chip = P.write();
      const file = P.exportChanges();
      expect(() => A!.importFile(file, { crash })).toThrow(Crash);
      A!.read(); // the next poll: a relay copy written before the crash is applied and adopted
      if (crash === 'beforeRelay') A!.importFile(file); // nothing happened, so Jin imports again
      const mount = A!.write(chip.id); A!.publish();
      const again = A!.importFile(file);
      A!.selfCheck();
      const later = A!.write(); A!.publish();
      for (let i = 0; i < 5; i++) { B!.read(); tick(30_000); }
      console.log(`F5 (${crash}) re-import:`, again, 'relay files:', [...A!.folder!.files.keys()].filter((k) => k.includes('/relay/')).length);
      expect(has(B!, [chip, mount, later])).toBe(true);
    });
  }

  it('F6 an online-only file unreadable for an hour: other files go on, and it applies once Box is back', () => {
    const { folder, ds: [A, B] } = world('LAPTOP-1', 'LAPTOP-2');
    const r1 = A!.write(); const p = A!.publish()!;
    folder.files.get(p)!.onlineOnly = true;
    folder.offline = true;
    for (let i = 0; i < 125; i++) { B!.read(); tick(30_000); }
    expect(B!.damaged.has(p)).toBe(true); // shown in Sync status
    const r0 = A!.write(); A!.publish(); // a later file is not held behind the unreadable one
    B!.read();
    expect(B!.db.has(r0.id)).toBe(true);
    folder.offline = false;
    A!.selfCheck();
    const r2 = A!.write(); A!.publish();
    for (let i = 0; i < 10; i++) { B!.read(); tick(30_000); }
    expect(has(B!, [r1, r2])).toBe(true);
  });
});

describe("author's convergence tests on the set-based layer", () => {
  /** Three writers with cross-device parents, every file collected. */
  function scenario() {
    const { folder, ds } = world('A', 'B', 'C');
    const [A, B, C] = ds as [Device, Device, Device];
    const run = A.write(); A.publish();
    B.read(); const pass = B.write(run.id); B.publish();
    C.read(); const fix = C.write(pass.id); const other = C.write(); C.publish();
    A.read(); A.write(fix.id); A.publish();
    B.read(); B.write(other.id); B.write(); B.publish();
    const files = [...folder.files.values()].map((f) => decodeFile(f.bytes));
    return { ds, files, all: [...new Set(ds.flatMap((d) => d.ids()))].sort() };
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

  it('files applied in 200 orders, each file twice: same rows, nothing parked', () => {
    const { files, all } = scenario();
    for (let seed = 1; seed <= 200; seed++) {
      const D = new Device(null, randomUUID(), 'D', now);
      for (const f of shuffled([...files, ...files], seed)) D.applyFile(f);
      expect(D.ids()).toEqual(all);
      expect(D.parked.size).toBe(0);
    }
  });

  it('a file applied twice changes nothing', () => {
    const { files } = scenario();
    const D = new Device(null, randomUUID(), 'D', now);
    for (const f of files) D.applyFile(f);
    const before = JSON.stringify([D.factsDump(), [...D.parked.keys()]]);
    for (const f of files) expect(D.applyFile(f)).toBe('no-op');
    expect(JSON.stringify([D.factsDump(), [...D.parked.keys()]])).toBe(before);
  });

  it('the merge crashes at statement k, for every k: nothing changes, and a retry equals a clean merge', () => {
    const { files, all } = scenario();
    const big = files.reduce((a, b) => (a.rows.length >= b.rows.length ? a : b));
    for (let k = 0; k < big.rows.length; k++) {
      const D = new Device(null, randomUUID(), 'D', now);
      for (const f of files) if (f !== big) D.applyFile(f);
      const before = JSON.stringify(D.snapshot());
      expect(() => D.applyFile(big, undefined, { crashAt: k })).toThrow(Crash);
      expect(JSON.stringify(D.snapshot())).toBe(before);
      D.applyFile(big);
      expect(D.ids()).toEqual(all);
    }
  });

  it('publish crashes before and after the rename: the next start recovers, readers see each row once', () => {
    for (const crash of ['beforeRename', 'afterRename'] as const) {
      const { folder, ds: [A, B] } = world('A', 'B');
      const rows = [A!.write(), A!.write()];
      expect(() => A!.publish({ crash })).toThrow(Crash);
      A!.adoptOrClone();
      A!.publish();
      B!.read();
      expect(has(B!, rows)).toBe(true);
      expect([...folder.files.keys()].filter((p) => p.endsWith('.ctsync')).length).toBe(1);
    }
  });

  it('a retired laptop whose folder was deleted: any device that merged it can publish everything it holds', () => {
    const { folder, ds: [A, R] } = world('A', 'RETIRED');
    const old = [R!.write(), R!.write()]; R!.publish();
    A!.read(); A!.write(old[1]!.id); A!.publish();
    folder.removeTree(`devices/${R!.id}/`); // the retired laptop is gone with its folder
    A!.dumpAll();
    const D = new Device(folder, randomUUID(), 'NEW', now);
    D.read();
    expect(D.ids()).toEqual(A.ids());
  });

  it('a lost phone file shows as a gap; Export everything closes it; nothing else waits on it', () => {
    const { ds: [L] } = world('LAPTOP-1');
    const P = new Device(null, randomUUID(), 'Phone', now);
    P.write(); P.write(); L!.importFile(P.exportChanges());
    const lost = P.write(); P.exportChanges(); // the USB drive with this file is lost
    P.write(); L!.importFile(P.exportChanges());
    expect(L!.gaps()).toEqual([`${P.id.slice(0, 8)} rows 3..3`]);
    expect(L!.db.has(lost.id)).toBe(false);
    L!.importFile(P.exportEverything());
    expect(L!.gaps()).toEqual([]);
    expect(L!.db.has(lost.id)).toBe(true);
  });

  it('a file with a newer schema waits; files that do not need it apply', () => {
    const { ds: [A, B] } = world('A', 'B');
    const ok = A!.write(); A!.publish();
    const future = encodeFile({ schema: 3, kind: 'changes', device: randomUUID(), epoch: randomUUID(), from: 0, to: 1, hlc_max: 0 }, [{ t: 'note', id: randomUUID(), ref: null, hlc: 0, device: 'x', at: '' } as Fact]);
    expect(B!.applyFile(decodeFile(future))).toBe('held');
    B!.read();
    expect(B!.db.has(ok.id)).toBe(true);
  });
});
