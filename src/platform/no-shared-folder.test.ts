// The company Box Drive is shared with the client, so the installed app must never touch a shared folder,
// even when an older version saved one. This opens the app as Windows does and watches what reaches Rust.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createDataAdapter } from '../data/adapter';
import { createSqlJsTransport } from '../data/sqljs-transport';
import { testNative } from '../data/test-helpers';
import type { SqlTransport, SqlValue, Statement } from '../data/transport';

let db: SqlTransport;
let commands: string[] = [];
let sent: string[] = [];

vi.mock('@tauri-apps/api/core', async (original) => ({
  ...(await original<typeof import('@tauri-apps/api/core')>()),
  invoke: async (cmd: string, args?: unknown, options?: unknown) => {
    commands.push(cmd);
    if (!cmd.startsWith('db_')) sent.push(JSON.stringify([cmd, args instanceof Uint8Array ? new TextDecoder().decode(args) : args, options]));
    const a = args as { sql: string; params: SqlValue[]; statements: Statement[] };
    if (cmd === 'db_query') return db.query(a.sql, a.params);
    if (cmd === 'db_tx') return db.tx(a.statements);
    if (cmd === 'db_snapshot') return { name: 's.db', reason: 'test', createdAt: '2026-11-29T00:00:00Z', bytes: 1, integrityOk: true };
    if (cmd === 'computer_name') return 'MAIN-DESK';
    if (cmd === 'sync_list') return [];
    if (cmd === 'sync_write_atomic') return undefined;
    throw new Error(`unexpected command ${cmd}`);
  },
}));

const BOX = 'C:\Users\shared\Box\Client and company';
/** Every command that could list, read, write, pick or open a folder. */
const FOLDER_COMMANDS = ['sync_list', 'sync_read', 'sync_write_atomic', 'sync_remove', 'pick_folder', 'open_folder'];

beforeEach(async () => {
  commands = [];
  sent = [];
  db = await createSqlJsTransport();
  vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' });
});
afterEach(() => vi.unstubAllGlobals());

async function phoneFile(): Promise<Uint8Array> {
  const phone = await createDataAdapter({ transport: await createSqlJsTransport(), native: testNative() });
  await phone.setOperator(await phone.addOperator('Jin'));
  await phone.createChipTypeFromTemplate('lpdn2');
  let bytes: Uint8Array = new Uint8Array();
  await phone.exportSyncFile({ save: async (_n, b) => ((bytes = b), true) });
  return bytes;
}

it('with a Box folder saved by an older version, start, sync and a phone import never touch it, and the import still works', async () => {
  // A laptop with records of its own, and a Box folder saved by v0.2.0.
  const before = await createDataAdapter({ transport: db, native: testNative() });
  await before.setOperator(await before.addOperator('Mina'));
  await before.createChipTypeFromTemplate('iceman');
  await db.tx([{ sql: "INSERT INTO app_meta (key, value) VALUES ('sync.folder_path', ?)", params: [BOX] }]);

  const { openApp } = await import('./index');
  const { adapter, native } = await openApp();
  expect(native.device).toBe('laptop');
  await adapter.syncNow();
  const result = await adapter.importSyncFile(await phoneFile());
  await adapter.syncNow();

  expect(commands.filter((c) => FOLDER_COMMANDS.includes(c))).toEqual([]);
  expect(sent.join('\n')).not.toContain('Client and company');
  expect(sent.join('\n')).not.toContain(encodeURIComponent('Client and company'));
  expect(result).toMatchObject({ result: 'applied', relayed: false });
  expect((await adapter.listChipTypes()).map((c) => c.name).sort()).toEqual(['Iceman', 'LPDN2']);
  expect(await adapter.syncStatus()).toMatchObject({ folder: 'none', folderPath: null });
  await expect(adapter.setSyncFolder(BOX)).rejects.toThrow();
  expect(commands.filter((c) => FOLDER_COMMANDS.includes(c))).toEqual([]);
});
