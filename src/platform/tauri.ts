import { convertFileSrc, invoke, type InvokeArgs } from '@tauri-apps/api/core';
import { Format, requestPermissions, scan } from '@tauri-apps/plugin-barcode-scanner';

import type { Row, SqlTransport, SqlValue, Statement } from '../data/transport';
import type { Native, SavedPhoto, SnapshotInfo, XlsxSheet } from './native';

/** Rust commands reject with a bare string; callers get an Error with that text. */
async function call<T>(cmd: string, args?: InvokeArgs): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    throw e instanceof Error ? e : new Error(String(e));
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

const isCancel = (e: unknown) => /cancel/i.test(String(e));

export function createTauriNative(): Native {
  const isMobile = /android/i.test(navigator.userAgent);
  return {
    kind: 'tauri',
    sqliteVersion: () => call<string>('sqlite_version'),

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
      try {
        return (await scan({ formats: SCAN_FORMATS, windowed: false })).content;
      } catch (e) {
        if (isCancel(e)) return null;
        throw e instanceof Error ? e : new Error(String(e));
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
