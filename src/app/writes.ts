import type { DataAdapter } from '../data';

/** Every adapter command that writes. Typed against DataAdapter, so a renamed command fails the build. */
export const WRITES = [
  'createChipTypeFromTemplate',
  'saveSetup',
  'addFixture',
  'addChoiceItem',
  'addMaterial',
  'importExpectedList',
  'checkIn',
  'startRun',
  'setRunPhase',
  'logPass',
  'correctValues',
  'removeChip',
  'polishOne',
  'unmountRun',
  'finalInspection',
  'checkOut',
  'deleteChip',
  'addPhoto',
  'addTool',
  'setToolRetired',
  'createRecipeVersion',
] as const satisfies readonly (keyof DataAdapter)[];

/** Sync commands that can change what the screens show: merged rows, or a card picked. */
export const SYNC_WRITES = ['importSyncFile', 'resolveCard'] as const satisfies readonly (keyof DataAdapter)[];

/** The Excel file's settings and saves: they change what Setup and Home show about the file, not the records. */
export const EXCEL_WRITES = ['setExcelSave', 'saveExcel'] as const satisfies readonly (keyof DataAdapter)[];

/** The same adapter, calling `onWrite` after each command that wrote. Frame parts that stay on screen (rail counts, sync cards) reload on it. */
export function watchWrites(adapter: DataAdapter, onWrite: () => void): DataAdapter {
  const out: DataAdapter = { ...adapter };
  for (const name of [...WRITES, ...SYNC_WRITES, ...EXCEL_WRITES]) {
    const command = adapter[name] as (...args: unknown[]) => Promise<unknown>;
    (out as unknown as Record<string, unknown>)[name] = async (...args: unknown[]) => {
      const result = await command.apply(adapter, args);
      onWrite();
      return result;
    };
  }
  return out;
}
