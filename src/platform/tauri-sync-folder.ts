import { invoke } from '@tauri-apps/api/core';

import { NotReady, type SyncFolder } from '../data/sync/folder';

/**
 * The shared folder through Rust (src-tauri/src/sync_folder.rs). `root` is the absolute path of the
 * chip-tracker-sync folder. Nothing in the app uses this, and the Rust commands it calls are not registered:
 * the company Box Drive is shared with the client (no-shared-folder.test.ts).
 */
export function createTauriSyncFolder(root: string): SyncFolder {
  const call = async <T>(cmd: string, args: Record<string, unknown> | Uint8Array, options?: { headers: Record<string, string> }): Promise<T> => {
    try {
      return await invoke<T>(cmd, args, options);
    } catch (e) {
      const message = typeof e === 'string' ? e : e instanceof Error ? e.message : JSON.stringify(e);
      // Box offline, an online-only file, a slow read: try again on the next poll.
      if (message.startsWith('not_ready:')) throw new NotReady(message);
      throw new Error(message);
    }
  };
  return {
    list: (dir) => call('sync_list', { root, dir }),
    read: async (path, timeoutMs) => new Uint8Array(await call<ArrayBuffer>('sync_read', { root, path, timeoutMs })),
    writeAtomic: (path, bytes) => call('sync_write_atomic', bytes, { headers: { root: encodeURIComponent(root), path: encodeURIComponent(path) } }),
    remove: (path) => call('sync_remove', { root, path }),
  };
}
