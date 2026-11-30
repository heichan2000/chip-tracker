// G1 (design/2026-11-28-sync-v1/README.md): every device has a synced label. A laptop's starts as its Windows
// computer name, a phone's as "<operator>'s phone"; Setup › Sync edits it, and every device shows the new one.
import { describe, expect, it } from 'vitest';
import { exchange, world } from './world';

describe('device labels (G1)', () => {
  it('a laptop starts as its computer name, and the other laptops name it so once it has synced', async () => {
    const w = world();
    const A = await w.device('DESK-1');
    const B = await w.device('DESK-2');
    expect((await A.a.syncStatus()).deviceLabel).toBe('DESK-1');
    await A.a.createChipTypeFromTemplate('lpdn2');
    await exchange([A, B]);
    const seen = (await B.a.syncStatus()).devices.map((d) => [d.label, d.me]);
    expect(seen).toEqual([
      ['DESK-1', false],
      ['DESK-2', true],
    ]);
  });

  it('a new label syncs: the other laptops show it after the next exchange', async () => {
    const w = world();
    const A = await w.device('DESK-1');
    const B = await w.device('DESK-2');
    await exchange([A, B]);
    await A.a.setDeviceLabel('  Grinder   bench ');
    expect((await A.a.syncStatus()).deviceLabel).toBe('Grinder bench');
    await exchange([A, B]);
    expect((await B.a.syncStatus()).devices.find((d) => d.id === A.id)?.label).toBe('Grinder bench');
    await expect(A.a.setDeviceLabel('   ')).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it("a phone starts as the operator's phone and keeps that label in the files it exports", async () => {
    const w = world();
    const P = await w.device('Jin', { noFolder: true, kind: 'phone' });
    const L = await w.device('DESK-1');
    expect((await P.a.syncStatus()).deviceLabel).toBe("Jin's phone");
    let bytes: Uint8Array = new Uint8Array();
    await P.a.exportSyncFile({ save: async (_n, b) => ((bytes = b), true) });
    await L.a.importSyncFile(bytes);
    expect((await L.a.syncStatus()).devices.find((d) => d.id === P.id)?.label).toBe("Jin's phone");
  });

  it('two devices with one label add the first four characters of their ids', async () => {
    const w = world();
    const A = await w.device('LAPTOP-7');
    const B = await w.device('LAPTOP-7', { id: 'b2c3d4e5-0000-4000-8000-000000000002' });
    await exchange([A, B]);
    expect((await A.a.syncStatus()).devices.map((d) => d.label).sort()).toEqual([`LAPTOP-7 · ${A.id.slice(0, 4)}`, 'LAPTOP-7 · b2c3']);
  });
});
