import { createDataAdapter } from '../data/adapter';
import type { DataAdapter } from '../data/types';
import { createBrowserNative } from './browser';
import type { Native } from './native';

/**
 * Opens the app's data. On the phone (Tauri): real SQLite through Rust commands. In a plain
 * browser: sql.js in memory, empty unless `demo` (the `?demo=1` sample data, browser only).
 */
export async function openApp(opts: { demo?: boolean } = {}): Promise<{ adapter: DataAdapter; native: Native }> {
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
    const tauri = await import('./tauri');
    const native = await tauri.createTauriNative();
    const transport = await tauri.createTauriTransport();
    return { adapter: await createDataAdapter({ transport, native }), native };
  }
  const [{ createSqlJsTransport }, { default: wasmUrl }] = await Promise.all([import('../data/sqljs-transport'), import('sql.js/dist/sql-wasm.wasm?url')]);
  const transport = await createSqlJsTransport({ wasmUrl });
  const native = createBrowserNative();
  const adapter = await createDataAdapter({ transport, native });
  if (opts.demo) {
    const { seedSampleData } = await import('../data/sample');
    await seedSampleData(adapter);
  }
  return { adapter, native };
}
