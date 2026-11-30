/**
 * The shared folder (design section 4). Sync touches files only through SyncFolder (rule 7): Rust commands
 * on Windows, FakeFolder in the browser and the tests. Paths are relative to the sync root and use '/'.
 */
export interface SyncFolder {
  list(dir: string): Promise<{ path: string; bytes: number; modifiedAt: string }[]>;
  /** Throws NotReady when the file can't be read now (missing, online-only while offline, too slow). */
  read(path: string, timeoutMs: number): Promise<Uint8Array>;
  /** A partial file, flushed, then renamed to `path`. A crash before the rename leaves only the partial file. */
  writeAtomic(path: string, bytes: Uint8Array): Promise<void>;
  /** Only this device's partial files. */
  remove(path: string): Promise<void>;
}

export class NotReady extends Error {}

/** A crash the tests inject, so recovery can be checked at every step. */
export class Crash extends Error {}

interface FakeFile {
  bytes: Uint8Array;
  mtime: number;
  onlineOnly: boolean;
}

/** An in-memory folder. Faults can be switched on per path: online-only, Box offline, a crash before a rename. */
export class FakeFolder implements SyncFolder {
  files = new Map<string, FakeFile>();
  /** Box Drive signed out or no network: online-only placeholders can't be read. */
  offline = false;
  /** The next writeAtomic leaves its partial file and throws Crash before the rename. */
  crashBeforeRename = false;
  /** The Box folder itself is gone or Box Drive is signed out: nothing can be listed, read or written. */
  gone = false;
  now: () => number = () => Date.now();
  private n = 0;

  async list(dir: string) {
    if (this.gone) throw new NotReady('sync folder not found');
    return [...this.files.entries()].filter(([p]) => p.startsWith(dir)).map(([path, f]) => ({ path, bytes: f.bytes.length, modifiedAt: new Date(f.mtime).toISOString() }));
  }
  async read(path: string, _timeoutMs: number) {
    if (this.gone) throw new NotReady(`sync folder not found: ${path}`);
    const f = this.files.get(path);
    if (!f) throw new NotReady(`missing ${path}`);
    if (f.onlineOnly && this.offline) throw new NotReady(`cloud provider not running: ${path}`);
    return f.bytes;
  }
  async writeAtomic(path: string, bytes: Uint8Array) {
    if (this.gone) throw new NotReady(`sync folder not found: ${path}`);
    const partial = `${path.slice(0, path.lastIndexOf('/'))}/.partial-${++this.n}`;
    this.files.set(partial, { bytes, mtime: this.now(), onlineOnly: false });
    if (this.crashBeforeRename) {
      this.crashBeforeRename = false;
      throw new Crash('before rename');
    }
    this.files.delete(partial);
    this.files.set(path, { bytes, mtime: this.now(), onlineOnly: false });
  }
  async remove(path: string) {
    this.files.delete(path);
  }
  exists(path: string) {
    return this.files.has(path);
  }
  /** A deleted folder (a device's, or the whole sync folder with ''). */
  removeTree(prefix: string) {
    for (const p of [...this.files.keys()]) if (p.startsWith(prefix)) this.files.delete(p);
  }
}
