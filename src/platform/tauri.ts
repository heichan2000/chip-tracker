import { onBackButtonPress } from '@tauri-apps/api/app';
import { convertFileSrc, invoke, type InvokeArgs } from '@tauri-apps/api/core';
import { cancel, Format, requestPermissions, scan } from '@tauri-apps/plugin-barcode-scanner';

import type { Row, SqlTransport, SqlValue, Statement } from '../data/transport';
import type { Native, SavedPhoto, SnapshotInfo, XlsxSheet } from './native';
import { createTauriSyncFolder } from './tauri-sync-folder';

/** Rust commands reject with a string, Kotlin plugins with an object; callers always get an Error. */
function toError(e: unknown): Error {
  if (e instanceof Error) return e;
  if (typeof e === 'string') return new Error(e);
  const message = (e as { message?: unknown } | null)?.message;
  return new Error(typeof message === 'string' ? message : JSON.stringify(e));
}

async function call<T>(cmd: string, args?: InvokeArgs): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    throw toError(e);
  }
}

/** SQL runs in Rust on one rusqlite connection (src-tauri/src/db.rs). */
export function createTauriTransport(): SqlTransport {
  return {
    query: (sql: string, params: SqlValue[] = []) => call<Row[]>('db_query', { sql, params }),
    tx: (statements: Statement[]) =>
      call<void>('db_tx', { statements: statements.map((s) => ({ sql: s.sql, params: s.params ?? [] })) }),
  };
}

const SCAN_FORMATS = [
  Format.QRCode,
  Format.Code128,
  Format.Code39,
  Format.Code93,
  Format.DataMatrix,
  Format.EAN13,
  Format.EAN8,
  Format.ITF,
];

const CANCEL_RETRY_MS = [0, 1500, 3000, 6000, 10000];
let scanGeneration = 0;

export function createTauriNative(): Native {
  const isMobile = /android/i.test(navigator.userAgent);
  return {
    kind: 'tauri',
    device: isMobile ? 'phone' : 'laptop',
    sqliteVersion: () => call<string>('sqlite_version'),
    deviceName: () => (isMobile ? Promise.resolve(null) : call<string | null>('computer_name')),
    pickFolder: () => call<string | null>('pick_folder'),
    openFolder: (path) => call<void>('open_folder', { path }),
    // The app's files live in a folder of their own inside the team's Box folder (design section 4).
    openSyncFolder: (path) => createTauriSyncFolder(`${path.replace(/[\\/]+$/, '')}\\chip-tracker-sync`),
    pickSyncFile: async () => {
      const r = await call<[string, number[]] | null>('sync_pick_file');
      return r ? { name: r[0], bytes: new Uint8Array(r[1]) } : null;
    },
    saveSyncFile: async (fileName, bytes) => {
      try {
        return await invoke<boolean>('sync_save_file', bytes, { headers: { 'file-name': encodeURIComponent(fileName) } });
      } catch (e) {
        throw toError(e);
      }
    },

    snapshot: (reason) => call<SnapshotInfo>('db_snapshot', { reason }),
    listSnapshots: () => call<SnapshotInfo[]>('db_list_snapshots'),
    restoreSnapshot: async (name) => {
      await call<SnapshotInfo>('db_restore_snapshot', { name });
    },
    exportSnapshot: (name) => call<boolean>('db_export_snapshot', { name }),

    savePhoto: (jpeg) => call<SavedPhoto>('save_photo', jpeg),
    photoSrc: async (relPath) => convertFileSrc(await call<string>('photo_path', { relPath })),

    cameraScanAvailable: isMobile,
    scanBarcode: async () => {
      if (!isMobile) return null;
      if ((await requestPermissions()) !== 'granted') return null;
      // Without this, Android Back during a scan closes the app instead of the camera.
      // A cancel that lands before the camera has bound does not stop it from opening
      // (plugin 2.5.3), so repeat the cancel until a slow camera is surely up, unless
      // another scan has started meanwhile.
      const gen = ++scanGeneration;
      const back = await onBackButtonPress(() => {
        for (const ms of CANCEL_RETRY_MS) {
          setTimeout(() => {
            if (scanGeneration === gen) void cancel();
          }, ms);
        }
      });
      try {
        return (await scan({ formats: SCAN_FORMATS, windowed: false })).content;
      } catch (e) {
        const err = toError(e);
        if (/cancel/i.test(err.message)) return null;
        throw err;
      } finally {
        await back.unregister();
      }
    },

    xlsxAvailable: true,
    exportXlsx: (fileName: string, sheets: XlsxSheet[]) => call<boolean>('xlsx_export', { fileName, sheets }),
    importXlsxFirstSheet: () => call<(string | number | null)[][] | null>('xlsx_import_first_sheet'),

    vibrate: (ms) => {
      navigator.vibrate?.(ms);
    },
  };
}
