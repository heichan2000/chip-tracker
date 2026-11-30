// G8 (design/2026-11-28-sync-v1, board 22, Jin's answers 4 and 5): chip detail keeps every side in the history,
// marked; counts and the next action use the provisional side; the Chips list knows which chips have a card.
import { describe, expect, it } from 'vitest';
import { chip, checkIn, exchange, leave, lp, mount, world } from './world';

async function forked() {
  const w = world('2026-12-07T06:00:00Z');
  const A = await w.device('DESK-1', { operator: 'Arjun' });
  const B = await w.device('DESK-3', { operator: 'Sofia' });
  await A.a.createChipTypeFromTemplate('lpdn2');
  await A.a.addFixture(lp, 'FX-1', 2);
  await checkIn(A, 'ICE-0136');
  await mount(A, 'FX-1', ['ICE-0136']);
  await exchange([A, B]);
  w.clock.tick();
  await leave(A, 'ICE-0136', 'stand_by');
  w.clock.tick();
  await leave(B, 'ICE-0136', 'stand_by'); // the same Stand By on a laptop that had not synced: a duplicate
  await exchange([A, B]);
  w.clock.tick();
  await A.a.finalInspection({ chipId: chip('ICE-0136'), result: 'pass', values: [] });
  w.clock.tick();
  const reason = (await B.a.getSetup(lp)).choiceLists.find((l) => l.purpose === 'fail_reason')!.items[0]!.key;
  await B.a.finalInspection({ chipId: chip('ICE-0136'), result: 'rework', reasonKey: reason, values: [] });
  await exchange([A, B]);
  return { A, B };
}

describe('chip history marks (G8)', () => {
  it('every event names its merge state, device and operator; duplicates say whose they repeat; both sides of the open card link to it', async () => {
    const { A } = await forked();
    const d = await A.a.chipDetail(chip('ICE-0136'));
    const key = (await A.a.syncCardsView())[0]!.key;
    expect(d.card).toBe(key);
    const events = d.timeline.filter((i) => i.eventId);
    expect(events.map((i) => [i.kind, i.mergeState, i.device, i.by, i.duplicateOf ?? null, i.cardKey ?? null])).toEqual([
      ['checked_in', 'applied', 'DESK-1', 'Arjun', null, null],
      ['mounted', 'applied', 'DESK-1', 'Arjun', null, null],
      ['stand_by', 'applied', 'DESK-1', 'Arjun', null, null],
      ['stand_by', 'duplicate', 'DESK-3', 'Sofia', 'Arjun', null],
      ['final', 'applied', 'DESK-1', 'Arjun', null, key],
      ['rework', 'conflict', 'DESK-3', 'Sofia', null, key],
    ]);
  });

  it('counts and the next action use the provisional side, so Check out still works', async () => {
    const { A } = await forked();
    const d = await A.a.chipDetail(chip('ICE-0136'));
    expect([d.status, d.reworkCount, d.nextAction?.kind]).toEqual(['check_out', 0, 'check_out']);
    expect(d.timeline.some((i) => i.text.startsWith('Remounted'))).toBe(false);
    await A.a.checkOut(chip('ICE-0136'));
    expect((await A.a.chipDetail(chip('ICE-0136'))).status).toBe('checked_out');
  });

  it('the Chips list marks chips with an open card and filters to them', async () => {
    const { A } = await forked();
    await checkIn(A, 'ICE-0200');
    const all = await A.a.chips();
    expect(all.rows.map((r) => [r.chipCode, r.card])).toEqual(expect.arrayContaining([['ICE-0136', true], ['ICE-0200', false]]));
    expect((await A.a.chips({ group: 'card' })).rows.map((r) => r.chipCode)).toEqual(['ICE-0136']);
  });

  it('a chip with no card has none', async () => {
    const { A } = await forked();
    await checkIn(A, 'ICE-0201');
    const d = await A.a.chipDetail(chip('ICE-0201'));
    expect(d.card).toBeNull();
    expect(d.timeline.every((i: { mergeState?: string }) => i.mergeState === 'applied' || i.mergeState === undefined)).toBe(true);
  });
});

