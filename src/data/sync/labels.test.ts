// G1 (design/2026-11-28-sync-v1/README.md): every device has a synced label. A laptop's is its Windows computer
// name, a phone's "<operator>'s phone". Records and cards name the device they were logged on by it.
import { describe, expect, it } from 'vitest';
import { exchange, world } from './world';

describe('device labels (G1)', () => {
  it('a laptop starts as its computer name', async () => {
    const w = world();
    const A = await w.device('DESK-1');
    expect((await A.a.syncStatus()).deviceLabel).toBe('DESK-1');
  });

  it("a phone starts as the operator's phone, and the laptop names its rows so after an import", async () => {
    const w = world();
    const P = await w.device('Jin', { kind: 'phone' });
    const L = await w.device('DESK-1');
    expect((await P.a.syncStatus()).deviceLabel).toBe("Jin's phone");
    let bytes: Uint8Array = new Uint8Array();
    await P.a.exportSyncFile({ save: async (_n, b) => ((bytes = b), true) });
    expect((await L.a.importSyncFile(bytes)).device).toBe("Jin's phone");
  });

  it('two devices with one label add the first four characters of their ids', async () => {
    const w = world();
    const A = await w.device('LAPTOP-7');
    const B = await w.device('LAPTOP-7', { id: 'b2c3d4e5-0000-4000-8000-000000000002' });
    await A.a.createChipTypeFromTemplate('lpdn2');
    await exchange([A, B]);
    let bytes: Uint8Array = new Uint8Array();
    await B.a.exportSyncFile({ save: async (_n, b) => ((bytes = b), true) });
    expect((await A.a.importSyncFile(bytes)).device).toBe('LAPTOP-7 · b2c3');
  });
});
