// What Sync status tells the phone's Settings (design/2026-11-28-sync-v1, board 24): the last export and the rows since.
import { describe, expect, it } from 'vitest';
import { world } from './world';

describe('the phone export (G3)', () => {
  it('last export is when a file was saved; a cancelled export moves nothing', async () => {
    const w = world('2026-12-07T08:00:00Z');
    const P = await w.device('Jin', { kind: 'phone' });
    expect(await P.a.syncStatus()).toMatchObject({ lastExportAt: null, exportedTo: 0 });
    await P.a.createChipTypeFromTemplate('lpdn2');
    await P.a.exportSyncFile({ save: async () => false });
    expect(await P.a.syncStatus()).toMatchObject({ lastExportAt: null, exportedTo: 0 });
    w.clock.tick(15);
    await P.a.exportSyncFile({ save: async () => true });
    const s = await P.a.syncStatus();
    expect(s.lastExportAt).toBe('2026-12-07T08:15:00.000Z');
    expect(s.exportedTo).toBe(s.outbox);
  });
});
