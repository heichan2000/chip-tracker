// What Sync status tells the screens (design/2026-11-28-sync-v1, boards 13, 14, 23, 24): the Box folder
// picked on this device (G2), the last publish, merge and export (G3), and every device read here (G4).
import { describe, expect, it } from 'vitest';
import { createDataAdapter } from '../adapter';
import { createSqlJsTransport } from '../sqljs-transport';
import { testNative } from '../test-helpers';
import { encodeFile, filePath, headerOf } from './format';
import { checkIn, exchange, world } from './world';

const BOX = 'C:\\Users\\lab\\Box\\Chip Tracker';

/** A laptop over a database it keeps across restarts, whose picked folder opens as `folder`. */
async function laptop(w: ReturnType<typeof world>, name: string, opened: string[] = []) {
  const t = await createSqlJsTransport();
  const open = async () =>
    createDataAdapter({
      transport: t,
      native: testNative({ device: 'laptop', name }),
      now: () => new Date(w.clock.now()),
      openSyncFolder: (path) => (opened.push(path), w.folder),
    });
  const a = await open();
  await a.setOperator(await a.addOperator('Mina'));
  return { a, t, open };
}

describe('the Box folder (G2)', () => {
  it('a new laptop has none; picking one keeps the path, and Sync now publishes there and reads the others', async () => {
    const w = world();
    const other = await w.device('DESK-1');
    await other.a.createChipTypeFromTemplate('lpdn2');
    await exchange([other]);
    const opened: string[] = [];
    const L = await laptop(w, 'DESK-2', opened);
    expect(await L.a.syncStatus()).toMatchObject({ folder: 'none', folderPath: null });

    const s = await L.a.setSyncFolder(BOX);
    expect(opened).toEqual([BOX]);
    expect(s).toMatchObject({ folder: 'ok', folderPath: BOX });
    expect((await L.a.listChipTypes()).map((c) => c.name)).toEqual(['LPDN2']); // read DESK-1's files
    expect([...w.folder.files.keys()].some((p) => p.startsWith(`devices/${s.deviceId}/`))).toBe(true); // published its own
  });

  it('the picked folder is a setting of this device: it opens again after a restart', async () => {
    const w = world();
    const opened: string[] = [];
    const L = await laptop(w, 'DESK-2', opened);
    await L.a.setSyncFolder(BOX);
    const again = await L.open();
    expect(opened).toEqual([BOX, BOX]);
    expect(await again.syncStatus()).toMatchObject({ folder: 'ok', folderPath: BOX });
    await again.setSyncFolder(null);
    expect(await again.syncStatus()).toMatchObject({ folder: 'none', folderPath: null });
  });

  it("a folder that can't be listed shows missing; logging goes on, and the rows go out once it is back", async () => {
    const w = world();
    const A = await w.device('DESK-1');
    await A.a.createChipTypeFromTemplate('lpdn2');
    w.folder.gone = true;
    expect((await A.a.syncNow()).folder).toBe('missing');
    await checkIn(A, 'G2-1');
    expect((await A.a.syncStatus()).folder).toBe('missing');
    w.folder.gone = false;
    const s = await A.a.syncNow();
    expect(s.folder).toBe('ok');
    expect(s.publishedTo).toBe(s.outbox);
  });
});

describe('times (G3)', () => {
  it('last publish, last merge and last export are the times they happened; a cancelled export moves nothing', async () => {
    const w = world('2026-12-07T08:00:00Z');
    const A = await w.device('DESK-1');
    const B = await w.device('DESK-2');
    const P = await w.device('Jin', { kind: 'phone', noFolder: true });
    expect(await A.a.syncStatus()).toMatchObject({ lastPublishAt: null, lastMergeAt: null, lastExportAt: null });
    await A.a.createChipTypeFromTemplate('lpdn2');
    await A.a.syncNow();
    w.clock.tick(5);
    await B.a.syncNow();
    expect((await A.a.syncStatus()).lastPublishAt).toBe('2026-12-07T08:00:00.000Z');
    expect((await B.a.syncStatus()).lastMergeAt).toBe('2026-12-07T08:05:00.000Z');

    await P.a.createChipTypeFromTemplate('lpdn2');
    await P.a.exportSyncFile({ save: async () => false });
    expect((await P.a.syncStatus()).lastExportAt).toBeNull();
    w.clock.tick(10);
    await P.a.exportSyncFile({ save: async () => true });
    expect((await P.a.syncStatus()).lastExportAt).toBe('2026-12-07T08:15:00.000Z');
  });
});

describe('devices read here (G4)', () => {
  it('each laptop with its last file and rows; the phone by file, with the laptop that imported it', async () => {
    const w = world('2026-12-07T07:00:00Z');
    const A = await w.device('DESK-1');
    const B = await w.device('DESK-2');
    const P = await w.device('Jin', { kind: 'phone', noFolder: true });
    await P.a.createChipTypeFromTemplate('lpdn2');
    let file: Uint8Array = new Uint8Array();
    await P.a.exportSyncFile({ save: async (_n, b) => ((file = b), true) });
    w.clock.tick(20);
    await A.a.importSyncFile(file);
    await checkIn(A, 'G4-1');
    await exchange([A, B]);

    const a = await A.a.syncStatus();
    const devs = (await B.a.syncStatus()).devices;
    expect(devs.map((d) => [d.label, d.me, d.via, d.importedOn])).toEqual([
      ['DESK-1', false, 'folder', null],
      ['DESK-2', true, 'self', null],
      ["Jin's phone", false, 'file', 'DESK-1'],
    ]);
    expect(devs.find((d) => d.label === 'DESK-1')!.rows).toBe(a.publishedTo);
    expect(devs.find((d) => d.label === "Jin's phone")!.rows).toBe(headerOf(file).rows);
    expect(a.devices.find((d) => d.me)).toMatchObject({ label: 'DESK-1', rows: a.publishedTo, lastAt: a.lastPublishAt });
  });

  it('a held file names its device and rows by label', async () => {
    const w = world('2026-12-07T07:00:00Z');
    const A = await w.device('DESK-1');
    const B = await w.device('DESK-3');
    await exchange([A, B]);
    const bytes = encodeFile({ schema: 99, kind: 'changes', device: B.id, epoch: 'e', from: 640, to: 702, hlc_max: 0 }, ['{"t":"materials","r":{"id":"x"},"s":{}}']);
    await w.folder.writeAtomic(filePath(B.id, headerOf(bytes), 'month'), bytes);
    await A.a.syncNow();
    expect((await A.a.syncStatus()).held.map((f) => [f.device, f.from, f.to])).toEqual([['DESK-3', 641, 702]]);
  });
});
