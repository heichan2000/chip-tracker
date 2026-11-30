import { describe, expect, it } from 'vitest';
import { ids } from './identity';
import { freshAdapter, values } from './test-helpers';
import type { PhaseKey } from './types';

describe('setup versions', () => {
  async function withOneChip() {
    const h = await freshAdapter();
    const lp = await h.adapter.createChipTypeFromTemplate('lpdn2');
    const v1 = await h.adapter.getSetup(lp);
    const r = await h.adapter.checkIn({ chipTypeId: lp, chipCode: 'OLD-1', result: 'accept', values: values(v1, { above_square: 150, ci_notes: 'first' }) });
    return { ...h, lp, v1, oldChip: r.chipId };
  }

  it('adding a field makes a new version; chips logged before show it blank', async () => {
    const { adapter, lp, oldChip } = await withOneChip();
    const saved = await adapter.saveSetup(lp, [{ kind: 'add_field', field: { label: 'Bow', type: 'number', unit: 'µm', scope: 'step', stepRole: 'check_in' } }]);
    expect(saved.version).toBe(2);
    const v2 = await adapter.getSetup(lp);
    expect(v2.version).toBe(2);
    const bow = v2.fields.find((f) => f.label === 'Bow')!;
    expect(bow).toMatchObject({ stableKey: 'bow', unit: 'µm', scope: 'step', stepRole: 'check_in', hidden: false });
    expect((await adapter.getSetup(lp, 1)).fields.some((f) => f.label === 'Bow')).toBe(false);

    const old = await adapter.chipDetail(oldChip);
    expect(old.setupVersion).toBe(1);
    const ci = old.steps.find((s) => s.role === 'check_in')!;
    expect(ci.values.find((v) => v.field.stableKey === 'bow')).toMatchObject({ value: null, display: '—' });
    expect(ci.values.find((v) => v.field.stableKey === 'above_square')?.value).toBe(150);

    const r = await adapter.checkIn({ chipTypeId: lp, chipCode: 'NEW-1', result: 'accept', values: values(v2, { above_square: 140, bow: 3.5 }) });
    const fresh = await adapter.chipDetail(r.chipId);
    expect(fresh.setupVersion).toBe(2);
    expect(fresh.steps.find((s) => s.role === 'check_in')!.values.find((v) => v.field.stableKey === 'bow')?.value).toBe(3.5);
  });

  it('new LPDN2 and Iceman setups log no thickness and no checks at Check-In', async () => {
    const { adapter } = await freshAdapter();
    for (const key of ['lpdn2', 'iceman']) {
      const id = await adapter.createChipTypeFromTemplate(key);
      const ci = await adapter.checkInView(id);
      expect(ci.fields.map((f) => f.label)).toEqual(['Above square', 'Photo', 'Notes']);
    }
  });

  it("hiding fields on a phone set up from the old template: new version, old chips keep their values and export them", async () => {
    const { adapter, lp } = await withOneChip();
    // Jin's phone: LPDN2 was created when the template still had Thickness and checks at Check-In.
    await adapter.saveSetup(lp, [
      { kind: 'add_field', field: { label: 'Thickness', type: 'number', unit: 'µm', scope: 'step', stepRole: 'check_in', role: 'input' } },
      { kind: 'add_field', field: { label: 'Cracks', type: 'passfail', scope: 'step', stepRole: 'check_in', role: 'outcome' } },
    ]);
    const old = await adapter.getSetup(lp);
    const r = await adapter.checkIn({ chipTypeId: lp, chipCode: 'OLD-2', result: 'accept', values: values(old, { above_square: 151, thickness: 500, cracks: 'pass' }) });

    const saved = await adapter.saveSetup(lp, [
      { kind: 'update_field', stableKey: 'thickness', patch: { hidden: true } },
      { kind: 'update_field', stableKey: 'cracks', patch: { hidden: true } },
      { kind: 'update_field', stableKey: 'above_square', patch: { label: 'Height above square' } },
    ]);
    expect(saved.version).toBe(old.version + 1);
    const now = await adapter.getSetup(lp);
    expect(now.fields.filter((f) => f.hidden).map((f) => f.stableKey).sort()).toEqual(['cracks', 'thickness']);
    expect((await adapter.checkInView(lp)).fields.map((f) => f.stableKey)).toEqual(['above_square', 'ci_photo', 'ci_notes']);

    const vals = (await adapter.chipDetail(r.chipId)).steps.find((s) => s.role === 'check_in')!.values;
    expect(vals.find((v) => v.field.stableKey === 'thickness')?.value).toBe(500);
    expect(vals.find((v) => v.field.stableKey === 'cracks')?.value).toBe('pass');
    expect(vals.find((v) => v.field.stableKey === 'above_square')).toMatchObject({ value: 151, field: { label: 'Height above square' } });

    const sheet = (await adapter.buildExportSheets()).find((s) => s.name === 'LPDN2')!;
    const head = sheet.rows[0]!;
    const row = sheet.rows.find((x) => x[head.indexOf('Chip ID')] === 'OLD-2')!;
    expect(row[head.indexOf('Check-In · Thickness (µm)')]).toBe(500);
    expect(row[head.indexOf('Check-In · Cracks')]).toBe('OK');
    expect(row[head.indexOf('Check-In · Height above square (µm)')]).toBe(151);

    await adapter.saveSetup(lp, [{ kind: 'update_field', stableKey: 'thickness', patch: { hidden: false } }]);
    expect((await adapter.checkInView(lp)).fields.map((f) => f.stableKey)).toContain('thickness');
  });

  it('phase mode is a setup choice: switching 0.5 µm to batch makes a new version', async () => {
    const { adapter, lp } = await withOneChip();
    expect((await adapter.getSetup(lp)).steps.find((s) => s.role === 'run')!.phases.find((p) => p.key === 'p05')?.oneAtATime).toBe(true);
    await adapter.saveSetup(lp, [{ kind: 'set_phase_mode', phaseKey: 'p05' as PhaseKey, oneAtATime: false }]);
    const v2 = await adapter.getSetup(lp);
    expect(v2.version).toBe(2);
    expect(v2.steps.find((s) => s.role === 'run')!.phases.find((p) => p.key === 'p05')?.oneAtATime).toBe(false);
  });

  it('a new choice field gets its own list; added reasons keep stable keys', async () => {
    const { adapter, lp } = await withOneChip();
    await adapter.saveSetup(lp, [{ kind: 'add_field', field: { label: 'Defect seen', type: 'choice', scope: 'pass_slot', stepRole: 'run', options: ['Chipping', 'Scratch'] } }]);
    const v2 = await adapter.getSetup(lp);
    // A typed item's key is its id, which comes from its label (design section 3): stable on every device.
    const defect = v2.fields.find((f) => f.label === 'Defect seen')!;
    expect(defect.options.map((o) => o.key)).toEqual([ids.choiceItem(defect.choiceListId!, 'Chipping'), ids.choiceItem(defect.choiceListId!, 'Scratch')]);
    const fails = v2.choiceLists.find((l) => l.purpose === 'fail_reason')!;
    const key = await adapter.addChoiceItem(fails.id, 'Edge burn');
    expect(key).toBe(ids.choiceItem(fails.id, 'Edge burn'));
    expect(await adapter.addChoiceItem(fails.id, 'edge  burn')).toBe(key);
    expect((await adapter.getSetup(lp)).choiceLists.find((l) => l.id === fails.id)!.items.map((i) => i.label)).toContain('Edge burn');
  });

  it('refuses a second field with the same binding', async () => {
    const { adapter, lp } = await withOneChip();
    await expect(adapter.saveSetup(lp, [{ kind: 'add_field', field: { label: 'Other start', type: 'number', scope: 'step', stepRole: 'check_in', binding: 'start_um' } }])).rejects.toMatchObject({ code: 'invalid_input' });
    expect((await adapter.getSetup(lp)).version).toBe(1);
  });

  it('creates Iceman from its template next to LPDN2, sharing materials and the film tool type', async () => {
    const { adapter, lp } = await withOneChip();
    const ice = await adapter.createChipTypeFromTemplate('iceman');
    const s = await adapter.getSetup(ice);
    expect(s.fixtures.map((f) => [f.label, f.slots])).toEqual([
      ['FX-ICE-01', 16],
      ['FX-ICE-02', 16],
    ]);
    expect(s.steps.find((x) => x.role === 'run')!.phases.every((p) => !p.oneAtATime)).toBe(true);
    expect((await adapter.listChipTypes()).map((c) => c.name)).toEqual(['LPDN2', 'Iceman']);
    expect((await adapter.toolsView()).toolTypes).toHaveLength(1);
    await expect(adapter.createChipTypeFromTemplate('lpdn2')).rejects.toMatchObject({ code: 'duplicate' });
    expect((await adapter.getSetup(lp)).materials.map((m) => m.name)).toEqual(['Glass', 'Silicon']);
  });
});
