import { beforeAll, describe, expect, it } from 'vitest';
import { seedSampleData } from './sample';
import { freshAdapter } from './test-helpers';
import type { ChipTypeId, DataAdapter, StepRole } from './types';

describe('sample data', () => {
  let adapter: DataAdapter;
  let lp: ChipTypeId;
  let ice: ChipTypeId;

  beforeAll(async () => {
    const h = await freshAdapter('2026-11-23T10:30:00Z');
    adapter = h.adapter;
    await seedSampleData(adapter);
    const types = await adapter.listChipTypes();
    lp = types.find((t) => t.name === 'LPDN2')!.id;
    ice = types.find((t) => t.name === 'Iceman')!.id;
  }, 60_000);

  it('has 83 chips: 51 LPDN2 and 32 Iceman', async () => {
    expect((await adapter.chips()).total).toBe(83);
    expect((await adapter.chips({ chipTypeId: lp })).total).toBe(51);
    expect((await adapter.chips({ chipTypeId: ice })).total).toBe(32);
  });

  it('pass rate by recipe is 56% / 67% / 75%', async () => {
    const an = await adapter.analyze(lp);
    expect(an.passRate.map((r) => [r.recipe.label, r.rate, r.n])).toEqual([
      ['v1', 56, 18],
      ['v2', 67, 12],
      ['v3', 75, 8],
    ]);
  });

  it('has 19 LPDN2 fail events with the known Pareto', async () => {
    const an = await adapter.analyze(lp);
    expect(an.failEvents).toBe(19);
    expect(an.pareto.map((p) => [p.label, p.count])).toEqual([
      ['Skew over tolerance', 9],
      ['Past polish square', 5],
      ['Split', 3],
      ['Heavy damage', 2],
    ]);
    expect(an.pareto[an.pareto.length - 1]!.cumulative).toBe(100);
  });

  it('film usage comes from logged passes', async () => {
    const tools = await adapter.toolsView();
    const uses = Object.fromEntries(tools.tools.map((t) => [t.label, t.uses]));
    expect(uses).toEqual({ 'F9-007': 24, 'F9-006': 16, 'F3-004': 18, 'F05-002': 16 });
    expect(tools.tools.find((t) => t.label === 'F9-006')?.retiredAt).toMatch(/^2026-11-17/);
    expect(tools.filmGroups.map((g) => [g.label, g.tools.length])).toEqual([
      ['9 µm', 2],
      ['6 µm', 0],
      ['3 µm', 1],
      ['0.5 µm', 1],
    ]);
  });

  it('home matches the design: 5 · 1 · 18 · 2 · 2, two failed chips, two fixtures, two near a switch', async () => {
    const home = await adapter.home();
    expect(Object.fromEntries(home.steps.map((s) => [s.role, s.count])) as Record<StepRole, number>).toEqual({ check_in: 5, mount: 1, run: 18, final: 2, check_out: 2 });
    expect(home.failedForRework).toBe(2);
    expect(home.fixturesRunning).toBe(2);
    expect(home.nearSwitch).toBe(2);
  });

  it('grind & polish cards match: FX-LP-01 pass 4 on 9 µm, FX-ICE-02 pass 8 on 0.5 µm', async () => {
    const gp = await adapter.grindPolishView();
    const byFx = Object.fromEntries(gp.runs.map((r) => [r.fixtureLabel, r]));
    expect(byFx['FX-LP-01']).toMatchObject({ passes: 4, phase: { label: '9 µm' }, recipe: { label: 'v3' }, counts: { running: 4, standBy: 0, rework: 1, fail: 1 }, nearSwitch: 2 });
    expect(byFx['FX-ICE-02']).toMatchObject({ passes: 8, phase: { label: '0.5 µm', isPolish: true }, counts: { running: 14, standBy: 2, rework: 0, fail: 0 } });
    const run = await adapter.fixtureRunView(byFx['FX-LP-01']!.runId);
    expect(run.slots.map((s) => s.last)).toEqual([41.8, 84, 37.2, 61.5, 52.7, 29.4]);
    expect(run.nearSlots).toEqual([3, 6]);
    expect(run.passes[0]!.batch.find((b) => b.field.stableKey === 'film')?.display).toBe('F9-007');
  });

  it('check-in shows 7 of 12 expected with LPDN2-0048 next', async () => {
    const ci = await adapter.checkInView(lp);
    expect(ci.progress).toEqual({ done: 7, total: 12 });
    expect(ci.current?.chipCode).toBe('LPDN2-0048');
  });

  it('chip detail of the reworked LPDN2-0045 shows the run with its passes', async () => {
    const r = await adapter.scanLookup('LPDN2-0045');
    if (!r.found) throw new Error('missing');
    const d = await adapter.chipDetail(r.chipId);
    expect(d.badge.label).toBe('REWORK ×1');
    expect(d.start?.value).toBe(141.8);
    expect(d.latest?.value).toBe(52.7);
    const mount = d.timeline.find((t) => t.kind === 'mounted')!;
    expect(mount.text).toBe('Mounted on FX-LP-01 · slot 5 · recipe v3');
    expect(mount.passes?.map((p) => p.value)).toEqual([119.5, 97.3, 75, 52.7]);
    expect(d.timeline[d.timeline.length - 1]).toMatchObject({ kind: 'rework', tone: 'rework', text: 'Removed after pass 4 · REWORK · skew over tolerance' });
  });

  it('mount lists rework chips first', async () => {
    const mv = await adapter.mountView(lp);
    expect(mv.waiting.map((w) => [w.chipCode, w.reworkCount])).toEqual([
      ['LPDN2-0039', 1],
      ['LPDN2-0045', 1],
      ['LPDN2-0047', 0],
    ]);
    expect(mv.fixtures.map((f) => [f.label, f.busy])).toEqual([
      ['FX-LP-01', true],
      ['FX-LP-02', false],
    ]);
  });
});
