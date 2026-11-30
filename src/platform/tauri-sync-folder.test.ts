import { beforeEach, describe, expect, it, vi } from 'vitest';

let calls: unknown[][] = [];
let reply: (cmd: string) => Promise<unknown> = async () => undefined;
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => {
    calls.push(args);
    return reply(String(args[0]));
  },
}));

const { createTauriSyncFolder } = await import('./tauri-sync-folder');
const { NotReady } = await import('../data/sync/folder');

beforeEach(() => {
  calls = [];
  reply = async () => undefined;
});

describe('createTauriSyncFolder', () => {
  const root = 'C:\\Users\\shared\\Box\\검사\\chip-tracker-sync';

  it('sends the bytes as the body and the root and path percent-encoded in headers', async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    await createTauriSyncFolder(root).writeAtomic('devices/a/2026-11/x.ctsync', bytes);
    expect(calls).toEqual([['sync_write_atomic', bytes, { headers: { root: encodeURIComponent(root), path: 'devices%2Fa%2F2026-11%2Fx.ctsync' } }]]);
  });

  it('turns a not_ready rejection into NotReady and any other into an Error', async () => {
    const f = createTauriSyncFolder(root);
    reply = async () => Promise.reject('not_ready: devices/a/x.ctsync: The cloud file provider is not running. (os error 362)');
    await expect(f.read('devices/a/x.ctsync', 10_000)).rejects.toBeInstanceOf(NotReady);
    reply = async () => Promise.reject('bad sync path: ../x');
    await expect(f.read('../x', 10_000)).rejects.not.toBeInstanceOf(NotReady);
    expect(calls[0]).toEqual(['sync_read', { root, path: 'devices/a/x.ctsync', timeoutMs: 10_000 }, undefined]);
  });

  it('reads raw bytes back', async () => {
    reply = async () => new Uint8Array([7, 8]).buffer;
    expect(await createTauriSyncFolder(root).read('devices/a/x.ctsync', 1)).toEqual(new Uint8Array([7, 8]));
  });
});
