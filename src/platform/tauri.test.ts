import { beforeEach, describe, expect, it, vi } from 'vitest';

// A hand-rolled invoke: under vitest 5.1 a vi.fn that rejects fails the test even when the rejection is handled.
let calls: unknown[][] = [];
let reply: (cmd: string) => Promise<unknown> = async () => undefined;
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: [string, unknown?]) => {
    calls.push(args);
    return reply(args[0]);
  },
  convertFileSrc: (p: string) => `http://asset.localhost/${encodeURIComponent(p)}`,
}));
vi.mock('@tauri-apps/plugin-barcode-scanner', () => ({ Format: {}, cancel: vi.fn(), requestPermissions: vi.fn(), scan: vi.fn() }));
vi.mock('@tauri-apps/api/app', () => ({ onBackButtonPress: vi.fn() }));

const { createTauriNative, createTauriTransport } = await import('./tauri');

beforeEach(() => {
  calls = [];
  reply = async () => undefined;
});

describe('createTauriTransport', () => {
  it('sends every statement with explicit params to db_tx', async () => {
    await createTauriTransport().tx([{ sql: 'CREATE TABLE t(x)' }, { sql: 'INSERT INTO t VALUES (?)', params: [1] }]);
    expect(calls).toEqual([
      [
        'db_tx',
        {
          statements: [
            { sql: 'CREATE TABLE t(x)', params: [] },
            { sql: 'INSERT INTO t VALUES (?)', params: [1] },
          ],
        },
      ],
    ]);
  });

  it('returns the rows db_query gives back', async () => {
    reply = async () => [{ n: 3 }];
    await expect(createTauriTransport().query('SELECT ? AS n', [3])).resolves.toEqual([{ n: 3 }]);
    expect(calls).toEqual([['db_query', { sql: 'SELECT ? AS n', params: [3] }]]);
  });

  it('rejects with an Error carrying the Rust error text when a transaction fails', async () => {
    reply = () => Promise.reject('statement 3 of 3 failed: NOT NULL constraint failed: t.v');
    const err = await createTauriTransport()
      .tx([{ sql: 'x' }])
      .then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe('statement 3 of 3 failed: NOT NULL constraint failed: t.v');
  });
});

describe('createTauriNative', () => {
  it('sends photo bytes as the raw invoke body and turns the saved path into a URL', async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff]);
    reply = async () => ({ sha256: 'ab', relPath: 'photos/ab.jpg', bytes: 3 });
    await createTauriNative().savePhoto(jpeg);
    expect(calls).toEqual([['save_photo', jpeg]]);

    reply = async () => '/data/app/photos/ab.jpg';
    await expect(createTauriNative().photoSrc('photos/ab.jpg')).resolves.toBe(
      'http://asset.localhost/%2Fdata%2Fapp%2Fphotos%2Fab.jpg',
    );
    expect(calls.at(-1)).toEqual(['photo_path', { relPath: 'photos/ab.jpg' }]);
  });

  it('has no camera scan on Windows and never touches the mobile-only plugins', async () => {
    vi.stubGlobal('navigator', {
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36 Edg/158.0.0.0',
    });
    try {
      const native = createTauriNative();
      expect(native.cameraScanAvailable).toBe(false);
      await expect(native.scanBarcode()).resolves.toBeNull();
      const scanner = await import('@tauri-apps/plugin-barcode-scanner');
      const app = await import('@tauri-apps/api/app');
      expect(scanner.requestPermissions).not.toHaveBeenCalled();
      expect(scanner.scan).not.toHaveBeenCalled();
      expect(app.onBackButtonPress).not.toHaveBeenCalled();
      expect(calls).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('offers camera scan in the Android WebView', () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/142.0 Mobile Safari/537.36' });
    try {
      expect(createTauriNative().cameraScanAvailable).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
