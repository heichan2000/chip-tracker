// The Sync cards screen's read model (design/2026-11-28-sync-v1, boards 16 to 21): G5 names instead of ids,
// G6 what followed on each side of a fork and who picked what, G7 the value a fix replaced.
import { describe, expect, it } from 'vitest';
import type { SyncCardView } from '../types';
import { chip, checkIn, exchange, failReason, lp, mount, world, type Dev } from './world';

async function team(names: [string, string][]) {
  const w = world('2026-12-07T06:00:00Z');
  const ds: Dev[] = [];
  for (const [label, op] of names) ds.push(await w.device(label, { operator: op }));
  await ds[0]!.a.createChipTypeFromTemplate('lpdn2');
  await ds[0]!.a.addFixture(lp, 'FX-1', 2);
  await exchange(ds);
  return { ...w, ds };
}
const view = async <K extends SyncCardView['kind']>(d: Dev, kind: K) => (await d.a.syncCardsView()).filter((c): c is Extract<SyncCardView, { kind: K }> => c.kind === kind);
const who = (w: { device: string; operator: string | null }) => [w.device, w.operator];
/** A chip on FX-1 slot 1, unmounted to Final inspection on the first device, seen by all. */
async function atFinal(ds: Dev[], code: string) {
  await checkIn(ds[0]!, code);
  await ds[0]!.a.unmountRun(await mount(ds[0]!, 'FX-1', [code]));
  await exchange(ds);
}

describe('fork cards (G5, G6)', () => {
  it('two outcomes: each side names its step, reason, device and operator; the earliest stands; a hidden operator keeps the name', async () => {
    const { ds, clock } = await team([['DESK-1', 'Arjun'], ['DESK-3', 'Sofia']]);
    const [A, B] = ds as [Dev, Dev];
    await atFinal(ds, 'ICE-0136');
    clock.tick(10);
    await A.a.finalInspection({ chipId: chip('ICE-0136'), result: 'pass', values: [] });
    clock.tick(2);
    const reason = await failReason(B);
    await B.a.finalInspection({ chipId: chip('ICE-0136'), result: 'rework', reasonKey: reason, values: [] });
    await exchange(ds);
    await A.a.setOperatorHidden((await A.a.operators()).list.find((o) => o.name === 'Sofia')!.id, true);

    const [c] = await view(A, 'fork');
    const reasonLabel = (await A.a.getSetup(lp)).choiceLists.find((l) => l.purpose === 'fail_reason')!.items[0]!.label;
    expect(c).toMatchObject({ chipCode: 'ICE-0136', chipType: 'LPDN2', how: 'provisional', at: '2026-12-07T06:12:00.000Z' });
    expect(c!.after).toBe('the unmount from FX-1');
    expect(c!.sides.map((s) => [s.label, s.short, s.tone, s.reason, s.stands, s.events.map(who)])).toEqual([
      ['Final inspection · Pass', 'Pass', 'pass', null, true, [['DESK-1', 'Arjun']]],
      ['Final inspection · Rework', 'Rework', 'rework', reasonLabel, false, [['DESK-3', 'Sofia']]],
    ]);
    expect(c!.sides[0]!.then).toEqual([]);

    await A.a.resolveCard(c!.key, c!.sides[1]!.choice);
    await exchange(ds);
    expect(await B.a.syncCardsView()).toEqual([]);
  });

  it('picked two ways: each side lists who picked it, where and when, and what followed it', async () => {
    const { ds, clock } = await team([['DESK-1', 'Arjun'], ['DESK-2', 'Jin']]);
    const [A, B] = ds as [Dev, Dev];
    await atFinal(ds, 'LP-0045');
    await A.a.finalInspection({ chipId: chip('LP-0045'), result: 'pass', values: [] });
    await A.a.checkOut(chip('LP-0045'));
    await B.a.finalInspection({ chipId: chip('LP-0045'), result: 'fail', reasonKey: await failReason(B), values: [] });
    await exchange(ds);
    const [c] = await view(A, 'fork');
    clock.tick(30);
    await A.a.resolveCard(c!.key, c!.sides[1]!.choice); // Arjun keeps Fail on DESK-1
    clock.tick(1);
    await B.a.resolveCard(c!.key, c!.sides[0]!.choice); // Jin keeps Pass on DESK-2, before Arjun's pick arrives
    await exchange(ds);

    const [after] = await view(B, 'fork');
    expect(after!.how).toBe('picks disagree');
    expect(after!.sides.map((s) => [s.short, s.picks.map(who), s.stands])).toEqual([
      ['Pass', [['DESK-2', 'Jin']], true],
      ['Fail', [['DESK-1', 'Arjun']], false],
    ]);
    expect(after!.sides[0]!.picks[0]!.at).toBe('2026-12-07T06:31:00.000Z');
    expect(after!.sides[0]!.then).toEqual(['Checked out · logged in MES']);
    expect(after!.at).toBe('2026-12-07T06:31:00.000Z');
  });
});

describe('value cards (G5, G7)', () => {
  it('a reading fixed two ways: where it is, the value both fixes replaced, and the pass each side would make', async () => {
    const { ds } = await team([['DESK-2', 'Mina'], ['DESK-1', 'Arjun']]);
    const [A, B] = ds as [Dev, Dev];
    const setup = await A.a.getSetup(lp);
    const start = setup.fields.find((f) => f.binding === 'start_um')!;
    await A.a.checkIn({ chipTypeId: lp, chipCode: 'LP-0046', result: 'accept', values: [{ fieldDefId: start.id, value: 51 }] });
    const run = await mount(A, 'FX-1', ['LP-0046']);
    const phase = setup.steps.find((s) => s.role === 'run')!.phases[0]!.key;
    const reading = setup.fields.find((f) => f.binding === 'remaining_um')!;
    const { passId } = await A.a.logPass({ runId: run, phaseKey: phase, batch: [], readings: [{ slot: 1, values: [{ fieldDefId: reading.id, value: 24.9 }] }] });
    await exchange(ds);
    const rec = (await A.a.passView(passId)).readings[0]!.recordId;
    await A.a.correctValues([{ recordId: rec, fieldDefId: reading.id, value: 29.4 }]);
    await B.a.correctValues([{ recordId: rec, fieldDefId: reading.id, value: 29.1 }]);
    await exchange(ds);

    const [c] = await view(A, 'value');
    expect(c).toMatchObject({ chipCode: 'LP-0046', what: 'FX-1 · pass 1 · slot 1', field: 'µm left to square', unit: 'µm', old: '24.9' });
    expect(c!.sides.map((s) => [s.value, s.heads.map(who), s.removal, s.passAverage])).toEqual(
      expect.arrayContaining([
        ['29.4', [['DESK-2', 'Mina']], 21.6, 21.6],
        ['29.1', [['DESK-1', 'Arjun']], 21.9, 21.9],
      ]),
    );
    expect(c!.sides.filter((s) => s.stands)).toHaveLength(1);
  });
});

describe('register cards (G5)', () => {
  it('a fixture made with two slot counts: its label, the field and how many runs it has', async () => {
    const { ds } = await team([['DESK-1', 'Arjun'], ["Jin's phone", 'Jin']]);
    const [A, B] = ds as [Dev, Dev];
    await A.a.addFixture(lp, 'FX-LP-09', 4);
    await B.a.addFixture(lp, 'FX-LP-09', 6);
    await exchange(ds);
    const [c] = await view(A, 'register');
    expect(c).toMatchObject({ what: 'FX-LP-09', field: 'slots', chipType: 'LPDN2', setup: false, runs: 0, history: null });
    expect(c!.sides.map((s) => [s.value, s.heads.map(who)]).sort()).toEqual([
      ['4', [['DESK-1', 'Arjun']]],
      ['6', [["Jin's phone", 'Jin']]],
    ]);
  });

  it('two current setups: each version with where it was made and its chips, and the whole history', async () => {
    const { ds } = await team([['DESK-1', 'Arjun'], ['DESK-2', 'Mina']]);
    const [A, B] = ds as [Dev, Dev];
    await checkIn(A, 'LP-1');
    await A.a.saveSetup(lp, [{ kind: 'rename_step', role: 'final', name: 'Final check' }]);
    await B.a.saveSetup(lp, [{ kind: 'rename_step', role: 'final', name: 'Last look' }]);
    await checkIn(B, 'LP-2');
    await exchange(ds);
    const [c] = await view(A, 'register');
    expect(c).toMatchObject({ what: 'LPDN2', field: 'current setup version', setup: true });
    expect(c!.sides.map((s) => [s.value, s.origin, s.chips]).sort()).toEqual([
      ['v2', 'Made on DESK-1', 0],
      ['v2', 'Made on DESK-2', 1],
    ]);
    expect(c!.history!.map((h) => [h.version, h.madeOn])).toEqual([
      ['v1', 'From the LPDN2 template'],
      ['v2', 'DESK-1'],
      ['v2', 'DESK-2'],
    ]);
  });
});

describe('deleted cards (G5)', () => {
  it('deleted on one laptop while another logged on it: who deleted, what it had seen, what was logged after', async () => {
    const { ds, clock } = await team([['DESK-2', 'Jin'], ['DESK-1', 'Arjun']]);
    const [A, B] = ds as [Dev, Dev];
    await atFinal(ds, 'ICE-0127');
    await A.a.finalInspection({ chipId: chip('ICE-0127'), result: 'pass', values: [] });
    await exchange(ds);
    clock.tick(10);
    await A.a.deleteChip(chip('ICE-0127'));
    clock.tick(2);
    await B.a.checkOut(chip('ICE-0127'));
    await exchange(ds);
    const [c] = await view(A, 'deleted');
    expect(c).toMatchObject({ chipCode: 'ICE-0127', chipType: 'LPDN2' });
    expect([who(c!.deleted), c!.deleted.sawUpTo]).toEqual([['DESK-2', 'Jin'], 'Final inspection · Pass']);
    expect([who(c!.after), c!.after.label]).toEqual([['DESK-1', 'Arjun'], 'Checked out · logged in MES']);
    expect(c!.sides.map((s) => [s.choice, s.stands])).toEqual([
      ['restore', false],
      ['keep', true],
    ]);
  });
});
