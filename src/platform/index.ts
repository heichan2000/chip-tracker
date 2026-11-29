import { createDataAdapter } from '../data/adapter';
import { FakeFolder } from '../data/sync/folder';
import type { DataAdapter } from '../data/types';
import { createBrowserNative } from './browser';
import type { Native } from './native';

/**
 * Opens the app's data. On the phone (Tauri): real SQLite through Rust commands. In a plain
 * browser: sql.js in memory, empty unless `demo` (the `?demo=1` sample data, browser only).
 */
export async function openApp(opts: { demo?: boolean | 'sync' } = {}): Promise<{ adapter: DataAdapter; native: Native }> {
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
    const tauri = await import('./tauri');
    const native = await tauri.createTauriNative();
    const transport = await tauri.createTauriTransport();
    // The phone has no shared folder: it exports files (design section 9).
    const openSyncFolder = native.device === 'laptop' ? native.openSyncFolder : undefined;
    return { adapter: await createDataAdapter({ transport, native, ...(openSyncFolder ? { openSyncFolder } : {}) }), native };
  }
  const [{ createSqlJsTransport }, { default: wasmUrl }] = await Promise.all([import('../data/sqljs-transport'), import('sql.js/dist/sql-wasm.wasm?url')]);
  const transport = await createSqlJsTransport({ wasmUrl });
  const native = createBrowserNative();
  if (opts.demo === 'sync') {
    // A team in this tab's memory: DESK-1, DESK-3 and Jin's phone beside this one, sharing one in-memory Box folder.
    const { seedSyncSample, SAMPLE_BOX } = await import('../data/syncSample');
    const box = new FakeFolder();
    const open = (path: string) => (path === SAMPLE_BOX ? box : native.openSyncFolder(path));
    const adapter = await createDataAdapter({ transport, native, openSyncFolder: open });
    const device = async () => createDataAdapter({ transport: await createSqlJsTransport({ wasmUrl }), native: createBrowserNative(), openSyncFolder: open });
    await seedSyncSample(adapter, device, box);
    return { adapter, native };
  }
  const adapter = await createDataAdapter({ transport, native, openSyncFolder: native.openSyncFolder });
  if (opts.demo) {
    const { seedSampleData } = await import('../data/sample');
    await seedSampleData(adapter);
  }
  return { adapter, native };
}
