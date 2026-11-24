import { describe, expect, it } from 'vitest';
import { freshAdapter, values } from './test-helpers';

/** Final inspection takes the chip in hand (scanned), not only the oldest waiting one. */
describe('final inspection picks the scanned chip', () => {
  async function threeInFinal() {
    const h = await freshAdapter();
    const lp = await h.adapter.createChipTypeFromTemplate('lpdn2');
    const setup = await h.adapter.getSetup(lp);
    for (const code of ['F-1', 'F-2', 'F-3']) {
      h.tick();
      await h.adapter.checkIn({ chipTypeId: lp, chipCode: code, result: 'accept', values: values(setup, { above_square: 150 }) });
    }
    const mv = await h.adapter.mountView(lp);
    h.tick();
    const { runId } = await h.adapter.startRun({ fixtureId: mv.fixtures[0]!.id, slots: [...mv.waiting.map((w) => w.chipId), null, null, null] });
    h.tick();
    await h.adapter.unmountRun(runId);
    return { ...h, ids: mv.waiting.map((w) => w.chipId) };
  }

  it('lists every waiting chip, oldest first, and defaults to the oldest', async () => {
    const { adapter } = await threeInFinal();
    const fi = await adapter.finalInspectionView();
    expect(fi.queue.map((q) => q.chipCode)).toEqual(['F-1', 'F-2', 'F-3']);
    expect(fi.current?.chipCode).toBe('F-1');
    expect(fi.waiting).toBe(3);
  });

  it('makes the given waiting chip current', async () => {
    const { adapter, ids } = await threeInFinal();
    const fi = await adapter.finalInspectionView(ids[2]);
    expect(fi.current).toMatchObject({ chipId: ids[2], chipCode: 'F-3', chipType: { name: 'LPDN2' } });
    expect(fi.fields.map((f) => f.stableKey)).toContain('fi_surface');
  });

  it('falls back to the oldest when the given chip is not waiting', async () => {
    const { adapter, ids } = await threeInFinal();
    await adapter.finalInspection({ chipId: ids[1]!, result: 'pass', values: [] });
    const fi = await adapter.finalInspectionView(ids[1]);
    expect(fi.current?.chipCode).toBe('F-1');
    expect(fi.queue.map((q) => q.chipCode)).toEqual(['F-1', 'F-3']);
  });
});
