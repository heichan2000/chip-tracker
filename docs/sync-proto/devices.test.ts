// THROWAWAY PROTOTYPE tests. A1-A3 again, this time through device commands and real files, so the
// base links come from what each device had merged, not from a hand-written test. Plus the rows of the
// design's conflict table that the findings touch.
import { randomUUID } from 'node:crypto';
import { ids } from './ids';
import { Device, exchange, FakeFolder } from './model';

let T = Date.parse('2026-12-01T08:00:00Z');
const now = () => T;
const tick = (min = 1) => {
  T += min * 60_000;
};
function team(n = 2, offsets: number[] = []) {
  const folder = new FakeFolder();
  folder.now = now;
  const ds = Array.from({ length: n }, (_, i) => new Device(folder, randomUUID(), `LAPTOP-${i + 1}`, now, offsets[i] ?? 0));
  const lp = ds[0]!.createChipType('LPDN2');
  const fx1 = ds[0]!.addFixture(lp, 'FX-1', 1);
  const fx2 = ds[0]!.addFixture(lp, 'FX-2', 3);
  exchange(ds);
  return { folder, ds, lp, fx1, fx2 };
}
const chipOf = (d: Device, code: string) => d.view().chips[ids.chip(code)] as { status: string; placement: unknown; rework: number; conflicts: number; verdict: Record<string, string> };
const converged = (ds: Device[]) => {
  for (const d of ds.slice(1)) expect(d.view()).toEqual(ds[0]!.view());
  for (const d of ds.slice(1)) expect(d.factsDump()).toEqual(ds[0]!.factsDump());
};

describe('A1-A3 through devices', () => {
  it('A1 one rework logged on A and late on B is a duplicate; the chip stays on its new fixture', () => {
    const { ds: [A, B], lp, fx1, fx2 } = team();
    A!.checkIn('C-1', lp, 'accept');
    const r1 = A!.startRun(fx1, ['C-1']);
    exchange([A!, B!]); // B sees the chip on R1 slot 1
    tick();
    A!.leave('C-1', 'remove_rework', 'edge');
    const r2 = A!.startRun(fx2, [null, null, 'C-1']);
    tick();
    const bRework = B!.leave('C-1', 'remove_rework', 'edge'); // B has not merged A's rework
    exchange([A!, B!]);
    const c = chipOf(A!, 'C-1');
    expect({ state: c.status, rework: c.rework, bVerdict: c.verdict[bRework] }).toEqual({ state: 'on_fixture', rework: 1, bVerdict: 'duplicate' });
    expect(c.placement).toEqual({ run: r2, slot: 3 });
    expect(r1).not.toBe(r2);
    converged([A!, B!]);
  });

  it('A2 a cycle-1 Pass on B forks with the cycle-1 Rework on A; cycle 2 stays at Final', () => {
    const { ds: [A, B], lp, fx1, fx2 } = team();
    A!.checkIn('C-2', lp, 'accept');
    const r1 = A!.startRun(fx1, ['C-2']);
    A!.unmount(r1);
    exchange([A!, B!]); // both see the chip at Final
    tick();
    A!.final('C-2', 'final_rework', 'skew');
    const r2 = A!.startRun(fx2, ['C-2']);
    A!.unmount(r2);
    tick();
    const bPass = B!.final('C-2', 'final_pass');
    exchange([A!, B!]);
    const c = chipOf(A!, 'C-2');
    expect({ state: c.status, conflicts: c.conflicts, bVerdict: c.verdict[bPass] }).toEqual({ state: 'final', conflicts: 1, bVerdict: 'conflict' });
    converged([A!, B!]);
  });

  it('A3 two opposite resolutions: the card stays on every device; a pick that saw both closes it', () => {
    const { ds, lp, fx1 } = team(4);
    const [A, B, C, D] = ds as [Device, Device, Device, Device];
    A.checkIn('C-3', lp, 'accept');
    const r1 = A.startRun(fx1, ['C-3']);
    exchange(ds);
    tick();
    const rework = A.leave('C-3', 'remove_rework', 'edge');
    const [unmount] = B.unmount(r1);
    B.final('C-3', 'final_pass');
    exchange(ds);
    C.resolveFork('C-3', unmount!); // Jin keeps B's side on C
    D.resolveFork('C-3', rework); // Mei keeps A's side on D, before C's pick arrives
    exchange(ds);
    const forks = () => A.view().cards.filter((x) => x.startsWith('fork'));
    expect(forks()).toHaveLength(1);
    expect(forks()[0]).toContain('picks disagree');
    expect(['waiting_mount', 'check_out']).toContain(chipOf(A, 'C-3').status);
    converged(ds);
    A.resolveFork('C-3', unmount!);
    exchange(ds);
    expect(forks()[0]).toContain('(picked)');
    expect(chipOf(D, 'C-3').status).toBe('check_out');
    converged(ds);
  });
});

describe('conflict table rows', () => {
  it('accepted on A, rejected on B: one card, earliest stands', () => {
    const { ds: [A, B], lp } = team();
    A!.checkIn('K-1', lp, 'accept');
    tick();
    B!.checkIn('K-1', lp, 'reject', { reason: 'crack' });
    exchange([A!, B!]);
    expect(chipOf(A!, 'K-1').status).toBe('waiting_mount');
    expect(A!.view().cards.filter((c) => c.startsWith('fork'))).toHaveLength(1);
    converged([A!, B!]);
  });

  it('a reading corrected on two laptops from the same base is a card; one on top closes it; a later one is not', () => {
    const { ds: [A, B], lp } = team();
    const { visit } = A!.checkIn('K-2', lp, 'accept', { values: { above_square: 41 } });
    exchange([A!, B!]);
    A!.correct(visit, 'above_square', 41.2);
    B!.correct(visit, 'above_square', 41.5);
    exchange([A!, B!]);
    expect(A!.view().cards).toEqual([`value ${visit.slice(0, 8)}.above_square`]);
    A!.correct(visit, 'above_square', 41.3);
    exchange([A!, B!]);
    expect(A!.view().cards).toEqual([]);
    B!.correct(visit, 'above_square', 41.4); // B corrects after reading A's: no card
    exchange([A!, B!]);
    expect(A!.view().cards).toEqual([]);
    expect(A!.currentValue(visit, 'above_square').value).toBe(41.4);
    converged([A!, B!]);
  });

  it('chip deleted on A while B logs on it: deleted stands, every fact kept, a card', () => {
    const { ds: [A, B], lp, fx1 } = team();
    A!.checkIn('K-3', lp, 'accept');
    exchange([A!, B!]);
    A!.deleteChip('K-3');
    B!.startRun(fx1, ['K-3']);
    exchange([A!, B!]);
    const v = A!.view();
    expect((v.chips[ids.chip('K-3')] as { deleted: number }).deleted).toBe(1);
    expect(v.cards.filter((c) => c.startsWith('deleted while logged'))).toHaveLength(1);
    converged([A!, B!]);
  });

  it('B runs 2 h slow: it mounts the chip it read from A, and nothing conflicts', () => {
    const { ds: [A, B], lp, fx1 } = team(2, [0, -2 * 3600_000]);
    A!.checkIn('K-4', lp, 'accept');
    exchange([A!, B!]);
    B!.startRun(fx1, ['K-4']);
    exchange([A!, B!]);
    expect(chipOf(A!, 'K-4').status).toBe('on_fixture');
    expect(A!.view().cards).toEqual([]);
    converged([A!, B!]);
  });

  it('setup saved on two laptops from the same version: both kept with their numbers, a card, chips keep theirs', () => {
    const { ds: [A, B], lp } = team();
    A!.saveSetup(lp, ['above_square', 'bow']);
    B!.saveSetup(lp, ['above_square', 'warp']);
    A!.checkIn('K-5', lp, 'accept');
    B!.checkIn('K-6', lp, 'accept');
    exchange([A!, B!]);
    const v = A!.view();
    expect(v.cards.filter((c) => c.startsWith('chip_types.current_setup'))).toHaveLength(1);
    expect([(v.chips[ids.chip('K-5')] as { setupVersion: string }).setupVersion, (v.chips[ids.chip('K-6')] as { setupVersion: string }).setupVersion]).toEqual(['v2', 'v2']);
    A!.saveSetup(lp, ['above_square', 'bow', 'warp']); // Make v3 with both
    exchange([A!, B!]);
    expect(A!.view().cards).toEqual([]);
    expect((A!.view().chipTypes[lp] as { current: string }).current).toBe('v3');
    converged([A!, B!]);
  });
});
