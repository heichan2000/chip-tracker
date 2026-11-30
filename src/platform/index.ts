import { createDataAdapter } from '../data/adapter';
import { FakeFolder } from '../data/sync/folder';
import type { DataAdapter } from '../data/types';
import { BROWSER_FOLDER, createBrowserNative } from './browser';
import { createBrowserSyncFolder } from './browser-sync-folder';
import type { Native } from './native';

/**
 * Opens the app's data. On the phone (Tauri): real SQLite through Rust commands. In a plain
 * browser: sql.js in memory, empty unless `demo` (the `?demo=1` sample data, browser only).
 * `tabs` (browser only) joins this browser's tabs as laptops on one stand-in shared folder, for Playwright.
 */
export async function openApp(opts: { demo?: boolean | 'sync'; tabs?: boolean } = {}): Promise<{ adapter: DataAdapter; native: Native }> {
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
    const tauri = await import('./tauri');
    const native = await tauri.createTauriNative();
    const transport = await tauri.createTauriTransport();
    // No openSyncFolder: the company Box Drive is shared with the client, so the installed app has no shared
    // folder, and a path that v0.2.0 saved is never opened. Phone files are imported by hand.
    return { adapter: await createDataAdapter({ transport, native }), native };
  }
  const [{ createSqlJsTransport }, { default: wasmUrl }] = await Promise.all([import('../data/sqljs-transport'), import('sql.js/dist/sql-wasm.wasm?url')]);
  const transport = await createSqlJsTransport({ wasmUrl });
  const native = createBrowserNative();
  if (opts.demo === 'sync') {
    // A team in this tab's memory: DESK-1, DESK-3 and Jin's phone beside this one, sharing one in-memory Box folder.
    const { seedSyncSample, SAMPLE_BOX } = await import('../data/syncSample');
    const box = new FakeFolder();
    const open = (path: string) => (path === SAMPLE_BOX ? box : createBrowserSyncFolder(path));
    const adapter = await createDataAdapter({ transport, native, openSyncFolder: open });
    const device = async () => createDataAdapter({ transport: await createSqlJsTransport({ wasmUrl }), native: createBrowserNative(), openSyncFolder: open });
    await seedSyncSample(adapter, device, box);
    return { adapter, native };
  }
  const adapter = await createDataAdapter({ transport, native, openSyncFolder: createBrowserSyncFolder });
  if (opts.demo) {
    const { seedSampleData } = await import('../data/sample');
    await seedSampleData(adapter);
  }
  if (opts.tabs) await adapter.setSyncFolder(BROWSER_FOLDER);
  return { adapter, native };
}
