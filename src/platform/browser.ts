import type { Native, SavedPhoto } from './native';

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
    vibrate(ms: number) {
      try {
        globalThis.navigator?.vibrate?.(ms);
      } catch {
        // vibration is best effort
      }
    },
  };
}
