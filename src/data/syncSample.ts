/**
 * `?demo=sync`: the 83-chip sample on a team of in-memory devices that disagree in every way a card shows
 * (design/2026-11-28-sync-v1, boards 13 to 24). Synthetic only (rule 5): the sample generator's chips and the
 * mockups' made-up names. This browser tab is DESK-2; DESK-1, DESK-3 and Jin's phone live beside it in memory.
 */
import { seedSampleData } from './sample';
import { encodeFile, filePath, headerOf } from './sync/format';
import type { SyncFolder } from './sync/folder';
import type { ChipId, DataAdapter, RunId } from './types';

export const SAMPLE_BOX = 'C:\\Users\\lab\\Box\\Chip Tracker';

async function as(a: DataAdapter, name: string) {
  await a.setOperator(await a.addOperator(name));
}

/** Every device publishes, then every device reads, twice, so each has merged what the others made. */
async function exchange(...ds: DataAdapter[]) {
  for (let i = 0; i < 2; i++) for (const d of ds) await d.syncNow();
}

async function exportOf(d: DataAdapter): Promise<Uint8Array> {
  let bytes: Uint8Array = new Uint8Array();
  await d.exportSyncFile({ save: async (_n, b) => ((bytes = b), true) });
  return bytes;
}

async function onFixture(a: DataAdapter, code: string) {
  const r = await a.scanLookup(code);
  return r.found && r.nextAction?.kind === 'open_run' ? { chipId: r.chipId, runId: r.nextAction.runId, slot: r.nextAction.slot } : null;
}

/**
 * `main` is this tab's adapter (DESK-2, Jin logging). `device` makes another in-memory device; `folder` is the
 * shared Box stand-in every laptop opens at SAMPLE_BOX.
 */
export async function seedSyncSample(main: DataAdapter, device: () => Promise<DataAdapter>, folder: SyncFolder): Promise<void> {
  const d1 = await device();
  const d3 = await device();
  const phone = await device();
  await seedSampleData(d1);
  await as(d1, 'Arjun');
  await as(d3, 'Sofia');
  await as(main, 'Jin');
  await as(phone, 'Jin');
  for (const [d, label] of [[d1, 'DESK-1'], [main, 'DESK-2'], [d3, 'DESK-3'], [phone, "Jin's phone"]] as const) await d.setDeviceLabel(label);
  for (const d of [d1, main, d3]) await d.setSyncFolder(SAMPLE_BOX);
  await exchange(d1, main, d3);

  // Two outcomes (board 16): Pass on DESK-1, Rework on DESK-3, at Final inspection.
  const fin = (await main.finalInspectionView()).current;
  if (fin) {
    await d1.finalInspection({ chipId: fin.chipId, result: 'pass', values: [] });
    const reasons = (await d3.getSetup(fin.chipType.id)).choiceLists.find((l) => l.purpose === 'fail_reason');
    await d3.finalInspection({ chipId: fin.chipId, result: 'rework', reasonKey: reasons?.items[0]?.key ?? (await d3.addChoiceItem(reasons!.id, 'Edge chipping')), values: [] });
  }

  // Removed two ways on a run (board 19 once picked), and a reading fixed two ways (board 17).
  const running = (await main.chips({ group: 'in_progress' })).rows.filter((r) => r.status === 'on_fixture');
  const forked = running[0] ? await onFixture(main, running[0].chipCode) : null;
  if (forked) {
    const lists = (await main.getSetup(running[0]!.chipType.id)).choiceLists.find((l) => l.purpose === 'fail_reason')!;
    await main.removeChip({ runId: forked.runId, slot: forked.slot, outcome: 'rework', reasonKey: lists.items[0]!.key });
    await d1.removeChip({ runId: forked.runId, slot: forked.slot, outcome: 'fail', reasonKey: lists.items[0]!.key });
    const run = await main.fixtureRunView(forked.runId as RunId);
    const last = run.passes.at(-1);
    if (last) {
      const pass = await main.passView(last.passId);
      const r = pass.readings.find((x) => x.slot !== forked.slot && x.value != null && x.readingFieldId);
      if (r) {
        await main.correctValues([{ recordId: r.recordId, fieldDefId: r.readingFieldId!, value: Math.round((r.value! + 4.5) * 10) / 10 }]);
        await d1.correctValues([{ recordId: r.recordId, fieldDefId: r.readingFieldId!, value: Math.round((r.value! + 4.2) * 10) / 10 }]);
      }
    }
  }

  // Two values (boards 18, 20): a fixture made with two slot counts; two current setups from one base.
  const lp = (await main.listChipTypes()).find((t) => t.name === 'LPDN2') ?? (await main.listChipTypes())[0]!;
  await d1.addFixture(lp.id, 'FX-LP-09', 4);
  await d3.addFixture(lp.id, 'FX-LP-09', 6);

  // Deleted, then logged (board 21): Jin deletes a chip on DESK-2 while Arjun checks it out on DESK-1.
  const out = (await main.chips()).rows.find((r) => r.status === 'check_out' && r.chipId !== fin?.chipId);
  if (out) {
    await main.deleteChip(out.chipId as ChipId);
    await d1.checkOut(out.chipId as ChipId);
  }
  await exchange(d1, d3, main);

  // Picked two ways (board 19): Arjun keeps Fail on DESK-1, Jin keeps Rework here, before either synced.
  const fork = (await main.syncCardsView()).find((c) => c.kind === 'fork' && c.chipId === forked?.chipId);
  if (fork?.kind === 'fork') {
    await d1.resolveCard(fork.key, fork.sides.find((s) => s.tone === 'fail')!.choice);
    await main.resolveCard(fork.key, fork.sides.find((s) => s.tone === 'rework')!.choice);
    await d1.syncNow();
    await main.syncNow();
  }

  // Jin's phone joins by file (boards 23, 24): its first file imported here, the second lost on a USB drive, the third imported.
  // Its LPDN2 grew to v3 on the phone, so it meets the laptops' template LPDN2 once (Jin's answer 2, board 20).
  await phone.createChipTypeFromTemplate('lpdn2').catch(() => undefined);
  await phone.saveSetup(lp.id, [{ kind: 'add_field', field: { label: 'Bow', type: 'number', unit: 'µm', scope: 'step', stepRole: 'check_in' } }]);
  await phone.saveSetup(lp.id, [{ kind: 'add_field', field: { label: 'Warp', type: 'number', unit: 'µm', scope: 'step', stepRole: 'check_in' } }]);
  await main.importSyncFile(await exportOf(phone));
  await phone.checkIn({ chipTypeId: lp.id, chipCode: 'LPDN2-W90D-904-0101-X', result: 'accept', values: [] });
  await exportOf(phone);
  await phone.checkIn({ chipTypeId: lp.id, chipCode: 'LPDN2-W90D-904-0102-X', result: 'accept', values: [] });
  await main.importSyncFile(await exportOf(phone));

  // A file from a newer app (board 15's banner) and a Box conflict copy (ignored) in the folder.
  const held = encodeFile({ schema: 99, kind: 'changes', device: (await d3.syncStatus()).deviceId, epoch: 'e', from: 640, to: 702, hlc_max: 0 }, ['{"t":"materials","r":{"id":"x"},"s":{}}']);
  await folder.writeAtomic(filePath((await d3.syncStatus()).deviceId, headerOf(held), 'month'), held);
  await folder.writeAtomic(`devices/${(await d1.syncStatus()).deviceId}/notes (1).ctsync`, new TextEncoder().encode('a copy Box made'));
  await main.syncNow();
}
