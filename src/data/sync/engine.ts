/**
 * The file layer (design section 4): the phone exports its outbox as a file, the laptop imports it.
 * A file applies once, by its body hash, whatever its name.
 */
import { uuid } from '../sql';
import type { SqlTransport, Statement } from '../transport';
import type { SyncStatus } from '../types';
import { deviceLabels, type Labels } from './labels';
import { isOpenCard } from './recompute';
import { decodeFile, encodeFile, type SyncFile } from './format';
import { MergeError, type Line, type MergePlan } from './merge';

type Query = SqlTransport['query'];
const HOUR = 3600_000;

export interface EngineDeps {
  q: Query;
  tx(statements: Statement[]): Promise<void>;
  schema: number;
  device(): string;
  /** Merge in one transaction with `extra` statements (not queued: the adapter queues the engine's entry points). */
  merge(lines: Line[], src: string, extra: Statement[]): Promise<MergePlan>;
  snapshot(reason: string): Promise<unknown>;
  now(): number;
  /** This device's label (G1). */
  label(): Promise<string>;
  /** Before rows leave this device (an export): its label row goes with them. */
  beforeShip(): Promise<void>;
}

export type ImportCrash = 'beforeMerge' | 'afterCommit';

/** A crash the tests inject, so recovery can be checked at every step. */
export class Crash extends Error {}

export function createEngine(d: EngineDeps) {
  const q = d.q;
  let lastSnapshot: number | null = null;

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

  /** The file of outbox rows from < seq <= to, as this device wrote it. */
  async function build(from: number, to: number, ep: string): Promise<Uint8Array> {
    const rows = await q('SELECT line, hlc FROM sync_outbox WHERE seq > ? AND seq <= ? ORDER BY seq', [from, to]);
    const hlcMax = rows.reduce((m, r) => Math.max(m, Number(r['hlc'])), 0);
    return encodeFile({ schema: d.schema, kind: 'changes', device: d.device(), epoch: ep, from, to, hlc_max: hlcMax }, rows.map((r) => String(r['line'])));
  }

  /** Applies one file once: held if its schema is newer, a no-op if its body was applied, else one merge transaction. */
  async function applyFile(file: SyncFile, onPlan?: (p: MergePlan) => void): Promise<{ result: 'applied' | 'no-op' | 'held' } | { result: 'error'; error: string }> {
    if (file.h.schema > d.schema) return { result: 'held' };
    if ((await q('SELECT 1 FROM sync_applied WHERE body_sha = ?', [file.h.sha256])).length) return { result: 'no-op' };
    // One snapshot before the first merge of a session, then at most hourly (assumption 2).
    if (lastSnapshot === null || d.now() - lastSnapshot >= HOUR) {
      await d.snapshot('pre-sync');
      lastSnapshot = d.now();
    }
    const h = file.h;
    const applied: Statement = { sql: 'INSERT INTO sync_applied (body_sha, kind, device, epoch, from_seq, to_seq, hlc_max, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(body_sha) DO NOTHING', params: [h.sha256, h.kind, h.device, h.epoch, h.from, h.to, h.hlc_max, new Date(d.now()).toISOString()] };
    try {
      const plan = await d.merge(file.lines, `import:${h.sha256.slice(0, 12)}`, [applied]);
      onPlan?.(plan);
    } catch (e) {
      if (!(e instanceof MergeError)) throw e;
      return { result: 'error', error: e.message };
    }
    return { result: 'applied' };
  }

  /** Laptop: Import a file. Check it, snapshot, then merge. Importing again is a no-op. */
  async function importFile(bytes: Uint8Array, opts: { crash?: ImportCrash; onPlan?: (p: MergePlan) => void } = {}): Promise<{ result: 'applied' | 'already imported' | 'held' } | { result: 'error'; error: string }> {
    const file = decodeFile(bytes);
    await d.snapshot('pre-import');
    if (opts.crash === 'beforeMerge') throw new Crash('before the merge commit');
    const r = await applyFile(file, opts.onPlan);
    if (opts.crash === 'afterCommit') throw new Crash('after the merge commit');
    if (r.result === 'no-op') return { result: 'already imported' };
    return r.result === 'error' ? r : { result: r.result };
  }

  /** Phone: the rows since the last export (all of them after a new epoch, or with `everything`). */
  async function exportFile(everything = false): Promise<{ bytes: Uint8Array; to: number; epoch: string }> {
    await d.beforeShip();
    const ep = await epoch();
    const to = await maxSeq();
    const from = everything || (await meta('sync.exported_epoch')) !== ep ? 0 : Number((await meta('sync.exported_to')) ?? 0);
    return { bytes: await build(Math.min(from, to), to, ep), to, epoch: ep };
  }
  async function exported(to: number, ep: string) {
    await d.tx([setMeta('sync.exported_to', to), setMeta('sync.exported_epoch', ep), setMeta('sync.exported_at', new Date(d.now()).toISOString())]);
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

  async function status(): Promise<SyncStatus> {
    const me = d.device();
    const deviceLabel = await d.label();
    const labels = await deviceLabels(q, me, deviceLabel);
    return {
      deviceId: me,
      deviceLabel,
      lastExportAt: ((await meta('sync.exported_at')) as string | null) ?? null,
      outbox: await maxSeq(),
      exportedTo: Number((await meta('sync.exported_to')) ?? 0),
      parked: Number((await q('SELECT COUNT(*) AS n FROM sync_parked'))[0]?.['n'] ?? 0),
      cards: (await q('SELECT kind, detail FROM sync_cards')).filter((r) => isOpenCard(String(r['kind']), JSON.parse(String(r['detail'])) as Record<string, unknown>)).length,
      gaps: await gaps(labels),
    };
  }

  return { applyFile, importFile, exportFile, exported, gaps, status };
}

export type Engine = ReturnType<typeof createEngine>;
