import { describe, expect, it } from 'vitest';
import { count, freshAdapter, values } from './test-helpers';
import type { ChipId, DataAdapter, HomeView, PhaseKey, StepRole } from './types';

const counts = (h: HomeView) => Object.fromEntries(h.steps.map((s) => [s.role, s.count])) as Record<StepRole, number>;

async function chipId(adapter: DataAdapter, code: string): Promise<ChipId> {
  const r = await adapter.scanLookup(code);
  if (!r.found) throw new Error(`${code} not found`);
  return r.chipId;
}

describe('LPDN2 loop from an empty database', () => {
  it('template → import expected → check in → mount → passes → polish one at a time → final → check out', async () => {
    const { adapter, native, tick } = await freshAdapter();

    // ---- empty, then template
    let home = await adapter.home();
    expect(home.chipTypes).toBe(0);
    const lp = await adapter.createChipTypeFromTemplate('lpdn2');
    const setup = await adapter.getSetup(lp);
    expect(setup.version).toBe(1);
    expect(setup.fixtures.map((f) => [f.label, f.slots])).toEqual([
      ['FX-LP-01', 6],
      ['FX-LP-02', 6],
    ]);
    home = await adapter.home();
    expect(home.steps.map((s) => s.label)).toEqual(['Check-In', 'Mount', 'Grind & Polish', 'Final inspection', 'Check-Out']);
    expect(counts(home)).toEqual({ check_in: 0, mount: 0, run: 0, final: 0, check_out: 0 });

    // ---- import expected list
    const imp = await adapter.importExpectedList(lp, [['Chip ID', 'Note'], ['LPDN2-9001', 'x'], [null, 'blank'], ['LPDN2-9002'], ['lpdn2-9001'], ['LPDN2-9003']], 'Nov 23 list');
    expect(imp).toMatchObject({ headerMatched: true, column: 0, imported: 3, skippedBlank: 1, skippedDuplicate: 1 });
    expect(native.snapshots).toContain('pre-import');
    expect(counts(await adapter.home()).check_in).toBe(3);

    // ---- check in
    let ci = await adapter.checkInView(lp);
    expect(ci.current?.chipCode).toBe('LPDN2-9001');
    expect(ci.progress).toEqual({ done: 0, total: 3 });
    expect(ci.fields.map((f) => f.stableKey)).toContain('above_square');
    const checksOk = { ci_edge_chipping: 'pass', ci_cracks: 'pass', ci_contamination: 'pass' };

    tick();
    const r1 = await adapter.checkIn({ chipTypeId: lp, chipCode: 'LPDN2-9001', result: 'accept', values: values(setup, { ...checksOk, above_square: 150 }) });
    expect(r1.row).toMatchObject({ chipCode: 'LPDN2-9001', result: 'accepted', start: 150, startUnit: 'µm' });
    expect(r1.next?.chipCode).toBe('LPDN2-9002');
    expect(r1.progress).toEqual({ done: 1, total: 3 });
    expect(counts(await adapter.home())).toMatchObject({ check_in: 2, mount: 1 });

    tick();
    await expect(adapter.checkIn({ chipTypeId: lp, chipCode: 'LPDN2-9002', result: 'reject', values: [] })).rejects.toMatchObject({ code: 'reason_required' });
    await adapter.checkIn({ chipTypeId: lp, chipCode: 'LPDN2-9002', result: 'reject', rejectReasonKey: 'crack', values: values(setup, { ci_cracks: 'fail' }) });
    tick();
    const r3 = await adapter.checkIn({ chipTypeId: lp, chipCode: 'LPDN2-9003', result: 'accept', values: values(setup, { ...checksOk, above_square: 140 }) });
    expect(r3.next).toBeNull();
    ci = await adapter.checkInView(lp);
    expect(ci.allDone).toBe(true);
    expect(ci.session.map((s) => [s.chipCode, s.result])).toEqual([
      ['LPDN2-9003', 'accepted'],
      ['LPDN2-9002', 'rejected'],
      ['LPDN2-9001', 'accepted'],
    ]);
    expect(ci.session[1]!.reasonLabel).toBe('Crack');

    // a chip that was not on any list
    tick();
    await adapter.checkIn({ chipTypeId: lp, chipCode: 'LPDN2-9004', result: 'accept', values: values(setup, { ...checksOk, above_square: 160 }) });
    home = await adapter.home();
    expect(counts(home)).toEqual({ check_in: 0, mount: 3, run: 0, final: 0, check_out: 0 });

    // ---- mount
    let mv = await adapter.mountView(lp);
    expect(mv.waiting.map((w) => w.chipCode)).toEqual(['LPDN2-9001', 'LPDN2-9003', 'LPDN2-9004']);
    expect(mv.waiting[0]).toMatchObject({ start: 150, reworkCount: 0 });
    const fx1 = mv.fixtures[0]!;
    const [c1, c3, c4] = [mv.waiting[0]!.chipId, mv.waiting[1]!.chipId, mv.waiting[2]!.chipId];
    tick();
    await expect(adapter.startRun({ fixtureId: fx1.id, slots: [null, null, null, null, null, null] })).rejects.toMatchObject({ code: 'invalid_input' });
    const { runId } = await adapter.startRun({ fixtureId: fx1.id, slots: [c1, c3, null, c4, null, null] });
    home = await adapter.home();
    expect(counts(home)).toMatchObject({ mount: 0, run: 3 });
    expect(home.fixturesRunning).toBe(1);
    mv = await adapter.mountView(lp);
    expect(mv.fixtures.find((f) => f.id === fx1.id)).toMatchObject({ busy: true, runs: 1 });
    await expect(adapter.startRun({ fixtureId: fx1.id, slots: [c1, null, null, null, null, null] })).rejects.toThrow();

    let run = await adapter.fixtureRunView(runId);
    expect(run.phases.map((p) => [p.label, p.used])).toEqual([
      ['9 µm', true],
      ['6 µm', false],
      ['3 µm', true],
      ['0.5 µm', true],
    ]);
    expect(run.currentPhase?.label).toBe('9 µm');
    expect(run.slots.map((s) => s.state)).toEqual(['running', 'running', 'empty', 'running', 'empty', 'empty']);
    expect(run.slots.map((s) => s.start)).toEqual([150, 140, null, 160, null, null]);
    expect(run.nextPassNo).toBe(1);
    expect(run.polish).toMatchObject({ label: '0.5 µm', oneAtATime: true });

    // ---- passes
    const pe = await adapter.passEntryView(runId);
    expect(pe.slots.map((s) => s.slot)).toEqual([1, 2, 4]);
    expect(pe.batchFields.map((f) => f.stableKey)).toEqual(['film', 'time', 'rpm', 'machine_setting']);
    expect(pe.lastPass).toBeNull();
    const p9 = 'p9' as PhaseKey;
    const reading = (slot: number, v: number) => ({ slot, values: values(setup, { remaining: v }) });
    tick(20);
    const lp1 = await adapter.logPass({ runId, phaseKey: p9, batch: values(setup, { time: 180, rpm: 300 }), readings: [reading(1, 120), reading(2, 105), reading(4, 138)] });
    expect(lp1).toMatchObject({ passNo: 1, readings: 3, nearSlots: [] });
    run = await adapter.fixtureRunView(runId);
    expect(run.slots[0]).toMatchObject({ last: 120, near: false });
    expect(run.passes[0]!.avgRemoval).toBeCloseTo((30 + 35 + 22) / 3, 5);

    tick(20);
    const lp2 = await adapter.logPass({ runId, phaseKey: p9, batch: values(setup, { time: 180 }), readings: [reading(1, 38), reading(2, 60), reading(4, 100)] });
    expect(lp2.nearSlots).toEqual([1]);
    run = await adapter.fixtureRunView(runId);
    expect(run.nearSlots).toEqual([1]);
    expect(run.switchTo?.label).toBe('3 µm');
    expect((await adapter.home()).nearSwitch).toBe(1);
    expect(run.passes[0]!.batch.find((b) => b.field.stableKey === 'rpm')?.display).toBe('—');
    expect((await adapter.passEntryView(runId)).lastPass?.passNo).toBe(2);

    await adapter.setRunPhase(runId, 'p3' as PhaseKey);
    tick(20);
    await adapter.logPass({ runId, phaseKey: 'p3' as PhaseKey, batch: [], readings: [reading(1, 8), reading(2, 30), reading(4, 60)] });

    // ---- remove slot 4 for rework
    await expect(adapter.removeChip({ runId, slot: 4, outcome: 'rework' })).rejects.toMatchObject({ code: 'reason_required' });
    tick();
    const rm = await adapter.removeChip({ runId, slot: 4, outcome: 'rework', reasonKey: 'skew_over_tolerance' });
    expect(rm).toMatchObject({ chipCode: 'LPDN2-9004', status: 'waiting_mount', reworkCount: 1, runEnded: false });
    home = await adapter.home();
    expect(home.failedForRework).toBe(1);
    expect(counts(home)).toMatchObject({ mount: 0, run: 2 });

    // ---- polish one at a time
    await adapter.setRunPhase(runId, 'p05' as PhaseKey);
    let po = await adapter.polishView(runId);
    expect(po.queue.map((q) => [q.slot, q.state])).toEqual([
      [1, 'now'],
      [2, 'stand_by'],
    ]);
    expect(po.chipFields.map((f) => f.stableKey)).toEqual(['po_at_square', 'po_surface']);
    tick(10);
    const pol1 = await adapter.polishOne({ runId, slot: 1, batch: values(setup, { time: 95 }), values: values(setup, { po_at_square: 'pass', po_surface: 'pass' }) });
    expect(pol1).toMatchObject({ finished: false, runEnded: false, next: { slot: 2, chipCode: 'LPDN2-9003' } });
    po = await adapter.polishView(runId);
    expect(po.queue.map((q) => q.state)).toEqual(['done', 'now']);
    tick(10);
    const pol2 = await adapter.polishOne({ runId, slot: 2, batch: [], values: values(setup, { po_at_square: 'pass' }) });
    expect(pol2).toMatchObject({ finished: true, runEnded: true, next: null });
    home = await adapter.home();
    expect(counts(home)).toEqual({ check_in: 0, mount: 0, run: 0, final: 2, check_out: 0 });
    expect(home.fixturesRunning).toBe(0);
    expect((await adapter.mountView(lp)).fixtures.find((f) => f.id === fx1.id)?.busy).toBe(false);

    // ---- final inspection and check-out
    let fi = await adapter.finalInspectionView();
    expect(fi.current?.chipCode).toBe('LPDN2-9001');
    expect(fi.waiting).toBe(2);
    tick();
    const f1 = await adapter.finalInspection({ chipId: c1, result: 'pass', values: values(setup, { fi_surface: 'pass', final_thickness: 412.5 }) });
    expect(f1).toMatchObject({ status: 'check_out', next: { chipCode: 'LPDN2-9003' } });
    await adapter.finalInspection({ chipId: c3, result: 'pass', checkOutNow: true, values: [] });
    home = await adapter.home();
    expect(counts(home)).toMatchObject({ final: 0, check_out: 1 });
    fi = await adapter.finalInspectionView();
    expect(fi.current).toBeNull();
    expect(fi.checkOut.map((c) => c.chipCode)).toEqual(['LPDN2-9001']);
    tick();
    expect(await adapter.checkOut(c1)).toEqual({ status: 'checked_out' });
    expect(counts(await adapter.home())).toEqual({ check_in: 0, mount: 0, run: 0, final: 0, check_out: 0 });

    // ---- the rework chip comes back with the same code and starts where it left off
    mv = await adapter.mountView(lp);
    expect(mv.waiting).toEqual([expect.objectContaining({ chipCode: 'LPDN2-9004', reworkCount: 1, reasonLabel: 'Skew over tolerance', start: 60 })]);
    tick();
    const run2 = await adapter.startRun({ fixtureId: mv.fixtures[1]!.id, slots: [c4, null, null, null, null, null] });
    expect((await adapter.fixtureRunView(run2.runId)).slots[0]).toMatchObject({ chipCode: 'LPDN2-9004', start: 60 });
    expect(await chipId(adapter, 'LPDN2-9004')).toBe(c4);
    const detail = await adapter.chipDetail(c4);
    expect(detail).toMatchObject({ chipCode: 'LPDN2-9004', reworkCount: 1, status: 'on_fixture', start: { value: 160, unit: 'µm' }, latest: { value: 60 } });
    expect(detail.badge.label).toBe('IN PROGRESS');
    expect(detail.timeline.map((t) => t.kind)).toEqual(['checked_in', 'mounted', 'rework', 'mounted']);
    expect(detail.timeline[1]!.passes?.map((p) => [p.passNo, p.value, p.removal])).toEqual([
      [1, 138, 22],
      [2, 100, 38],
      [3, 60, 40],
    ]);
    expect(detail.timeline[2]).toMatchObject({ tone: 'rework', text: expect.stringContaining('REWORK') });
    expect(detail.nextAction).toMatchObject({ kind: 'open_run', runId: run2.runId, slot: 1 });

    const done = await adapter.chipDetail(c1);
    expect(done.badge.label).toBe('CHECKED OUT');
    expect(done.route.every((r) => r.state === 'done')).toBe(true);
  });
});

describe('fixture runs', () => {
  async function oneChipRun() {
    const h = await freshAdapter();
    const lp = await h.adapter.createChipTypeFromTemplate('lpdn2');
    const setup = await h.adapter.getSetup(lp);
    await h.adapter.checkIn({ chipTypeId: lp, chipCode: 'A-1', result: 'accept', values: values(setup, { above_square: 150 }) });
    await h.adapter.checkIn({ chipTypeId: lp, chipCode: 'A-2', result: 'accept', values: values(setup, { above_square: 140 }) });
    const mv = await h.adapter.mountView(lp);
    h.tick();
    const { runId } = await h.adapter.startRun({ fixtureId: mv.fixtures[0]!.id, slots: [mv.waiting[0]!.chipId, mv.waiting[1]!.chipId, null, null, null, null] });
    return { ...h, lp, setup, runId, fixtureId: mv.fixtures[0]!.id };
  }

  it('a pass writes batch and per-slot rows in one transaction: a failing statement writes nothing', async () => {
    const { adapter, transport, setup, runId } = await oneChipRun();
    const before = await count(transport, 'SELECT COUNT(*) AS n FROM field_values');
    transport.failNext();
    await expect(
      adapter.logPass({ runId, phaseKey: 'p9' as PhaseKey, batch: values(setup, { time: 180, rpm: 300 }), readings: [{ slot: 1, values: values(setup, { remaining: 120 }) }, { slot: 2, values: values(setup, { remaining: 110 }) }] }),
    ).rejects.toThrow();
    expect(await count(transport, "SELECT COUNT(*) AS n FROM records WHERE kind IN ('pass','slot_reading')")).toBe(0);
    expect(await count(transport, 'SELECT COUNT(*) AS n FROM field_values')).toBe(before);
    expect((await adapter.fixtureRunView(runId)).passCount).toBe(0);
    // and it works on retry
    await adapter.logPass({ runId, phaseKey: 'p9' as PhaseKey, batch: values(setup, { time: 180, rpm: 300 }), readings: [{ slot: 1, values: values(setup, { remaining: 120 }) }, { slot: 2, values: values(setup, { remaining: 110 }) }] });
    expect(await count(transport, "SELECT COUNT(*) AS n FROM records WHERE kind = 'slot_reading'")).toBe(2);
    expect(await count(transport, 'SELECT COUNT(*) AS n FROM field_values')).toBe(before + 4);
  });

  it('refuses readings for slots that are not running', async () => {
    const { adapter, setup, runId } = await oneChipRun();
    await expect(adapter.logPass({ runId, phaseKey: 'p9' as PhaseKey, batch: [], readings: [{ slot: 3, values: values(setup, { remaining: 1 }) }] })).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('correcting a reading logs old and new and recomputes this and the next pass', async () => {
    const { adapter, transport, setup, runId, tick } = await oneChipRun();
    const p9 = 'p9' as PhaseKey;
    tick();
    const a = await adapter.logPass({ runId, phaseKey: p9, batch: values(setup, { time: 180 }), readings: [{ slot: 1, values: values(setup, { remaining: 120 }) }, { slot: 2, values: values(setup, { remaining: 100 }) }] });
    tick();
    const b = await adapter.logPass({ runId, phaseKey: p9, batch: [], readings: [{ slot: 1, values: values(setup, { remaining: 90 }) }, { slot: 2, values: values(setup, { remaining: 80 }) }] });
    let pv = await adapter.passView(a.passId);
    expect(pv.readings.map((r) => r.removal)).toEqual([30, 40]);
    expect(pv.avgRemoval).toBe(35);
    expect(pv.edited).toBe(false);
    const row = pv.readings[0]!;
    tick();
    const res = await adapter.correctValues([{ recordId: row.recordId, fieldDefId: row.readingFieldId!, value: 125 }]);
    expect(res.changed).toBe(1);
    expect(res.edits[0]).toMatchObject({ old: 120, new: 125, slot: 1 });
    pv = await adapter.passView(a.passId);
    expect(pv.edited).toBe(true);
    expect(pv.readings[0]).toMatchObject({ value: 125, removal: 25 });
    expect(pv.avgRemoval).toBe(32.5);
    expect(pv.edits).toEqual([expect.objectContaining({ old: 120, new: 125, oldDisplay: '120.0 µm', newDisplay: '125.0 µm' })]);
    const next = await adapter.passView(b.passId);
    expect(next.readings[0]).toMatchObject({ previous: 125, removal: 35 });
    expect(next.edited).toBe(false);
    expect(await count(transport, 'SELECT COUNT(*) AS n FROM value_edits')).toBe(1);
    // a batch value that was never entered can be filled in later, and that is logged too
    const rpm = pv.batch.find((x) => x.field.stableKey === 'rpm')!;
    expect(rpm.value).toBeNull();
    await adapter.correctValues([{ recordId: rpm.recordId, fieldDefId: rpm.field.id, value: 300 }]);
    pv = await adapter.passView(a.passId);
    expect(pv.batch.find((x) => x.field.stableKey === 'rpm')?.value).toBe(300);
    expect(pv.edits[0]).toMatchObject({ old: null, new: 300, slot: null });
    // no change, no log
    expect((await adapter.correctValues([{ recordId: rpm.recordId, fieldDefId: rpm.field.id, value: 300 }])).changed).toBe(0);
  });

  it('removing the last running chip ends the run and frees the fixture', async () => {
    const { adapter, lp, runId, fixtureId } = await oneChipRun();
    const r1 = await adapter.removeChip({ runId, slot: 1, outcome: 'fail', reasonKey: 'split' });
    expect(r1).toMatchObject({ status: 'fail', runEnded: false });
    const r2 = await adapter.removeChip({ runId, slot: 2, outcome: 'stand_by' });
    expect(r2).toMatchObject({ status: 'final', runEnded: true });
    expect((await adapter.mountView(lp)).fixtures.find((f) => f.id === fixtureId)?.busy).toBe(false);
    expect((await adapter.grindPolishView()).runs).toEqual([]);
    expect((await adapter.fixtureRunView(runId)).endedAt).not.toBeNull();
    await expect(adapter.removeChip({ runId, slot: 2, outcome: 'stand_by' })).rejects.toThrow();
  });

  it('grind & polish cards count each slot status', async () => {
    const { adapter, runId } = await oneChipRun();
    await adapter.removeChip({ runId, slot: 2, outcome: 'rework', reasonKey: 'skew_over_tolerance' });
    const gp = await adapter.grindPolishView();
    expect(gp.runs).toHaveLength(1);
    expect(gp.runs[0]).toMatchObject({ fixtureLabel: 'FX-LP-01', counts: { running: 1, standBy: 0, rework: 1, fail: 0 }, passes: 0 });
    expect(gp.runs[0]!.slots.map((s) => s.state)).toEqual(['running', 'rework', 'empty', 'empty', 'empty', 'empty']);
    expect(gp.chipsOnMachine).toBe(1);
  });

  it('unmount moves every running chip to final inspection and ends the run', async () => {
    const { adapter, runId } = await oneChipRun();
    expect(await adapter.unmountRun(runId)).toEqual({ moved: 2, runEnded: true });
    expect((await adapter.finalInspectionView()).waiting).toBe(2);
  });
});
