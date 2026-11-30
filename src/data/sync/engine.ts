/**
 * The file layer (design section 4): publish the outbox as files, read every device's files in any order,
 * import a phone file and relay it, write everything this device holds, and check that every file this
 * device wrote is still there. A file applies once, by its body hash, whatever its name or folder.
 */
import { sha256Hex } from '../identity';
import { uuid } from '../sql';
import type { Row, SqlTransport, Statement } from '../transport';
import type { SyncDevice, SyncFileView, SyncStatus } from '../types';
import { lineOf } from './capture';
import { deviceLabels, fileOf, type Labels } from './labels';
import { isOpenCard } from './recompute';
import { Crash, NotReady, type SyncFolder } from './folder';
import { decodeFile, encodeFile, filePath, headerOf, NAME, type Header, type SyncFile } from './format';
import { MergeError, type Line, type MergePlan } from './merge';
import { isCacheOnlyValue } from './outbox';
import { TABLE_ORDER } from './registry';

type Query = SqlTransport['query'];
const HOUR = 3600_000;
const enc = new TextEncoder();

export interface EngineDeps {
  q: Query;
  tx(statements: Statement[]): Promise<void>;
  folder: SyncFolder | null;
  schema: number;
  device(): string;
  setDevice(id: string): Promise<void>;
  /** Merge in one transaction with `extra` statements (not queued: the adapter queues the engine's entry points). */
  merge(lines: Line[], src: string, extra: Statement[]): Promise<MergePlan>;
  snapshot(reason: string): Promise<unknown>;
  now(): number;
  /** This device's label (G1). */
  label(): Promise<string>;
  /** Before rows leave this device (a publish, an export, a dump): its label row goes with them. */
  beforeShip(): Promise<void>;
}

export type ImportCrash = 'beforeRelay' | 'afterRelay' | 'afterCommit';

export function createEngine(d: EngineDeps) {
  const q = d.q;
  // Next to the database, for this session: what Sync status shows.
  const bad = new Map<string, { at: number; bytes: number; modifiedAt: string }>();
  const damaged = new Set<string>();
  const held = new Set<string>();
  const errors = new Map<string, string>();
  let ignored = 0;
  let lastSnapshot: number | null = null;
  let checked = false;
  const log: string[] = [];
  // The Box folder picked on this device (G2), and whether its last listing failed.
  let folder = d.folder;
  let folderPath: string | null = null;
  let missing = false;
  function setFolder(f: SyncFolder | null, path: string | null) {
    folder = f;
    folderPath = f ? path : null;
    missing = false;
    checked = false;
    for (const s of [bad, damaged, held, errors]) s.clear();
  }

  const meta = async (key: string) => (await q('SELECT value FROM app_meta WHERE key = ?', [key]))[0]?.['value'] ?? null;
  const setMeta = (key: string, value: string | number): Statement => ({ sql: 'INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', params: [key, String(value)] });
  async function epoch(): Promise<string> {
    const e = await meta('sync.epoch');
    if (e) return String(e);
    const fresh = uuid();
    await d.tx([setMeta('sync.epoch', fresh)]);
    return fresh;
  }
  const maxSeq = async () => Number((await q('SELECT MAX(seq) AS m FROM sync_outbox'))[0]?.['m'] ?? 0);

  /** The file of outbox rows from < seq <= to, as `device` in `epoch` wrote it. */
  async function build(from: number, to: number, device: string, ep: string, schema = d.schema): Promise<Uint8Array> {
    const rows = await q('SELECT line, hlc FROM sync_outbox WHERE seq > ? AND seq <= ? ORDER BY seq', [from, to]);
    const hlcMax = rows.reduce((m, r) => Math.max(m, Number(r['hlc'])), 0);
    return encodeFile({ schema, kind: 'changes', device, epoch: ep, from, to, hlc_max: hlcMax }, rows.map((r) => String(r['line'])));
  }

  /** What a device records about a file it wrote: the path and hash to check it by, its body as applied, its path as read. */
  function own(path: string, bytes: Uint8Array, h: Header, content: string | null): Statement[] {
    return [
      { sql: 'INSERT INTO sync_files (path, file_sha, body_sha, kind, schema, device, epoch, from_seq, to_seq, content) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(path) DO NOTHING', params: [path, sha256Hex(bytes), h.sha256, h.kind, h.schema, h.device, h.epoch, h.from, h.to, content] },
      ...appliedRow(h),
      { sql: 'INSERT INTO sync_seen (path, body_sha) VALUES (?, ?) ON CONFLICT(path) DO NOTHING', params: [path, h.sha256] },
    ];
  }
  const appliedRow = (h: Header): Statement[] => [
    { sql: 'INSERT INTO sync_applied (body_sha, kind, device, epoch, from_seq, to_seq, hlc_max, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(body_sha) DO NOTHING', params: [h.sha256, h.kind, h.device, h.epoch, h.from, h.to, h.hlc_max, new Date(d.now()).toISOString()] },
  ];

  /** Publish: build the unpublished rows, write a partial file, rename it, then record it. */
  async function publish(opts: { crash?: 'afterRename' } = {}): Promise<string | null> {
    if (!folder) return null;
    await d.beforeShip();
    const from = Number((await meta('sync.published_to')) ?? 0);
    const to = await maxSeq();
    if (to <= from) return null;
    const bytes = await build(from, to, d.device(), await epoch());
    const h = headerOf(bytes);
    const path = filePath(d.device(), h, 'month');
    await folder.writeAtomic(path, bytes);
    if (opts.crash === 'afterRename') throw new Crash('after rename, before sync_files and published_to');
    await d.tx([...own(path, bytes, h, null), setMeta('sync.published_to', to)]);
    return path;
  }

  /**
   * On start: a file in this device's stream that it has no record of. If the outbox rebuilds the same bytes,
   * it is this device's own file from before a crash, and it is adopted. If not, another install shares the
   * id: this device takes a new id. Both streams are read, because their names differ by hash.
   */
  async function adoptOrClone(): Promise<'adopted' | 'clone' | 'none'> {
    if (!folder) return 'none';
    const me = d.device();
    const ep = await epoch();
    const known = new Set((await q('SELECT path FROM sync_files')).map((r) => String(r['path'])));
    let verdict: 'adopted' | 'clone' | 'none' = 'none';
    for (const f of await folder.list(`devices/${me}/`)) {
      if (!NAME.test(f.path) || known.has(f.path) || !/\/\d{4}-\d{2}\//.test(f.path)) continue;
      let bytes: Uint8Array;
      let file: SyncFile;
      try {
        bytes = await folder.read(f.path, 10_000);
        file = decodeFile(bytes);
      } catch {
        continue;
      }
      if (file.h.device !== me || file.h.epoch !== ep) continue; // a past self: read() merges it like any file
      const rebuilt = await build(file.h.from, file.h.to, me, ep, file.h.schema);
      if (sha256Hex(rebuilt) === sha256Hex(bytes)) {
        const to = Math.max(Number((await meta('sync.published_to')) ?? 0), file.h.to);
        await d.tx([...own(f.path, bytes, file.h, null), setMeta('sync.published_to', to)]);
        verdict = 'adopted';
        continue;
      }
      log.push(`another install uses this device's id: ${f.path}`);
      await newDeviceId();
      return 'clone';
    }
    return verdict;
  }

  /** A new stream (a copied database, a clone): the whole outbox is published again under it. */
  async function newEpoch(): Promise<void> {
    await d.tx([setMeta('sync.epoch', uuid()), setMeta('sync.published_to', 0)]);
    await publish();
  }
  async function newDeviceId(): Promise<string> {
    const old = d.device();
    await d.setDevice(uuid());
    await newEpoch();
    return old;
  }

  /** Applies one file once: held if its schema is newer, a no-op if its body was applied, else one merge transaction. */
  async function applyFile(file: SyncFile, path: string | null, relay: Uint8Array | null, onPlan?: (p: MergePlan) => void): Promise<'applied' | 'no-op' | 'held' | 'error'> {
    if (file.h.schema > d.schema) {
      if (path) held.add(path);
      return 'held';
    }
    const extra: Statement[] = [];
    if (path) extra.push({ sql: 'INSERT INTO sync_seen (path, body_sha) VALUES (?, ?) ON CONFLICT(path) DO NOTHING', params: [path, file.h.sha256] });
    if (path && relay) extra.push(...own(path, relay, file.h, new TextDecoder().decode(relay)));
    if ((await q('SELECT 1 FROM sync_applied WHERE body_sha = ?', [file.h.sha256])).length) {
      await d.tx(extra);
      return 'no-op';
    }
    // One snapshot before the first merge of a session, then at most hourly (assumption 2).
    if (lastSnapshot === null || d.now() - lastSnapshot >= HOUR) {
      await d.snapshot('pre-sync');
      lastSnapshot = d.now();
    }
    extra.push(...appliedRow(file.h));
    try {
      const plan = await d.merge(file.lines, path ?? `import:${file.h.sha256.slice(0, 12)}`, extra);
      onPlan?.(plan);
    } catch (e) {
      if (!(e instanceof MergeError)) throw e;
      errors.set(path ?? 'import', e.message);
      return 'error';
    }
    if (path) errors.delete(path);
    return 'applied';
  }

  /** Poll: every readable file not seen yet, from every device folder (this device's own included), in any order. */
  async function read(): Promise<number> {
    if (!folder) return 0;
    const me = d.device();
    const seen = new Set((await q('SELECT path FROM sync_seen')).map((r) => String(r['path'])));
    const mine = new Set((await q('SELECT path FROM sync_files')).map((r) => String(r['path'])));
    let applied = 0;
    ignored = 0;
    for (const f of (await folder.list('devices/')).sort((a, b) => a.path.localeCompare(b.path))) {
      if (!NAME.test(f.path)) {
        ignored++;
        continue;
      }
      if (seen.has(f.path) || held.has(f.path)) continue;
      let bytes: Uint8Array;
      let file: SyncFile;
      try {
        bytes = await folder.read(f.path, 10_000);
        file = decodeFile(bytes);
        bad.delete(f.path);
        damaged.delete(f.path);
      } catch (e) {
        if (e instanceof MergeError) {
          errors.set(f.path, e.message);
          continue;
        }
        const b = bad.get(f.path);
        if (!b || b.bytes !== f.bytes || b.modifiedAt !== f.modifiedAt) bad.set(f.path, { at: d.now(), bytes: f.bytes, modifiedAt: f.modifiedAt });
        else if (d.now() - b.at >= HOUR) damaged.add(f.path); // shown in Sync status; still retried every poll; nothing waits on it
        continue;
      }
      // A relay copy this device wrote just before a crash is adopted, so the self-check keeps it.
      const relay = f.path.startsWith(`devices/${me}/relay/`) && !mine.has(f.path) ? bytes : null;
      if ((await applyFile(file, f.path, relay)) === 'applied') applied++;
    }
    return applied;
  }

  /** On start and daily: every file this device wrote is still there, byte for byte, or it is written again. */
  async function selfCheck(): Promise<number> {
    if (!folder) return 0;
    let rewrote = 0;
    for (const r of await q('SELECT * FROM sync_files')) {
      const path = String(r['path']);
      let ok = false;
      try {
        ok = sha256Hex(await folder.read(path, 10_000)) === r['file_sha'];
      } catch {
        ok = false;
      }
      if (ok) continue;
      const bytes = r['content'] != null ? enc.encode(String(r['content'])) : r['kind'] === 'changes' ? await build(Number(r['from_seq']), Number(r['to_seq']), String(r['device']), String(r['epoch']), Number(r['schema'])) : null;
      if (!bytes || sha256Hex(bytes) !== r['file_sha']) {
        log.push(`self-check: cannot rebuild ${path}`);
        continue;
      }
      await folder.writeAtomic(path, bytes);
      rewrote++;
    }
    return rewrote;
  }

  /** Laptop: Import a file. Check it, snapshot, write the relay copy, then merge. Importing again is a no-op that makes sure the relay copy exists. */
  async function importFile(bytes: Uint8Array, opts: { crash?: ImportCrash; onPlan?: (p: MergePlan) => void; onRelay?: (path: string) => void } = {}): Promise<'applied' | 'already imported' | 'held' | 'error'> {
    const file = decodeFile(bytes);
    await d.snapshot('pre-import');
    if (opts.crash === 'beforeRelay') throw new Crash('before the relay copy');
    let path: string | null = null;
    if (folder) {
      const p = filePath(d.device(), file.h, { relay: file.h.device });
      const dir = p.slice(0, p.lastIndexOf('/') + 1);
      try {
        if (!(await folder.list(dir)).some((f) => f.path === p)) await folder.writeAtomic(p, bytes);
        path = p;
        opts.onRelay?.(p);
      } catch (e) {
        // Box is missing: merge here anyway; importing the file again once Box is back writes the relay copy.
        if (!(e instanceof NotReady)) throw e;
        missing = true;
      }
    }
    if (opts.crash === 'afterRelay') throw new Crash('after the relay copy, before the merge commit');
    const r = await applyFile(file, path, path ? bytes : null, opts.onPlan);
    if (opts.crash === 'afterCommit') throw new Crash('after the merge commit');
    return r === 'no-op' ? 'already imported' : r;
  }

  /** Phone: the rows since the last export (all of them after a new epoch, or with `everything`). */
  async function exportFile(everything = false): Promise<{ bytes: Uint8Array; to: number; epoch: string }> {
    await d.beforeShip();
    const ep = await epoch();
    const to = await maxSeq();
    const from = everything || (await meta('sync.exported_epoch')) !== ep ? 0 : Number((await meta('sync.exported_to')) ?? 0);
    return { bytes: await build(Math.min(from, to), to, d.device(), ep), to, epoch: ep };
  }
  async function exported(to: number, ep: string) {
    await d.tx([setMeta('sync.exported_to', to), setMeta('sync.exported_epoch', ep), setMeta('sync.exported_at', new Date(d.now()).toISOString())]);
  }

  /** Publish everything I hold: one file with every fact here, parked rows included, that any device can rebuild from. */
  async function dumpAll(): Promise<string | null> {
    if (!folder) return null;
    await d.beforeShip();
    const lines: string[] = [];
    let hlcMax = 0;
    for (const tbl of TABLE_ORDER) {
      for (const r of await q(`SELECT * FROM ${tbl}`)) {
        if (tbl === 'field_values' && isCacheOnlyValue(r)) continue;
        lines.push(lineOf(tbl, r as Row));
        hlcMax = Math.max(hlcMax, Number(r['hlc'] ?? 0));
      }
    }
    for (const r of await q('SELECT line FROM sync_parked ORDER BY tbl, pk')) lines.push(String(r['line']));
    const bytes = encodeFile({ schema: d.schema, kind: 'dump', device: d.device(), epoch: await epoch(), from: 0, to: 0, hlc_max: hlcMax }, lines);
    const h = headerOf(bytes);
    const path = filePath(d.device(), h, 'dump');
    await folder.writeAtomic(path, bytes);
    await d.tx(own(path, bytes, h, new TextDecoder().decode(bytes)));
    return path;
  }

  /** Rows this device knows exist but has not received, per stream. Information only, never a gate. */
  async function gaps(labels?: Labels): Promise<SyncStatus['gaps']> {
    const label = labels ?? (await deviceLabels(q, d.device(), await d.label()));
    const out: SyncStatus['gaps'] = [];
    const rows = await q("SELECT device, epoch, from_seq, to_seq FROM sync_applied WHERE kind = 'changes' AND to_seq > from_seq ORDER BY device, epoch, from_seq");
    const streams = new Map<string, [number, number][]>();
    for (const r of rows) {
      const k = `${String(r['device'])}\u001f${String(r['epoch'])}`;
      streams.set(k, [...(streams.get(k) ?? []), [Number(r['from_seq']), Number(r['to_seq'])]]);
    }
    for (const [k, rs] of streams) {
      const [device, ep] = k.split('\u001f') as [string, string];
      let upTo = 0;
      for (const [f, t] of rs.sort((a, b) => a[0] - b[0])) {
        if (f > upTo) out.push({ device, label: label(device), epoch: ep, from: upTo + 1, to: f });
        upTo = Math.max(upTo, t);
      }
    }
    return out;
  }

  /**
   * G4: every device whose files were merged here, from sync_applied. A file that was never in its writer's own
   * folder came by hand: imported on the laptop that relayed it, or here when there is no relay copy.
   */
  async function devices(labels: Labels, lastPublishAt: string | null, publishedTo: number): Promise<SyncDevice[]> {
    const me = d.device();
    const rows = await q('SELECT a.device, a.epoch, a.from_seq, a.to_seq, a.at, s.path FROM sync_applied a LEFT JOIN sync_seen s ON s.body_sha = a.body_sha WHERE a.device != ?', [me]);
    const by = new Map<string, Row[]>();
    for (const r of rows) by.set(String(r['device']), [...(by.get(String(r['device'])) ?? []), r]);
    const out: SyncDevice[] = [{ id: me, label: labels(me), me: true, via: 'self', importedOn: null, lastAt: lastPublishAt, rows: publishedTo }];
    for (const [id, rs] of by) {
      const relay = rs.map((r) => /^devices\/([^/]+)\/relay\//.exec(String(r['path'] ?? ''))?.[1]).find((x) => x) ?? null;
      const byFile = !rs.some((r) => String(r['path'] ?? '').startsWith(`devices/${id}/`));
      out.push({ id, label: labels(id), me: false, via: byFile ? 'file' : 'folder', importedOn: byFile ? labels(relay ?? me) : null, lastAt: rs.map((r) => String(r['at'])).sort().at(-1) ?? null, rows: rowsIn(rs) });
    }
    return out.sort((a, b) => a.label.localeCompare(b.label));
  }

  async function status(): Promise<SyncStatus> {
    const n = async (sql: string) => Number((await q(sql))[0]?.['n'] ?? 0);
    const me = d.device();
    const deviceLabel = await d.label();
    const labels = await deviceLabels(q, me, deviceLabel);
    const files = (paths: Iterable<string>): SyncFileView[] =>
      [...paths].sort().map((path) => {
        const f = fileOf(path);
        return { path, error: errors.get(path) ?? null, device: f ? labels(f.device) : null, from: f ? f.from + 1 : null, to: f ? f.to : null };
      });
    const lastHlc = Number((await q('SELECT MAX(hlc_max) AS n FROM sync_applied WHERE device != ?', [me]))[0]?.['n'] ?? 0);
    const at = async (sql: string) => ((await q(sql, [me]))[0]?.['at'] as string | null | undefined) ?? null;
    const lastPublishAt = await at("SELECT MAX(a.at) AS at FROM sync_applied a JOIN sync_files f ON f.body_sha = a.body_sha WHERE a.device = ? AND f.kind = 'changes'");
    const publishedTo = Number((await meta('sync.published_to')) ?? 0);
    return {
      folder: !folder ? 'none' : missing ? 'missing' : 'ok',
      folderPath,
      deviceId: me,
      deviceLabel,
      lastPublishAt,
      lastMergeAt: await at('SELECT MAX(at) AS at FROM sync_applied WHERE device != ?'),
      lastExportAt: ((await meta('sync.exported_at')) as string | null) ?? null,
      devices: await devices(labels, lastPublishAt, publishedTo),
      epoch: await epoch(),
      outbox: await maxSeq(),
      publishedTo,
      exportedTo: Number((await meta('sync.exported_to')) ?? 0),
      parked: await n('SELECT COUNT(*) AS n FROM sync_parked'),
      cards: (await q('SELECT kind, detail FROM sync_cards')).filter((r) => isOpenCard(String(r['kind']), JSON.parse(String(r['detail'])) as Record<string, unknown>)).length,
      waiting: files([...bad.keys()].filter((p) => !damaged.has(p))),
      damaged: files(damaged),
      held: files(held),
      errors: files(errors.keys()),
      ignored,
      gaps: await gaps(labels),
      filesAheadMs: Math.max(0, Math.floor(lastHlc / 1000) - d.now()),
      log: [...log],
    };
  }

  /** Sync now: on the first run of a session, adopt or detect a clone and check this device's files; then publish and read. */
  /** A folder that can't be listed is missing (Box signed out, the folder gone): logging goes on, and the next sync tries again. */
  async function syncNow(): Promise<SyncStatus> {
    if (folder) {
      try {
        await folder.list('devices/');
        missing = false;
        if (!checked) {
          checked = true;
          await adoptOrClone();
          await selfCheck();
        }
        await publish();
        await read();
      } catch (e) {
        if (!(e instanceof NotReady)) throw e;
        missing = true;
        checked = false;
      }
    }
    return status();
  }

  return { publish, adoptOrClone, newEpoch, newDeviceId, applyFile, read, selfCheck, importFile, exportFile, exported, dumpAll, gaps, status, syncNow, setFolder };
}

/** Rows a device's files hold: the union of their outbox ranges, per stream. */
function rowsIn(files: Row[]): number {
  const streams = new Map<string, [number, number][]>();
  for (const r of files) if (Number(r['to_seq']) > Number(r['from_seq'])) streams.set(String(r['epoch']), [...(streams.get(String(r['epoch'])) ?? []), [Number(r['from_seq']), Number(r['to_seq'])]]);
  let n = 0;
  for (const ranges of streams.values()) {
    let upTo = 0;
    for (const [f, t] of ranges.sort((a, b) => a[0] - b[0])) {
      n += Math.max(0, t - Math.max(f, upTo));
      upTo = Math.max(upTo, t);
    }
  }
  return n;
}

export type Engine = ReturnType<typeof createEngine>;
export { Crash, NotReady };
