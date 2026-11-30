// THROWAWAY PROTOTYPE tests. Adversary B's identity repros (worktree agent-a3fca6a10aaee8907,
// adversary/sync.adv.test.ts F1, F2, F3a, F5), adversary A's E1 (agent-a08f35d2fa90ee0b0,
// adversary/expected-list.attack.test.ts) and H1 (hlc.attack.test.ts), ported to the model.
// Each runs the same scenario through device commands and real files, and keeps the original assertion.
import { randomUUID } from 'node:crypto';
import { hlcText, ids, mergeHlc, nextHlc, slugKey } from './ids';
import { Device, exchange, FakeFolder } from './model';

let T = Date.parse('2026-12-01T08:00:00Z');
const now = () => T;
const tick = (min = 1) => {
  T += min * 60_000;
};
function world(...labels: string[]) {
  const folder = new FakeFolder();
  folder.now = now;
  return { folder, ds: labels.map((l) => new Device(folder, randomUUID(), l, now)) as Device[] };
}

describe('adversary B F1: identity rows converge', () => {
  it('fixture slots, chip-code case, chip setup version and deleted flag end up equal on A and B', () => {
    const { ds: [A, B] } = world('LAPTOP-1', 'LAPTOP-2');
    const lpA = A!.createChipType('LPDN2');
    const lpB = B!.createChipType('LPDN2'); // same template on two laptops: the same chip type and v1
    expect(lpB).toBe(lpA);
    A!.addFixture(lpA, 'FX-9', 4);
    tick(5);
    B!.addFixture(lpB, 'fx-9', 6);
    B!.saveSetup(lpB, ['above_square', 'bow']); // B is on v2 when it checks the chip in
    A!.checkIn('A123-07', lpA, 'accept', { values: { above_square: 150 } });
    tick();
    B!.checkIn('a123-07', lpB, 'accept', { values: { above_square: 150 } });
    A!.checkIn('Z-1', lpA, 'accept', { values: { above_square: 140 } });
    A!.deleteChip('Z-1');
    tick();
    B!.checkIn('Z-1', lpB, 'accept', { values: { above_square: 140 } });
    exchange([A!, B!]);
    const chip = ids.chip('A123-07');
    const z = ids.chip('Z-1');
    const fx = ids.fixture(lpA, 'FX-9');
    const view = (d: Device) => {
      const v = d.view();
      return {
        fixture: v.fixtures[fx],
        chipCode: (v.chips[chip] as { code: string }).code,
        chipSetupVersion: (v.chips[chip] as { setupVersion: string }).setupVersion,
        z1Deleted: (v.chips[z] as { deleted: number }).deleted,
        z1InChipsList: !(v.chips[z] as { deleted: number }).deleted,
      };
    };
    const vA = view(A!);
    const vB = view(B!);
    console.log('F1 after exchange A', JSON.stringify(vA));
    console.log('F1 after exchange B', JSON.stringify(vB));
    expect(vB).toEqual(vA);
    expect(A!.view()).toEqual(B!.view()); // every cache and card, not only these five
    // A same-result double check-in is no card; the slot count is one (the only real disagreement).
    expect(A!.view().cards.filter((c) => c.includes(chip.slice(0, 8)))).toEqual([]);
    expect(A!.view().cards.filter((c) => c.startsWith('fixtures.slots'))).toHaveLength(1);
  });
});

describe('adversary B F2: choice item identity never merges different labels', () => {
  it('"Chip >5µm" and "Chip <5µm" (and two Korean labels) are two items; B\'s reason keeps B\'s label', () => {
    const { ds: [A, B] } = world('LAPTOP-1', 'LAPTOP-2');
    const lp = A!.createChipType('LPDN2');
    B!.createChipType('LPDN2');
    const list = ids.choiceList(lp, 'reject_reasons');
    const kA = A!.addChoiceItem(list, 'Chip >5µm');
    const kB = B!.addChoiceItem(list, 'Chip <5µm');
    const kA2 = A!.addChoiceItem(list, '스크래치');
    const kB2 = B!.addChoiceItem(list, '크랙');
    B!.checkIn('R-1', lp, 'reject', { reason: kB });
    exchange([A!, B!]);
    console.log('F2', JSON.stringify({ A: [kA, 'Chip >5µm'], B: [kB, 'Chip <5µm'], A2: [kA2, '스크래치'], B2: [kB2, '크랙'] }));
    expect(kA).not.toBe(kB);
    expect(kA2).not.toBe(kB2);
    for (const d of [A!, B!]) expect(d.reasonLabel(list, kB)).toBe('Chip <5µm');
    expect(Object.keys(A!.view().items)).toHaveLength(4);
  });

  it('the same words typed on two laptops are one item and no card', () => {
    const { ds: [A, B] } = world('LAPTOP-1', 'LAPTOP-2');
    const lp = A!.createChipType('LPDN2');
    B!.createChipType('LPDN2');
    const list = ids.choiceList(lp, 'reject_reasons');
    expect(A!.addChoiceItem(list, '  Edge chip near pad ')).toBe(B!.addChoiceItem(list, 'edge chip  near pad'));
    exchange([A!, B!]);
    expect(Object.keys(A!.view().items)).toHaveLength(1);
    expect(A!.view().cards).toEqual([]);
    expect(A!.view()).toEqual(B!.view());
  });

  it("a phone item's old slug key still resolves on a laptop through its alias", () => {
    const { ds: [L] } = world('LAPTOP-1');
    const P = new Device(null, randomUUID(), 'Phone', now);
    const lp = P.createChipType('LPDN2');
    const list = ids.choiceList(lp, 'reject_reasons');
    const item = P.addChoiceItem(list, 'Chip >5µm');
    P.addLegacyAlias(list, 'chip_5_m', item); // what migration 002 writes for a pre-002 item
    L!.importFile(P.exportEverything());
    expect(L!.reasonLabel(list, 'chip_5_m')).toBe('Chip >5µm');
  });

  it('slugKey keeps µ apart from other letters (field stable keys only)', () => {
    expect(slugKey('Chip >5µm', new Set())).toBe('chip_5um');
    expect(slugKey('Chip >5μm', new Set())).toBe('chip_5um');
  });
});

describe('adversary B F3a and A E1: expected list identity is the file, not the device state', () => {
  it('the same file imported on A and on B (which already had L-1, L-2): one list, no doubled expected chips', () => {
    const { ds: [A, B] } = world('LAPTOP-1', 'LAPTOP-2');
    const lp = A!.createChipType('LPDN2');
    B!.createChipType('LPDN2');
    const file = ['L-1', 'L-2', 'L-3', 'L-4'];
    const a = A!.importList(lp, 'Lot 12', file);
    for (const c of ['L-1', 'L-2']) B!.checkIn(c, lp, 'accept', { values: { above_square: 150 } });
    const b = B!.importList(lp, 'Lot 12', file);
    console.log('F3 A list', a.list.slice(0, 8), 'B list', b.list.slice(0, 8), 'created', a.created, b.created);
    expect(b.list).toBe(a.list);
    expect(B!.view().lists).toEqual(A!.view().lists);
    exchange([A!, B!]);
    expect(Object.keys(A!.view().lists)).toEqual([a.list]);
    expect((A!.view().lists[a.list] as { chips: unknown[] }).chips).toHaveLength(4);
    expect(A!.view()).toEqual(B!.view());
  });

  it('E1 a chip scanned before the list arrived: same codes and positions on both devices', () => {
    const { ds: [A, B] } = world('LAPTOP-1', 'LAPTOP-2');
    const lp = A!.createChipType('LPDN2');
    B!.createChipType('LPDN2');
    const list = ['LPDN2-9001', 'LPDN2-9002', 'LPDN2-9003'];
    const impA = A!.importList(lp, 'Nov 25 list', list);
    B!.checkIn('LPDN2-9001', lp, 'accept', { values: { above_square: 150 } });
    const impB = B!.importList(lp, 'Nov 25 list', list);
    const pos = (d: Device) => Object.fromEntries((d.view().lists[impA.list] as { chips: [number, string][] }).chips.map(([p, c]) => [c, p]));
    console.log('E1 A', JSON.stringify(pos(A!)), 'B', JSON.stringify(pos(B!)));
    expect(impB.codes).toEqual(impA.codes);
    expect(pos(B!)['LPDN2-9003']).toBe(pos(A!)['LPDN2-9003']);
  });
});

describe('adversary B F5: version labels never change once shown or exported', () => {
  it('a laptop chip logged on "v1" still exports as v1 once an older phone version arrives', () => {
    T = Date.parse('2026-11-20T08:00:00Z');
    const P = new Device(null, randomUUID(), 'Phone', now);
    const lpP = P.createChipType('LPDN2', 'lpdn2-2026-11-20'); // the phone's v1, from the older template
    P.saveSetup(lpP, ['above_square', 'thickness']); // the phone's v2
    T = Date.parse('2026-12-01T08:00:00Z');
    const { ds: [L] } = world('LAPTOP-1');
    const lp = L!.createChipType('LPDN2');
    L!.checkIn('Q-1', lp, 'accept', { values: { above_square: 150 } });
    const q1 = ids.chip('Q-1');
    const label = () => (L!.view().chips[q1] as { setupVersion: string }).setupVersion;
    const before = label();
    L!.importFile(P.exportEverything());
    const after = label();
    console.log('F5', JSON.stringify({ before, after, versions: L!.view().chipTypes[lp] }));
    expect(after).toEqual(before);
    // Two current setups is a card for Jin. A save on top of both closes it with the next free number.
    expect(L!.view().cards.filter((c) => c.startsWith('chip_types.current_setup'))).toHaveLength(1);
    L!.saveSetup(lp, ['above_square']);
    expect(L!.view().cards).toEqual([]);
    expect((L!.view().chipTypes[lp] as { current: string }).current).toBe('v3');
    expect(label()).toBe(before);
  });
});

describe('adversary A H1: the HLC is one bounded integer', () => {
  it('with one clock 3 years ahead, 1,000,001 causal stamps stay ordered and merge never moves back', () => {
    const realNow = Date.parse('2026-11-24T08:00:00.000Z');
    let team = nextHlc(0, Date.parse('2029-11-24T08:00:00.000Z'));
    const stamps: number[] = [];
    for (let i = 0; i < 1_000_001; i++) {
      team = nextHlc(team, realNow + i * 60_000);
      if (i >= 999_997) stamps.push(team);
    }
    const [a, b, c, d] = stamps;
    console.log('H1 consecutive causal stamps:', stamps.map(hlcText));
    expect([a! < b!, b! < c!, c! < d!]).toEqual([true, true, true]);
    expect(mergeHlc(b!, c!)).toBe(c);
    expect(Number.isSafeInteger(nextHlc(0, Date.parse('2200-01-01T00:00:00Z')))).toBe(true);
  });
});
