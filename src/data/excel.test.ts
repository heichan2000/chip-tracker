import { describe, expect, it } from 'vitest';
import { parseExpectedCells } from './commands';
import { freshAdapter, values } from './test-helpers';
import type { ChipId, PhaseKey } from './types';

describe('expected list import', () => {
  it('finds the chip ID column by header, any case and spacing', () => {
    expect(parseExpectedCells([['Lot', 'CHIP_ID'], ['x', 'A-1'], ['y', 'A-2']])).toEqual({ column: 1, headerMatched: true, codes: ['A-1', 'A-2'], blanks: 0 });
    expect(parseExpectedCells([['Barcode'], ['A-1']]).column).toBe(0);
    expect(parseExpectedCells([['note', 'chip'], ['n', 'A-1']]).column).toBe(1);
  });

  it('falls back to the first column and keeps every row when no header matches', () => {
    expect(parseExpectedCells([['A-1'], ['  A-2  '], [''], [12345]])).toEqual({ column: 0, headerMatched: false, codes: ['A-1', 'A-2', '12345'], blanks: 1 });
  });

  it('skips codes already known and duplicates in the file', async () => {
    const { adapter } = await freshAdapter();
    const lp = await adapter.createChipTypeFromTemplate('lpdn2');
    await adapter.checkIn({ chipTypeId: lp, chipCode: 'A-1', result: 'accept', values: [] });
    const r = await adapter.importExpectedList(lp, [['id'], ['A-1'], ['A-2'], ['a-2'], [null]], 'list');
    expect(r).toMatchObject({ imported: 1, skippedDuplicate: 2, skippedBlank: 1, codes: ['A-2'] });
    expect((await adapter.chips({ group: 'in_progress' })).rows.find((x) => x.chipCode === 'A-2')?.badge.label).toBe('EXPECTED');
  });
});

describe('Excel export', () => {
  it('one sheet per chip type plus passes, events, edits, raw values and field definitions; µm stays lowercase', async () => {
    const { adapter, tick } = await freshAdapter();
    const lp = await adapter.createChipTypeFromTemplate('lpdn2');
    await adapter.createChipTypeFromTemplate('iceman');
    const s = await adapter.getSetup(lp);
    const film = await adapter.addTool({ toolTypeKey: 'film', label: 'F9-001', phaseKey: 'p9' as PhaseKey });
    await adapter.checkIn({ chipTypeId: lp, chipCode: 'E-1', result: 'accept', values: values(s, { above_square: 150 }) });
    const mv = await adapter.mountView(lp);
    tick();
    const { runId } = await adapter.startRun({ fixtureId: mv.fixtures[0]!.id, slots: [mv.waiting[0]!.chipId, null, null, null, null, null] });
    tick();
    await adapter.logPass({ runId, phaseKey: 'p9' as PhaseKey, batch: values(s, { film, time: 180, machine_setting: 'setting_a' }), readings: [{ slot: 1, values: values(s, { remaining: 120.5 }) }] });

    const sheets = await adapter.buildExportSheets();
    expect(sheets.map((x) => x.name)).toEqual(['LPDN2', 'LPDN2 passes', 'Iceman', 'Iceman passes', 'Events', 'Edits', 'Raw values', 'Field definitions']);
    const chip = sheets[0]!;
    expect(chip.rows[0]).toEqual(expect.arrayContaining(['Chip ID', 'Check-In · Above square (µm)', 'Final inspection · Final thickness (µm)', 'µm left to square (µm) · latest']));
    const row = chip.rows[1]!;
    const col = (h: string) => row[chip.rows[0]!.indexOf(h)];
    expect(col('Chip ID')).toBe('E-1');
    expect(col('Check-In · Above square (µm)')).toBe(150);
    expect(col('Check-In · Notes')).toBeNull();
    expect(col('µm left to square (µm) · latest')).toBe(120.5);

    const passes = sheets[1]!;
    const prow = passes.rows[1]!;
    const pcol = (h: string) => prow[passes.rows[0]!.indexOf(h)];
    expect(pcol('Film used')).toBe('F9-001');
    expect(pcol('Machine setting')).toBe('Setting A');
    expect(pcol('Removed this pass (µm)')).toBeCloseTo(29.5, 5);
    expect(pcol('RPM (rpm)')).toBeNull();

    for (const sh of sheets) for (const h of sh.rows[0]!) expect(String(h)).not.toMatch(/MM|ΜM/);
    const raw = sheets.find((x) => x.name === 'Raw values')!;
    expect(raw.rows.filter((r) => r[6] === 'remaining')).toHaveLength(1);
    const defs = sheets.find((x) => x.name === 'Field definitions')!;
    expect(defs.rows.some((r) => r[2] === 'remaining' && r[11] === 'remaining_um')).toBe(true);
  });
});

describe('settings', () => {
  it('reads defaults and keeps changes in app_meta', async () => {
    const { adapter } = await freshAdapter();
    expect(await adapter.getSettings()).toEqual({ motion: true, vibrate: true, checkOutNowDefault: false, snapshotOnClose: true, cameraFallback: true });
    expect(await adapter.updateSettings({ motion: false, checkOutNowDefault: true })).toMatchObject({ motion: false, checkOutNowDefault: true, vibrate: true });
    expect((await adapter.finalInspectionView()).checkOutNowDefault).toBe(true);
  });
});

describe('scan', () => {
  it('finds a chip by code in any case, with its next action; unknown codes are not found', async () => {
    const { adapter } = await freshAdapter();
    const lp = await adapter.createChipTypeFromTemplate('lpdn2');
    await adapter.checkIn({ chipTypeId: lp, chipCode: 'LPDN2-0100', result: 'accept', values: [] });
    expect(await adapter.scanLookup(' lpdn2-0100 ')).toMatchObject({ found: true, chipCode: 'LPDN2-0100', badge: { label: 'WAITING' }, nextAction: { kind: 'mount' } });
    expect(await adapter.scanLookup('NOPE')).toEqual({ found: false, code: 'NOPE' });
  });
});

describe('Excel export doubles as a backup', () => {
  async function workedDay() {
    const h = await freshAdapter();
    const { adapter, tick } = h;
    const lp = await adapter.createChipTypeFromTemplate('lpdn2');
    const s = await adapter.getSetup(lp);
    const ci = await adapter.checkInView(lp);
    const crack = await adapter.addChoiceItem(ci.rejectReasonListId!, 'Crack');
    await adapter.checkIn({ chipTypeId: lp, chipCode: 'X-REJ', result: 'reject', rejectReasonKey: crack, values: [] });
    const ids: Record<string, ChipId> = {};
    for (const code of ['X-A', 'X-B', 'X-C']) {
      tick();
      ids[code] = (await adapter.checkIn({ chipTypeId: lp, chipCode: code, result: 'accept', values: values(s, { above_square: 150 }) })).chipId;
    }
    const mv = await adapter.mountView(lp);
    tick();
    const { runId } = await adapter.startRun({ fixtureId: mv.fixtures[0]!.id, slots: [ids['X-A']!, ids['X-B']!, ids['X-C']!, null, null, null] });
    tick();
    const pass = await adapter.logPass({
      runId,
      phaseKey: 'p9' as PhaseKey,
      batch: values(s, { time: 180 }),
      readings: [1, 2, 3].map((slot, i) => ({ slot, values: values(s, { remaining: 120 - i * 10 }) })),
    });
    tick();
    const slot2 = (await adapter.passView(pass.passId)).readings.find((r) => r.slot === 2)!;
    await adapter.correctValues([{ recordId: slot2.recordId, fieldDefId: slot2.readingFieldId!, value: 112 }]);
    tick();
    await adapter.removeChip({ runId, slot: 3, outcome: 'rework', reasonKey: 'skew_over_tolerance' });
    tick();
    await adapter.unmountRun(runId);
    tick();
    await adapter.finalInspection({ chipId: ids['X-A']!, result: 'pass', values: [] });
    await adapter.finalInspection({ chipId: ids['X-B']!, result: 'fail', reasonKey: 'heavy_damage', values: [] });
    const sheets = await adapter.buildExportSheets();
    const table = (name: string) => {
      const sh = sheets.find((x) => x.name === name);
      if (!sh) throw new Error(`no sheet ${name}`);
      const head = sh.rows[0]!.map(String);
      return sh.rows.slice(1).map((r) => Object.fromEntries(head.map((k, i) => [k, r[i]])));
    };
    return { ...h, table };
  }

  it('the chip sheet carries the current reason and the Final inspection result', async () => {
    const { table } = await workedDay();
    const chips = Object.fromEntries(table('LPDN2').map((r) => [r['Chip ID'], r]));
    expect(chips['X-REJ']).toMatchObject({ Status: 'rejected', Reason: 'Crack', 'Final result': null });
    expect(chips['X-A']).toMatchObject({ Status: 'check_out', Reason: null, 'Final result': 'Pass' });
    expect(chips['X-B']).toMatchObject({ Status: 'fail', Reason: 'Heavy damage', 'Final result': 'Fail' });
    expect(chips['X-C']).toMatchObject({ Status: 'waiting_mount', Reason: 'Skew over tolerance', 'Final result': null, 'Rework count': 1 });
  });

  it('an Events sheet holds every status change with its reason, run, fixture and slot', async () => {
    const { table, transport } = await workedDay();
    const events = table('Events');
    expect(events).toHaveLength(Number((await transport.query('SELECT COUNT(*) AS n FROM chip_events'))[0]!['n']));
    expect(events.find((e) => e['Chip ID'] === 'X-REJ')).toMatchObject({ Event: 'reject', From: null, To: 'rejected', Reason: 'Crack', Fixture: null });
    expect(events.find((e) => e['Chip ID'] === 'X-C' && e['Event'] === 'remove_rework')).toMatchObject({ From: 'on_fixture', To: 'waiting_mount', Reason: 'Skew over tolerance', Fixture: 'FX-LP-01', Slot: 3, Pass: 1 });
    expect(events.find((e) => e['Chip ID'] === 'X-B' && e['Event'] === 'final_fail')).toMatchObject({ To: 'fail', Reason: 'Heavy damage' });
    expect(events.filter((e) => e['Chip ID'] === 'X-A').map((e) => e['Event'])).toEqual(['accept', 'mount', 'unmount', 'final_pass']);
    for (const e of events) expect(typeof e['When']).toBe('string');
  });

  it('an Edits sheet holds every correction, and only the edited reading is marked on the passes sheet', async () => {
    const { table } = await workedDay();
    expect(table('Edits')).toEqual([expect.objectContaining({ 'Chip ID': 'X-B', Record: 'FX-LP-01 · pass 1 · slot 2', Field: 'µm left to square', Old: 110, New: 112 })]);
    expect(table('LPDN2 passes').map((r) => [r['Slot'], r['Edited']])).toEqual([
      [1, null],
      [2, 'µm left to square'],
      [3, null],
    ]);
  });
});
