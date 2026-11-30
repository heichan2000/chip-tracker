// The author's fold scenarios S1-S9 and adversary A's fold attacks A1-A3 (worktree agent-a08f35d2fa90ee0b0,
// adversary/fold.attack.test.ts), ported from docs/sync-proto/fold.test.ts to the data layer's fold.
// Each event names its base: the head the writing device had for that chip when it logged it.
import { describe, expect, it } from 'vitest';
import type { TransitionName } from '../lifecycle';
import { foldChip, type Ev, type Write } from './fold';

let n = 0;
const T = (hhmm: string) => Date.parse(`2026-11-24T${hhmm}:00Z`) * 1000;
const ev = (device: string, hhmm: string, type: TransitionName, base: Ev | null, extra: Partial<Ev> = {}): Ev => ({
  id: `${device}${++n}`,
  type,
  reason: null,
  run: null,
  slot: null,
  hlc: T(hhmm),
  device,
  base: base?.id ?? null,
  chipType: 'LPDN2',
  version: 'v1',
  ...extra,
});
const mount = (d: string, hhmm: string, base: Ev, run: string, slot: number) => ev(d, hhmm, 'mount', base, { run, slot });
const pick = (device: string, hhmm: string, value: string, base: string[] = []): Write => ({ id: `pick-${device}-${++n}`, hlc: T(hhmm), device, value, base });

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
/** The fold of every shuffled order (events and picks) is identical. */
function orderFree(events: Ev[], picks: Write[] = []) {
  const first = JSON.stringify(foldChip(events, picks));
  for (let seed = 1; seed <= 200; seed++) expect(JSON.stringify(foldChip(shuffled(events, seed), shuffled(picks, seed + 7)))).toBe(first);
  return foldChip(events, picks);
}

describe("author's scenarios S1-S9", () => {
  it('S1 same chip checked in on two laptops (one from a list, one not): duplicate, no conflict', () => {
    const x = ev('A', '08:00', 'expect', null);
    const r = orderFree([x, ev('A', '08:01', 'accept', x), ev('B', '08:03', 'accept', null)]);
    expect([r.state, r.conflicts, r.forks.length]).toEqual(['waiting_mount', 0, 0]);
  });
  it('S2 accepted on A, rejected on B: a fork, earliest stands', () => {
    const r = orderFree([ev('A', '08:01', 'accept', null), ev('B', '08:03', 'reject', null, { reason: 'chipped' })]);
    expect([r.state, r.conflicts, r.forks.length]).toEqual(['waiting_mount', 1, 1]);
  });
  it('S3 rework on A vs unmount + final pass on B: a fork; picking either side flips the outcome', () => {
    const a = ev('A', '08:00', 'accept', null);
    const m = mount('A', '08:10', a, 'R1', 2);
    const rework = ev('A', '09:00', 'remove_rework', m, { run: 'R1', slot: 2, reason: 'edge' });
    const unmount = ev('B', '09:02', 'unmount', m, { run: 'R1', slot: 2 });
    const pass = ev('B', '09:20', 'final_pass', unmount);
    const all = [a, m, rework, unmount, pass];
    const r = orderFree(all);
    expect([r.state, r.rework, r.conflicts]).toEqual(['waiting_mount', 1, 2]);
    const keepB = orderFree(all, [pick('C', '10:00', unmount.id)]);
    expect([keepB.state, keepB.rework, keepB.forks[0]!.how]).toEqual(['check_out', 0, 'picked']);
    const keepA = orderFree(all, [pick('C', '10:00', rework.id)]);
    expect([keepA.state, keepA.rework, keepA.forks[0]!.how]).toEqual(['waiting_mount', 1, 'picked']);
  });
  it('S4 the same run unmounted on two laptops: duplicate', () => {
    const a = ev('A', '08:00', 'accept', null);
    const m = mount('A', '08:10', a, 'R1', 1);
    const r = orderFree([a, m, ev('A', '09:00', 'unmount', m, { run: 'R1', slot: 1 }), ev('B', '09:01', 'unmount', m, { run: 'R1', slot: 1 })]);
    expect([r.state, r.conflicts]).toEqual(['final', 0]);
  });
  it('S5 the same chip mounted on two fixtures: a fork', () => {
    const a = ev('A', '08:00', 'accept', null);
    const b = mount('B', '08:11', a, 'R2', 3);
    const r = orderFree([a, mount('A', '08:10', a, 'R1', 1), b]);
    expect([r.state, r.placement, r.verdict[b.id]]).toEqual(['on_fixture', { run: 'R1', slot: 1 }, 'conflict']);
  });
  it('S6 expected list re-imported after the chip was checked in: ignored', () => {
    const a = ev('A', '08:00', 'accept', null);
    const r = orderFree([a, mount('A', '08:10', a, 'R1', 1), ev('B', '08:30', 'expect', null)]);
    expect([r.state, r.conflicts]).toEqual(['on_fixture', 0]);
  });
  it('S7 second rework cycle: final fail on A vs final rework on B is a fork, not a repeat of cycle 1', () => {
    const a = ev('A', '08:00', 'accept', null);
    const m1 = mount('A', '08:10', a, 'R1', 1);
    const u1 = ev('A', '09:00', 'unmount', m1, { run: 'R1', slot: 1 });
    const fr = ev('A', '09:10', 'final_rework', u1, { reason: 'skew' });
    const m2 = mount('A', '10:00', fr, 'R2', 1);
    const u2 = ev('A', '11:00', 'unmount', m2, { run: 'R2', slot: 1 });
    const r = orderFree([a, m1, u1, fr, m2, u2, ev('A', '11:10', 'final_fail', u2, { reason: 'skew' }), ev('B', '11:12', 'final_rework', u2, { reason: 'skew' })]);
    expect([r.state, r.rework, r.conflicts]).toEqual(['fail', 1, 1]);
  });
  it('S8 one removal logged on two laptops: same reason is a duplicate, another reason a fork', () => {
    const a = ev('A', '08:00', 'accept', null);
    const m = mount('A', '08:10', a, 'R1', 4);
    const base = [a, m, ev('A', '09:00', 'remove_rework', m, { run: 'R1', slot: 4, reason: 'edge' })];
    const same = orderFree([...base, ev('B', '09:01', 'remove_rework', m, { run: 'R1', slot: 4, reason: 'edge' })]);
    expect([same.rework, same.conflicts]).toEqual([1, 0]);
    const other = orderFree([...base, ev('B', '09:01', 'remove_rework', m, { run: 'R1', slot: 4, reason: 'scratch' })]);
    expect([other.rework, other.conflicts]).toEqual([1, 1]);
  });
  it('S9 laptop B runs 2 h slow: the base link keeps cause before effect whatever the clocks say', () => {
    const a = ev('A', '10:00', 'accept', null);
    const r = orderFree([a, mount('B', '08:05', a, 'R1', 1)]);
    expect([r.state, r.conflicts]).toEqual(['on_fixture', 0]);
  });
});

describe('adversary A fold attacks', () => {
  it('A1 one physical rework logged on A and (late) on B is a duplicate, even after A remounted the chip', () => {
    // A and B both saw the chip on R1 slot 1 (their base is the mount). A's rework is first; A remounts on R2 slot 3.
    const a = ev('A', '08:00', 'accept', null);
    const m1 = mount('A', '08:10', a, 'R1', 1);
    const aRework = ev('A', '09:00', 'remove_rework', m1, { run: 'R1', slot: 1, reason: 'edge' });
    const bRework = ev('B', '09:40', 'remove_rework', m1, { run: 'R1', slot: 1, reason: 'edge' });
    const r = orderFree([a, m1, aRework, mount('A', '09:30', aRework, 'R2', 3), bRework]);
    console.log('A1 fold result:', JSON.stringify({ state: r.state, placement: r.placement, rework: r.rework, conflicts: r.conflicts, bVerdict: r.verdict[bRework.id] }));
    expect({ state: r.state, rework: r.rework, bVerdict: r.verdict[bRework.id] }).toEqual({ state: 'on_fixture', rework: 1, bVerdict: 'duplicate' });
    expect(r.placement).toEqual({ run: 'R2', slot: 3 });
  });

  it('A2 a Final Pass from cycle 1 on B is a fork with the Rework A chose in cycle 1, not a Pass of cycle 2', () => {
    // Both saw the chip at Final after R1 (base: the R1 unmount). A logs Rework and runs cycle 2. B logs Pass.
    const a = ev('A', '08:00', 'accept', null);
    const m1 = mount('A', '08:10', a, 'R1', 1);
    const u1 = ev('A', '09:00', 'unmount', m1, { run: 'R1', slot: 1 });
    const fr = ev('A', '09:10', 'final_rework', u1, { reason: 'skew' });
    const m2 = mount('A', '10:00', fr, 'R2', 1);
    const bPass = ev('B', '11:05', 'final_pass', u1);
    const r = orderFree([a, m1, u1, fr, m2, ev('A', '11:00', 'unmount', m2, { run: 'R2', slot: 1 }), bPass]);
    console.log('A2 fold result:', JSON.stringify({ state: r.state, rework: r.rework, conflicts: r.conflicts, bVerdict: r.verdict[bPass.id] }));
    expect({ state: r.state, conflicts: r.conflicts, bVerdict: r.verdict[bPass.id] }).toEqual({ state: 'final', conflicts: 1, bVerdict: 'conflict' });
  });

  it('A3 two devices resolve the same card in opposite ways: one side stands and the card stays visible', () => {
    const a = ev('A', '08:00', 'accept', null);
    const m = mount('A', '08:10', a, 'R1', 2);
    const rework = ev('A', '09:00', 'remove_rework', m, { run: 'R1', slot: 2, reason: 'edge' });
    const unmount = ev('B', '09:02', 'unmount', m, { run: 'R1', slot: 2 });
    const pass = ev('B', '09:20', 'final_pass', unmount);
    // On laptop C Jin keeps B's side; on laptop D Mei keeps A's side. Neither saw the other's pick.
    const merged = orderFree([a, m, rework, unmount, pass], [pick('C', '10:00', unmount.id), pick('D', '10:01', rework.id)]);
    console.log('A3 fold result:', JSON.stringify({ state: merged.state, rework: merged.rework, conflicts: merged.conflicts, how: merged.forks[0]!.how }));
    expect(merged.conflicts > 0 || merged.state !== 'on_fixture').toBe(true);
    expect(merged.forks[0]!.how).toBe('picks disagree'); // the card says the two resolutions disagree
    expect(['waiting_mount', 'check_out']).toContain(merged.state); // one side stands: nothing is voided
    // A third pick that saw both closes it.
    const both = merged.forks[0]!;
    expect(both.groups.length).toBe(2);
  });
});
