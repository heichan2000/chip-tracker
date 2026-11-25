import { describe, expect, it } from 'vitest';
import { freshAdapter } from './test-helpers';

describe('reject reason typed at Check-In', () => {
  it('new setups start with no preset reject reasons', async () => {
    const { adapter } = await freshAdapter();
    for (const key of ['lpdn2', 'iceman']) {
      const ci = await adapter.checkInView(await adapter.createChipTypeFromTemplate(key));
      expect(ci.rejectReasonListId).not.toBeNull();
      expect(ci.rejectReasons).toEqual([]);
    }
  });

  it('the typed words become one reject reason, reused for the same words, and show in the session, chip detail and export', async () => {
    const { adapter, tick } = await freshAdapter();
    const lp = await adapter.createChipTypeFromTemplate('lpdn2');
    const list = (await adapter.checkInView(lp)).rejectReasonListId!;

    const key = await adapter.addChoiceItem(list, '  Edge chip near pad ');
    const a = await adapter.checkIn({ chipTypeId: lp, chipCode: 'R-1', result: 'reject', rejectReasonKey: key, values: [] });
    tick();
    expect(await adapter.addChoiceItem(list, 'edge chip near pad')).toBe(key);
    await adapter.checkIn({ chipTypeId: lp, chipCode: 'R-2', result: 'reject', rejectReasonKey: key, values: [] });

    const ci = await adapter.checkInView(lp);
    expect(ci.rejectReasons.map((r) => r.label)).toEqual(['Edge chip near pad']);
    expect(ci.session.map((r) => [r.chipCode, r.reasonLabel])).toEqual([
      ['R-2', 'Edge chip near pad'],
      ['R-1', 'Edge chip near pad'],
    ]);

    const detail = await adapter.chipDetail(a.chipId);
    expect(detail.now).toBe('Rejected at Check-In · Edge chip near pad');

    const sheet = (await adapter.buildExportSheets()).find((s) => s.name === 'LPDN2')!;
    const head = sheet.rows[0]!;
    const row = sheet.rows.find((r) => r[head.indexOf('Chip ID')] === 'R-1')!;
    expect(row[head.indexOf('Status')]).toBe('rejected');
    expect(row[head.indexOf('Reason')]).toBe('Edge chip near pad');
  });
});
