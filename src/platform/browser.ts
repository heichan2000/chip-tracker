import type { Native, SavedPhoto, XlsxSheet } from './native';

/** The stand-in shared folder of `?tabs=1`: this browser's storage, shared by its tabs. */
export const BROWSER_FOLDER = 'Browser storage (shared by this browser’s tabs)';

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const d = await subtle.digest('SHA-256', bytes as unknown as ArrayBuffer);
    return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  // non-secure context fallback: FNV-1a, only used to name in-memory photos
  let h = 0x811c9dc5;
  for (const b of bytes) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0') + bytes.length.toString(16);
}

/** Playwright can stand in for the camera: `window.__cameraScan = async () => 'CODE'`. */
const cameraStub = () => (globalThis as { __cameraScan?: () => Promise<string | null> }).__cameraScan;

/** Playwright can stand in for the laptop's Excel file: `window.__saveWorkbook = async (sheets) => {}`. */
const workbookStub = () => (globalThis as { __saveWorkbook?: (sheets: XlsxSheet[]) => Promise<void> }).__saveWorkbook;

/**
 * Browser dev and Playwright. No snapshots, camera scan or xlsx files; photos live in memory as
 * object URLs for the session.
 */
export function createBrowserNative(): Native {
  const photos = new Map<string, string>();
  return {
    kind: 'browser',
    device: 'browser',
    async sqliteVersion() {
      return 'sql.js';
    },
    async deviceName() {
      return null;
    },
    pickSyncFile: () =>
      new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.ctsync';
        input.addEventListener('change', async () => {
          const f = input.files?.[0];
          resolve(f ? { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) } : null);
        });
        input.addEventListener('cancel', () => resolve(null));
        input.click();
      }),
    async saveSyncFile(fileName, bytes) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: 'application/octet-stream' }));
      a.download = fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      return true;
    },
    async snapshot() {
      return null;
    },
    async listSnapshots() {
      return [];
    },
    async restoreSnapshot() {
      throw new Error('Restore is only available on the phone.');
    },
    async exportSnapshot() {
      return false;
    },
    async savePhoto(jpeg: Uint8Array): Promise<SavedPhoto> {
      const sha256 = await sha256Hex(jpeg);
      const relPath = `photos/${sha256}.jpg`;
      if (!photos.has(relPath)) photos.set(relPath, URL.createObjectURL(new Blob([jpeg as unknown as BlobPart], { type: 'image/jpeg' })));
      return { sha256, relPath, bytes: jpeg.length };
    },
    async photoSrc(relPath: string) {
      return photos.get(relPath) ?? '';
    },
    async scanBarcode() {
      const stub = cameraStub();
      if (!stub) throw new Error('Camera scan works on the phone.');
      return stub();
    },
    get cameraScanAvailable() {
      return cameraStub() != null;
    },
    async exportXlsx() {
      return false;
    },
    async importXlsxFirstSheet() {
      return null;
    },
    xlsxAvailable: false,
    async saveWorkbook(sheets) {
      const stub = workbookStub();
      if (!stub) throw new Error('The Excel file works in the laptop app.');
      return stub(sheets);
    },
    async workbookPath() {
      return 'Browser preview';
    },
    async openWorkbookFolder() {},
    get workbookAvailable() {
      return workbookStub() != null;
    },
    vibrate(ms: number) {
      try {
        globalThis.navigator?.vibrate?.(ms);
      } catch {
        // vibration is best effort
      }
    },
  };
}
