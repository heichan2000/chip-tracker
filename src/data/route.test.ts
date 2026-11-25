import { describe, expect, it } from 'vitest';
import { freshAdapter, values } from './test-helpers';
import type { ChipId, PhaseKey } from './types';

/** The route bar on Chip detail shows the steps a chip went through, and marks the one it failed at. */
describe('chip detail route', () => {
  async function run() {
    const h = await freshAdapter();
    const { adapter, tick } = h;
    const lp = await adapter.createChipTypeFromTemplate('lpdn2');
    const s = await adapter.getSetup(lp);
    const ids: ChipId[] = [];
    for (const code of ['R-1', 'R-2', 'R-3']) {
      tick();
      ids.push((await adapter.checkIn({ chipTypeId: lp, chipCode: code, result: 'accept', values: [] })).chipId);
    }
    const mv = await adapter.mountView(lp);
    tick();
    const { runId } = await adapter.startRun({ fixtureId: mv.fixtures[0]!.id, slots: [...ids, null, null, null] });
    tick();
    await adapter.logPass({ runId, phaseKey: 'p9' as PhaseKey, batch: [], readings: [1, 2, 3].map((slot) => ({ slot, values: values(s, { remaining: 100 }) })) });
    return { ...h, lp, ids, runId };
  }
  const states = async (h: { adapter: Awaited<ReturnType<typeof freshAdapter>>['adapter'] }, id: ChipId) => (await h.adapter.chipDetail(id)).route.map((r) => [r.role, r.state]);

  it('a chip failed at Final inspection went through Check-In, Mount and Grind & Polish', async () => {
    const h = await run();
    h.tick();
    await h.adapter.unmountRun(h.runId);
    await h.adapter.finalInspection({ chipId: h.ids[0]!, result: 'fail', reasonKey: 'heavy_damage', values: [] });
    expect(await states(h, h.ids[0]!)).toEqual([
      ['check_in', 'done'],
      ['mount', 'done'],
      ['run', 'done'],
      ['final', 'failed'],
      ['check_out', 'todo'],
    ]);
  });

  it('a chip removed as Fail on the fixture failed at Grind & Polish', async () => {
    const h = await run();
    await h.adapter.removeChip({ runId: h.runId, slot: 2, outcome: 'fail', reasonKey: 'split' });
    expect(await states(h, h.ids[1]!)).toEqual([
      ['check_in', 'done'],
      ['mount', 'done'],
      ['run', 'failed'],
      ['final', 'todo'],
      ['check_out', 'todo'],
    ]);
  });

  it('a chip rejected at Check-In failed at Check-In', async () => {
    const { adapter } = await freshAdapter();
    const lp = await adapter.createChipTypeFromTemplate('lpdn2');
    const key = await adapter.addChoiceItem((await adapter.checkInView(lp)).rejectReasonListId!, 'Crack');
    const r = await adapter.checkIn({ chipTypeId: lp, chipCode: 'R-9', result: 'reject', rejectReasonKey: key, values: [] });
    expect((await adapter.chipDetail(r.chipId)).route.map((x) => x.state)).toEqual(['failed', 'todo', 'todo', 'todo', 'todo']);
  });

  it('a chip still in progress shows done steps and the current one', async () => {
    const h = await run();
    expect((await h.adapter.chipDetail(h.ids[2]!)).route.map((x) => x.state)).toEqual(['done', 'done', 'current', 'todo', 'todo']);
  });
});
