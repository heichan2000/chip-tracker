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
  'addOperator',
  'setOperator',
  'setOperatorHidden',
] as const satisfies readonly (keyof DataAdapter)[];

/** Sync commands that can change what the screens show: merged rows, a pick, a new label or folder. Not gated by the daily operator check. */
export const SYNC_WRITES = ['syncNow', 'importSyncFile', 'resolveCard', 'setDeviceLabel', 'setSyncFolder'] as const satisfies readonly (keyof DataAdapter)[];

/** The Excel file's settings and saves: they change what Setup and Home show about the file, not the records. */
export const EXCEL_WRITES = ['setExcelSave', 'saveExcel'] as const satisfies readonly (keyof DataAdapter)[];

/** The same adapter, calling `onWrite` after each command that wrote. Frame parts that stay on screen (rail counts, operator, sync status) reload on it. */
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

/** The writes that carry the operator: every write but the pick itself, plus resolving a sync card. */
const STAMPED = [...WRITES.filter((n) => n !== 'addOperator' && n !== 'setOperator'), 'resolveCard'] as const satisfies readonly (keyof DataAdapter)[];

/** The same adapter, awaiting `before` ahead of each stamped write. A write never starts until it resolves. */
export function gateWrites(adapter: DataAdapter, before: () => Promise<void>): DataAdapter {
  const out: DataAdapter = { ...adapter };
  for (const name of STAMPED) {
    const command = adapter[name] as (...args: unknown[]) => Promise<unknown>;
    (out as unknown as Record<string, unknown>)[name] = async (...args: unknown[]) => {
      await before();
      return command.apply(adapter, args);
    };
  }
  return out;
}
