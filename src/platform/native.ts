import type { SyncFolder } from '../data/sync/folder';

/**
 * Phone-only services. The Tauri implementation calls Rust commands and plugins;
 * the browser implementation reports `available: false` for what it cannot do.
 */
export interface SnapshotInfo {
  name: string; // e.g. 2026-11-24T08-15-02Z-pre-migration.db
  reason: string;
  createdAt: string; // ISO-8601 UTC
  bytes: number;
  integrityOk: boolean;
}

export interface SavedPhoto {
  sha256: string;
  relPath: string; // photos/<sha256>.jpg
  bytes: number;
}

export interface XlsxSheet {
  name: string;
  rows: (string | number | null)[][]; // first row = header
}

/** Where the app runs: the Android app, the Windows app, or a plain browser (dev, tests). */
export type DeviceKind = 'phone' | 'laptop' | 'browser';

/** "this phone", "this laptop", "this browser tab": for copy that says where data lives. */
export const deviceNoun = (d: DeviceKind): string => (d === 'browser' ? 'this browser tab' : `this ${d}`);

export interface Native {
  readonly kind: 'tauri' | 'browser';
  readonly device: DeviceKind;
  sqliteVersion(): Promise<string>;
  /** The Windows computer name: where a laptop's device label starts. Null on the phone and in the browser. */
  deviceName(): Promise<string | null>;

  /** Laptop: the folder picker for the team's Box folder. Null if cancelled. */
  pickFolder(): Promise<string | null>;
  /** Laptop: shows a folder in Explorer. */
  openFolder(path: string): Promise<void>;
  /** The shared sync folder inside the picked folder (Rust on Windows; this browser's storage in a browser). */
  openSyncFolder(path: string): SyncFolder;
  /** Laptop: the file picker for a phone's .ctsync file. Null if cancelled. */
  pickSyncFile(): Promise<{ name: string; bytes: Uint8Array } | null>;
  /** Phone: saves a sync file where Jin picks. False if cancelled. */
  saveSyncFile(fileName: string, bytes: Uint8Array): Promise<boolean>;

  snapshot(reason: string): Promise<SnapshotInfo | null>; // null when unavailable
  listSnapshots(): Promise<SnapshotInfo[]>;
  restoreSnapshot(name: string): Promise<void>; // swaps the DB in; caller reloads the app
  exportSnapshot(name: string): Promise<boolean>; // user picks where (SAF); false if cancelled

  savePhoto(jpeg: Uint8Array): Promise<SavedPhoto>;
  photoSrc(relPath: string): Promise<string>; // URL usable in <img src>

  /** Camera barcode scan. null if cancelled or unavailable. */
  scanBarcode(): Promise<string | null>;
  readonly cameraScanAvailable: boolean;

  /** Writes an .xlsx and lets the user pick where to save it. false if cancelled. */
  exportXlsx(fileName: string, sheets: XlsxSheet[]): Promise<boolean>;
  /** Lets the user pick an .xlsx and returns the first sheet's cells. null if cancelled. */
  importXlsxFirstSheet(): Promise<(string | number | null)[][] | null>;
  readonly xlsxAvailable: boolean;

  vibrate(ms: number): void;
}
