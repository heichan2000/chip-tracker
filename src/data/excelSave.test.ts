// The Excel file this laptop keeps (Jin, 2026-11-29): one workbook, replaced each time, by hand or at the end
// of the day. Times are local; vitest runs in America/Los_Angeles.
import { describe, expect, it } from 'vitest';
import type { XlsxSheet } from '../platform/native';
import { adapterInternals, createDataAdapter } from './adapter';
import { isExcelDue, type ExcelSave } from './excelSave';
import { createSqlJsTransport } from './sqljs-transport';
import { testNative } from './test-helpers';

const local = (day: number, time: string) => new Date(`2026-12-${String(day).padStart(2, '0')}T${time}:00`);
const iso = (day: number, time: string) => local(day, time).toISOString();
const on = (p: Partial<ExcelSave> = {}): ExcelSave => ({ auto: true, at: '17:00', autoSince: iso(1, '09:00'), savedAt: null, error: null, ...p });

describe('isExcelDue', () => {
  it('runs once at the set time, and again the next day', () => {
    expect(isExcelDue(on(), local(1, '16:59'))).toBe(false);
    expect(isExcelDue(on(), local(1, '17:00'))).toBe(true);
    expect(isExcelDue(on({ savedAt: iso(1, '17:00') }), local(1, '23:59'))).toBe(false);
    expect(isExcelDue(on({ savedAt: iso(1, '17:00') }), local(2, '16:59'))).toBe(false);
    expect(isExcelDue(on({ savedAt: iso(1, '17:00') }), local(2, '17:00'))).toBe(true);
  });

  it('a manual save earlier that day does not replace the end-of-day one', () => {
    expect(isExcelDue(on({ savedAt: iso(1, '15:00') }), local(1, '17:01'))).toBe(true);
  });

  it('closed or asleep at the set time: runs when the app is next open, even the next morning', () => {
    expect(isExcelDue(on({ savedAt: iso(1, '17:00') }), local(3, '08:00'))).toBe(true);
    expect(isExcelDue(on({ savedAt: iso(3, '08:00') }), local(3, '08:05'))).toBe(false);
  });

  it('never runs while off, and turning it on does not run for a time already past', () => {
    expect(isExcelDue(on({ auto: false }), local(1, '18:00'))).toBe(false);
    expect(isExcelDue(on({ autoSince: iso(1, '18:00') }), local(1, '18:01'))).toBe(false);
    expect(isExcelDue(on({ autoSince: iso(1, '18:00') }), local(2, '17:00'))).toBe(true);
  });

  it('after a failure it stays due, and tries again every 5 minutes', () => {
    const failed = on({ error: { at: iso(1, '17:00'), message: 'open in Excel' } });
    expect(isExcelDue(failed, local(1, '17:04'))).toBe(false);
    expect(isExcelDue(failed, local(1, '17:05'))).toBe(true);
    expect(isExcelDue(failed, local(2, '08:00'))).toBe(true);
  });

  it('times stamped by a clock that was ahead never block it', () => {
    expect(isExcelDue(on({ savedAt: iso(20, '17:00') }), local(1, '17:00'))).toBe(true);
    expect(isExcelDue(on({ autoSince: iso(20, '09:00') }), local(1, '17:00'))).toBe(true);
    expect(isExcelDue(on({ error: { at: iso(20, '17:00'), message: 'x' } }), local(1, '17:00'))).toBe(true);
  });
});

describe('the Excel file', () => {
  async function laptop() {
    const transport = await createSqlJsTransport();
    const saved: XlsxSheet[][] = [];
    const state = { now: local(1, '09:00'), fail: null as string | null };
    const native = {
      ...testNative({ device: 'laptop', name: 'MAIN' }),
      workbookAvailable: true,
      async saveWorkbook(sheets: XlsxSheet[]) {
        if (state.fail) throw new Error(state.fail);
        saved.push(sheets);
      },
    };
    const open = () => createDataAdapter({ transport, native, now: () => state.now });
    const a = await open();
    await adapterInternals(a).setOperator(await adapterInternals(a).addOperator('Mina'));
    return { a, open, saved, state, transport };
  }

  it('is off, at 5:00 PM, until someone turns it on, and the choice survives a restart', async () => {
    const L = await laptop();
    expect(await L.a.excelSave()).toEqual({ auto: false, at: '17:00', autoSince: null, savedAt: null, error: null });
    await L.a.setExcelSave({ auto: true, at: '16:30' });
    expect(await (await L.open()).excelSave()).toEqual({ auto: true, at: '16:30', autoSince: iso(1, '09:00'), savedAt: null, error: null });
  });

  it('changing the time keeps when it was turned on; a time that is not HH:MM is refused', async () => {
    const L = await laptop();
    await L.a.setExcelSave({ auto: true });
    L.state.now = local(2, '09:00');
    expect((await L.a.setExcelSave({ at: '18:00' })).autoSince).toBe(iso(1, '09:00'));
    for (const bad of ['', '25:00', '5pm', '17:60']) await expect(L.a.setExcelSave({ at: bad })).rejects.toMatchObject({ code: 'invalid_input' });
    expect((await L.a.excelSave()).at).toBe('18:00');
  });

  it('each save holds every chip, pass or fail, and puts nothing in the sync outbox', async () => {
    const L = await laptop();
    const outbox = async () => Number((await L.transport.query('SELECT COUNT(*) AS n FROM sync_outbox'))[0]!['n']);
    const lp = await L.a.createChipTypeFromTemplate('lpdn2');
    await L.a.checkIn({ chipTypeId: lp, chipCode: 'X-1', result: 'accept', values: [] });
    const before = await outbox();
    expect((await L.a.saveExcel()).savedAt).toBe(iso(1, '09:00'));
    expect(await outbox()).toBe(before);
    const reasons = (await L.a.getSetup(lp)).choiceLists.find((l) => l.purpose === 'reject_reason')!;
    await L.a.checkIn({ chipTypeId: lp, chipCode: 'X-2', result: 'reject', rejectReasonKey: await L.a.addChoiceItem(reasons.id, 'Crack'), values: [] });
    await L.a.saveExcel();
    const codes = L.saved.map((sheets) => sheets.find((s) => s.name === 'LPDN2')!.rows.slice(1).map((r) => r[0]).sort());
    expect(codes).toEqual([['X-1'], ['X-1', 'X-2']]);
  });

  it('a failed save keeps the last good time and says why; the next good save clears it', async () => {
    const L = await laptop();
    await L.a.saveExcel();
    L.state.now = local(1, '17:00');
    L.state.fail = 'Close the file in Excel.';
    expect(await L.a.saveExcel()).toMatchObject({ savedAt: iso(1, '09:00'), error: { at: iso(1, '17:00'), message: 'Close the file in Excel.' } });
    L.state.fail = null;
    L.state.now = local(1, '17:05');
    expect(await L.a.saveExcel()).toMatchObject({ savedAt: iso(1, '17:05'), error: null });
  });
});
