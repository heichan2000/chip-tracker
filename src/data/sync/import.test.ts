// G9 (design/2026-11-28-sync-v1, board 23): importing a phone file says whose rows it held, which ones,
// how many went in, how many still wait for earlier rows, and how many new cards it made.
import { describe, expect, it } from 'vitest';
import { headerOf } from './format';
import { checkIn, lp, world, type Dev } from './world';

async function exportOf(d: Dev, everything = false): Promise<Uint8Array> {
  let bytes: Uint8Array = new Uint8Array();
  await d.a.exportSyncFile({ everything, save: async (_n, b) => ((bytes = b), true) });
  return bytes;
}

describe('importing a phone file (G9)', () => {
  it("names the phone and its rows; a second import of the same file is a no-op that says so", async () => {
    const w = world('2026-12-07T07:20:00Z');
    const P = await w.device('Jin', { kind: 'phone', noFolder: true });
    const L = await w.device('DESK-2');
    await P.a.createChipTypeFromTemplate('lpdn2');
    await checkIn(P, 'LP-1');
    const file = await exportOf(P);
    const h = headerOf(file);

    const r = await L.a.importSyncFile(file);
    expect(r).toMatchObject({ result: 'applied', error: null, device: "Jin's phone", deviceId: P.id, from: 1, to: h.to, rows: h.rows, inserted: h.rows, waiting: 0, newCards: 0, relayed: true, at: '2026-12-07T07:20:00.000Z' });
    expect([...w.folder.files.keys()].some((p) => p.startsWith(`devices/${L.id}/relay/${P.id}/`))).toBe(true);
    expect(await L.a.importSyncFile(file)).toMatchObject({ result: 'already imported', inserted: 0, newCards: 0 });
  });

  it('on a laptop with no shared folder, the phone is listed as imported by file on this laptop', async () => {
    const w = world();
    const P = await w.device('Jin', { kind: 'phone', noFolder: true });
    const L = await w.device('DESK-2', { noFolder: true });
    await P.a.createChipTypeFromTemplate('lpdn2');
    expect(await L.a.importSyncFile(await exportOf(P))).toMatchObject({ result: 'applied', relayed: false });
    const s = await L.a.syncStatus();
    expect(s.devices.find((d) => d.id === P.id)).toMatchObject({ via: 'file', importedOn: s.deviceLabel });
    expect(w.folder.files.size).toBe(0);
  });

  it('counts the cards it makes and the rows that wait for an earlier file', async () => {
    const w = world('2026-12-07T07:20:00Z');
    const P = await w.device('Jin', { kind: 'phone', noFolder: true });
    const L = await w.device('DESK-2');
    await P.a.createChipTypeFromTemplate('lpdn2');
    await L.a.createChipTypeFromTemplate('lpdn2');
    const rejects = (await L.a.getSetup(lp)).choiceLists.find((l) => l.purpose === 'reject_reason')!;
    await checkIn(L, 'K-1', 'reject', await L.a.addChoiceItem(rejects.id, 'Crack'));
    const first = await exportOf(P); // lost on a USB drive
    await checkIn(P, 'K-1');
    const second = await exportOf(P);
    const r = await L.a.importSyncFile(second);
    expect(r.result).toBe('applied');
    expect(r.from).toBe(headerOf(first).to + 1);
    expect(r.waiting).toBeGreaterThan(0); // the check-in's parents were in the lost file
    expect(r.newCards).toBe(0);
    const again = await L.a.importSyncFile(first);
    expect(again).toMatchObject({ result: 'applied', waiting: 0, newCards: 1 }); // the parked check-in went in and forked with L's reject
  });

  it("a damaged file changes nothing and says why", async () => {
    const w = world();
    const P = await w.device('Jin', { kind: 'phone', noFolder: true });
    const L = await w.device('DESK-2');
    await P.a.createChipTypeFromTemplate('lpdn2');
    const file = await exportOf(P);
    const cut = file.slice(0, file.length - 40);
    const r = await L.a.importSyncFile(cut);
    expect(r).toMatchObject({ result: 'error', inserted: 0, newCards: 0, relayed: false });
    expect(r.error).toMatch(/damaged/i);
    expect(await L.a.listChipTypes()).toEqual([]);
  });
});
