import { NotReady, type SyncFolder } from '../data/sync/folder';

/**
 * The browser's stand-in for the Box folder: files in localStorage, so tabs of one browser share them as
 * laptops share Box. In-memory data stays per tab, so two tabs are two devices. Dev and Playwright only.
 */
export function createBrowserSyncFolder(root: string, store: Storage = localStorage): SyncFolder {
  const key = (path: string) => `ctsync\u001f${root}\u001f${path}`;
  const entries = () => {
    const out: { path: string; raw: string }[] = [];
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i)!;
      const [tag, r, path] = k.split('\u001f');
      if (tag === 'ctsync' && r === root && path) out.push({ path, raw: store.getItem(k)! });
    }
    return out;
  };
  const decode = (raw: string) => JSON.parse(raw) as { b64: string; mtime: number };
  return {
    async list(dir) {
      return entries()
        .filter((e) => e.path.startsWith(dir))
        .map((e) => {
          const f = decode(e.raw);
          return { path: e.path, bytes: atob(f.b64).length, modifiedAt: new Date(f.mtime).toISOString() };
        });
    },
    async read(path) {
      const raw = store.getItem(key(path));
      if (raw === null) throw new NotReady(`missing ${path}`);
      return Uint8Array.from(atob(decode(raw).b64), (c) => c.charCodeAt(0));
    },
    async writeAtomic(path, bytes) {
      let s = '';
      for (const b of bytes) s += String.fromCharCode(b);
      store.setItem(key(path), JSON.stringify({ b64: btoa(s), mtime: Date.now() }));
    },
    async remove(path) {
      store.removeItem(key(path));
    },
  };
}
