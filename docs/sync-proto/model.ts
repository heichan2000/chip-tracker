// THROWAWAY PROTOTYPE for docs/2026-11-24-sync-and-operators-design.md. Not product code.
// A device is its database: insert-once facts, an outbox, and a file layer that applies any valid file in
// any order. Rows whose parents have not arrived wait in `parked`. Every derived value is a fold of facts.
import { randomUUID } from 'node:crypto';
import { TRANSITIONS, type TransitionName } from '../../src/data/lifecycle';
import type { ChipStatus } from '../../src/data/types';
import { foldChip, register, type ChipFold, type RegisterState, type Write } from './fold';
import { hlcText, ids, mergeHlc, nameKey, nextHlc, sha256 } from './ids';

export class NotReady extends Error {}
export class Crash extends Error {}
export class MergeError extends Error {}

// ---------------------------------------------------------------- the fake Box folder

interface FFile {
  bytes: Uint8Array;
  mtime: number;
  onlineOnly: boolean;
}
export class FakeFolder {
  files = new Map<string, FFile>();
  /** Box Drive signed out or no network: online-only placeholders can't be read. */
  offline = false;
  now = () => 0;
  list(dir: string) {
    return [...this.files.entries()].filter(([p]) => p.startsWith(dir)).map(([path, f]) => ({ path, bytes: f.bytes.length, modifiedAt: f.mtime }));
  }
  exists(path: string) {
    return this.files.has(path);
  }
  read(path: string): Uint8Array {
    const f = this.files.get(path);
    if (!f) throw new NotReady(`missing ${path}`);
    if (f.onlineOnly && this.offline) throw new NotReady(`cloud provider not running: ${path}`);
    return f.bytes;
  }
  /** Partial file, flush, rename. A crash before the rename leaves only the partial file. */
  writeAtomic(path: string, bytes: Uint8Array, crashBeforeRename = false) {
    const partial = `${path.slice(0, path.lastIndexOf('/'))}/.partial-${randomUUID()}`;
    this.files.set(partial, { bytes, mtime: this.now(), onlineOnly: false });
    if (crashBeforeRename) throw new Crash('before rename');
    this.files.delete(partial);
    this.files.set(path, { bytes, mtime: this.now(), onlineOnly: false });
  }
  removeTree(prefix: string) {
    for (const p of [...this.files.keys()]) if (p.startsWith(prefix)) this.files.delete(p);
  }
}

// ---------------------------------------------------------------- facts

/** Stamps of a single-writer fact. Identity facts carry none: their payload is the key. */
interface S {
  hlc: number;
  device: string;
  at: string;
}
export type Fact =
  | ({ t: 'note'; id: string; ref: string | null } & S)
  | { t: 'chip_type'; id: string }
  | ({ t: 'setup_version'; id: string; chipType: string; number: number; basedOn: string | null; fields: string[]; tpl: string | null } & Partial<S>)
  | { t: 'fixture'; id: string; chipType: string }
  | { t: 'choice_list'; id: string; chipType: string; key: string }
  | { t: 'choice_item'; id: string; list: string }
  | { t: 'choice_alias'; id: string; list: string; key: string; item: string }
  | { t: 'chip'; id: string }
  | ({ t: 'event'; id: string; chip: string; type: TransitionName; reason: string | null; run: string | null; slot: number | null; base: string | null; version: string; chipType: string } & S)
  | ({ t: 'visit'; id: string; chip: string; version: string; values: Record<string, number | string | null> } & S)
  | ({ t: 'run'; id: string; fixture: string; chipType: string } & S)
  | ({ t: 'edit'; id: string; record: string; field: string; value: number | string | null; base: string[] } & S)
  | ({ t: 'set'; id: string; tbl: string; row: string; col: string; value: unknown; base: string[]; head?: string | null } & S)
  | { t: 'expected_list'; id: string; chipType: string }
  | { t: 'expected_chip'; id: string; list: string; chip: string; position: number };

type Of<T extends Fact['t']> = Extract<Fact, { t: T }>;

/** Foreign keys: a row goes in only when these are present (design §5, parking). */
function refs(f: Fact): string[] {
  switch (f.t) {
    case 'note':
      return f.ref ? [f.ref] : [];
    case 'setup_version':
    case 'fixture':
    case 'choice_list':
    case 'expected_list':
      return [f.chipType];
    case 'choice_item':
      return [f.list];
    case 'choice_alias':
      return [f.list, f.item];
    case 'event':
      return [f.chip, f.version, ...(f.run ? [f.run] : [])];
    case 'visit':
      return [f.chip, f.version];
    case 'run':
      return [f.fixture];
    case 'edit':
      return [f.record];
    case 'set':
      return [f.row];
    case 'expected_chip':
      return [f.list, f.chip];
    default:
      return [];
  }
}

/** Key-sorted JSON, so two payloads compare equal whatever order their keys were written in. */
function canon(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(canon).join(',')}]`;
  if (x && typeof x === 'object') return `{${Object.keys(x).sort().map((k) => `${JSON.stringify(k)}:${canon((x as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(x) ?? 'null';
}

// ---------------------------------------------------------------- files

export const SCHEMA = 2;
export interface Header {
  format: 'chip-tracker-sync';
  v: 2;
  schema: number;
  kind: 'changes' | 'dump';
  device: string;
  epoch: string;
  from: number;
  to: number;
  rows: number;
  hlc_max: number;
  sha256: string;
}
const enc = new TextEncoder();
const dec = new TextDecoder();

/** Every header field is a function of the rows and the range, so a rebuild gives the same bytes. */
export function encodeFile(h: Omit<Header, 'format' | 'v' | 'rows' | 'sha256'>, rows: Fact[]): Uint8Array {
  const body = rows.map((r) => JSON.stringify(r)).join('\n');
  const header: Header = { format: 'chip-tracker-sync', v: 2, schema: h.schema, kind: h.kind, device: h.device, epoch: h.epoch, from: h.from, to: h.to, rows: rows.length, hlc_max: h.hlc_max, sha256: sha256(body) };
  return enc.encode(JSON.stringify(header) + '\n' + body);
}
/** Header valid, hash and row count match. Anything else is NotReady: try again later. */
export function decodeFile(bytes: Uint8Array): { h: Header; rows: Fact[] } {
  const s = dec.decode(bytes);
  const nl = s.indexOf('\n');
  if (nl < 0) throw new NotReady('no header line');
  let h: Header;
  try {
    h = JSON.parse(s.slice(0, nl)) as Header;
  } catch {
    throw new NotReady('bad header');
  }
  const body = s.slice(nl + 1);
  if (h.format !== 'chip-tracker-sync' || sha256(body) !== h.sha256) throw new NotReady('hash mismatch');
  const rows = body === '' ? [] : body.split('\n').map((l) => JSON.parse(l) as Fact);
  if (rows.length !== h.rows) throw new NotReady('row count mismatch');
  return { h, rows };
}

const pad = (n: number) => String(n).padStart(10, '0');
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/** The only names a reader opens. Box conflict copies, partial files and anything else are ignored. */
export const NAME = new RegExp(`^devices/${UUID}/(?:\\d{4}-\\d{2}|relay/${UUID}|dump)/\\d{10}-\\d{10}-[0-9a-f]{12}\\.ctsync$`);
const headerOf = (bytes: Uint8Array) => JSON.parse(dec.decode(bytes).split('\n')[0]!) as Header;
export function filePath(writer: string, h: Header, sub: string) {
  return `devices/${writer}/${sub}/${pad(h.from)}-${pad(h.to)}-${h.sha256.slice(0, 12)}.ctsync`;
}
const monthOf = (h: Header) => hlcText(h.hlc_max).slice(0, 7);
const maxHlc = (rows: Fact[]) => rows.reduce((m, r) => Math.max(m, 'hlc' in r && typeof r.hlc === 'number' ? r.hlc : 0), 0);

// ---------------------------------------------------------------- a device

const HOUR = 3600_000;
type Own = { sha: string; device: string; epoch: string; from: number; to: number; kind: Header['kind'] };

/** Registers whose values only differ in case or spacing are not a conflict. */
const QUIET: Record<string, (a: unknown, b: unknown) => boolean> = {
  'chips.code': (a, b) => nameKey(String(a)) === nameKey(String(b)),
  'fixtures.label': (a, b) => nameKey(String(a)) === nameKey(String(b)),
  'choice_items.label': (a, b) => nameKey(String(a)) === nameKey(String(b)),
  'chip_types.name': (a, b) => nameKey(String(a)) === nameKey(String(b)),
  'expected_lists.name': () => true,
};

export class Device {
  // -------- the database: everything a snapshot holds
  epoch = randomUUID();
  facts = new Map<string, Fact>();
  parked = new Map<string, Fact>();
  outbox: { seq: number; fact: Fact }[] = [];
  publishedTo = 0;
  exportedTo = 0;
  exportedEpoch = '';
  /** Files this device wrote (own, relay, dump), with what it takes to write them again. */
  syncFiles = new Map<string, Own>();
  /** Body hashes of files merged or written. A file is applied once, whatever its name or folder. */
  applied = new Set<string>();
  /** Paths already read, so a poll skips them. */
  seen = new Map<string, string>();
  /** Applied ranges per writer stream, only for the gap display. */
  ranges = new Map<string, [number, number][]>();
  hlc = 0;
  // -------- next to the database
  localCopies = new Map<string, Uint8Array>();
  bad = new Map<string, { at: number; size: number; mtime: number }>();
  damaged = new Set<string>();
  ignored = 0;
  snapshots = 0;
  log: string[] = [];

  constructor(
    public folder: FakeFolder | null,
    public id: string,
    public label: string,
    public now: () => number,
    public clockOffsetMs = 0,
  ) {}

  get db() {
    return this.facts;
  }
  ids() {
    return [...this.facts.keys()].sort();
  }
  wall() {
    return this.now() + this.clockOffsetMs;
  }
  private stamp(): S {
    this.hlc = nextHlc(this.hlc, this.wall());
    return { hlc: this.hlc, device: this.id, at: new Date(this.wall()).toISOString() };
  }

  /** A local command: its rows go into the database and the outbox in one transaction. */
  private commit(rows: Fact[]) {
    const mine = new Map(rows.map((r) => [r.id, r]));
    for (const r of rows) {
      if (this.facts.has(r.id)) throw new Error(`${r.t} ${r.id} exists`);
      for (const p of refs(r)) if (!this.facts.has(p) && !mine.has(p)) throw new Error(`FK: ${r.t} -> ${p}`);
    }
    for (const r of rows) {
      this.facts.set(r.id, r);
      this.outbox.push({ seq: this.max() + 1, fact: r });
    }
  }

  // ======================================================== file layer

  max() {
    return this.outbox.at(-1)?.seq ?? 0;
  }
  build(from: number, to: number, device = this.id, epoch = this.epoch): Uint8Array {
    const rows = this.outbox.filter((o) => o.seq > from && o.seq <= to).map((o) => o.fact);
    return encodeFile({ schema: SCHEMA, kind: 'changes', device, epoch, from, to, hlc_max: maxHlc(rows) }, rows);
  }
  private own(path: string, bytes: Uint8Array) {
    const h = headerOf(bytes);
    this.syncFiles.set(path, { sha: sha256(bytes), device: h.device, epoch: h.epoch, from: h.from, to: h.to, kind: h.kind });
    this.applied.add(h.sha256);
    this.seen.set(path, h.sha256);
    this.addRange(h);
  }

  /** Publish: build, write partial, rename, record. `crash` stops at a step. */
  publish(opts: { crash?: 'beforeRename' | 'afterRename'; from?: number } = {}) {
    const from = opts.from ?? this.publishedTo;
    const to = this.max();
    if (to <= from) return null;
    const bytes = this.build(from, to);
    const path = filePath(this.id, headerOf(bytes), monthOf(headerOf(bytes)));
    this.folder!.writeAtomic(path, bytes, opts.crash === 'beforeRename');
    if (opts.crash === 'afterRename') throw new Crash('after rename, before sync_files/published_to');
    this.own(path, bytes);
    this.publishedTo = Math.max(this.publishedTo, to);
    return path;
  }

  /**
   * On start. A file in this device's current stream that it has no record of: if the outbox rebuilds
   * the same bytes, it is this device's own file from before a crash. If not, another install shares
   * the id and epoch: the caller takes a new id.
   */
  adoptOrClone(): 'adopted' | 'clone' | 'none' {
    for (const f of this.folder!.list(`devices/${this.id}/`)) {
      if (!NAME.test(f.path) || this.syncFiles.has(f.path) || !/\/\d{4}-\d{2}\//.test(f.path)) continue;
      let bytes: Uint8Array;
      let h: Header;
      try {
        bytes = this.folder!.read(f.path);
        h = decodeFile(bytes).h;
      } catch {
        continue;
      }
      if (h.device !== this.id || h.epoch !== this.epoch) continue; // a past self: read() merges it like any file
      if (Buffer.compare(Buffer.from(bytes), Buffer.from(this.build(h.from, h.to))) === 0) {
        this.own(f.path, bytes);
        this.publishedTo = Math.max(this.publishedTo, h.to);
        return 'adopted';
      }
      this.log.push(`clone: ${f.path} is in this device's stream but not in its outbox`);
      return 'clone';
    }
    return 'none';
  }

  /** A new stream: restore, clone, copied database. The whole outbox is published again under it. */
  newEpoch() {
    this.epoch = randomUUID();
    this.publishedTo = 0;
    if (this.folder) this.publish({ from: 0 });
  }
  newDeviceId() {
    const old = this.id;
    this.id = randomUUID();
    this.newEpoch();
    return old;
  }

  /** Poll: every readable file not seen yet, from every folder (this device's own included), any order. */
  read() {
    if (!this.folder) return;
    let ignored = 0;
    for (const f of this.folder.list('devices/')) {
      if (!NAME.test(f.path)) {
        ignored++;
        continue;
      }
      if (this.seen.has(f.path)) continue;
      let bytes: Uint8Array;
      let file: { h: Header; rows: Fact[] };
      try {
        bytes = this.folder.read(f.path);
        file = decodeFile(bytes);
        this.bad.delete(f.path);
        this.damaged.delete(f.path);
      } catch (e) {
        if (!(e instanceof NotReady)) throw e;
        const b = this.bad.get(f.path);
        if (!b || b.size !== f.bytes || b.mtime !== f.modifiedAt) this.bad.set(f.path, { at: this.now(), size: f.bytes, mtime: f.modifiedAt });
        else if (this.now() - b.at >= HOUR && !this.damaged.has(f.path)) {
          this.damaged.add(f.path); // shown in Sync status; still retried every poll; nothing waits on it
          this.log.push(`unreadable for 1 h: ${f.path}`);
        }
        continue;
      }
      // a relay copy this device wrote just before a crash: adopt it so the self-check keeps it
      const relay = f.path.startsWith(`devices/${this.id}/relay/`) && !this.syncFiles.has(f.path) ? { path: f.path, bytes } : undefined;
      this.applyFile(file, f.path, { relay });
    }
    this.ignored = ignored;
  }

  tryApply(file: { h: Header; rows: Fact[] }): boolean {
    return this.applyFile(file) === 'applied';
  }

  /**
   * One transaction (design §5). New rows join the parked rows; the rows whose parents are present or
   * going in with them go in (greatest fixpoint, so a chip and its first event go in together); the rest
   * stay parked. Nothing else gates a file.
   */
  applyFile(file: { h: Header; rows: Fact[] }, path?: string, opts: { relay?: { path: string; bytes: Uint8Array }; crashAt?: number } = {}): 'applied' | 'no-op' | 'held' {
    const { h, rows } = file;
    if (h.schema > SCHEMA) {
      this.log.push(`held: schema ${h.schema} file, update this laptop`);
      return 'held';
    }
    const recordRelay = () => {
      if (!opts.relay) return;
      this.localCopies.set(opts.relay.path, opts.relay.bytes);
      this.own(opts.relay.path, opts.relay.bytes);
    };
    if (this.applied.has(h.sha256)) {
      if (path) this.seen.set(path, h.sha256);
      recordRelay();
      return 'no-op';
    }
    const facts = new Map(this.facts);
    const parked = new Map(this.parked);
    for (const r of rows) {
      const have = facts.get(r.id) ?? parked.get(r.id);
      if (have) {
        if (canon(have) !== canon(r)) throw new MergeError(`identity payload differs: ${r.t} ${r.id}\n  have ${canon(have)}\n  file ${canon(r)}`);
        continue;
      }
      parked.set(r.id, r);
    }
    const going = new Map(parked);
    for (let changed = true; changed; ) {
      changed = false;
      const firsts = new Set([...going.values()].flatMap((x) => (x.t === 'event' || x.t === 'expected_chip' ? [x.chip] : [])));
      for (const [id, r] of going) {
        const ok = refs(r).every((p) => facts.has(p) || going.has(p)) && (r.t !== 'chip' || firsts.has(id));
        if (!ok) {
          going.delete(id);
          changed = true;
        }
      }
    }
    let k = 0;
    for (const [id, r] of going) {
      if (opts.crashAt === k++) throw new Crash(`merge crashed at statement ${k}`);
      facts.set(id, r);
      parked.delete(id);
    }
    // commit
    this.facts = facts;
    this.parked = parked;
    this.applied.add(h.sha256);
    if (path) this.seen.set(path, h.sha256);
    this.addRange(h);
    this.hlc = mergeHlc(this.hlc, h.hlc_max);
    recordRelay();
    return 'applied';
  }

  /** Laptop: Import a file. Check, snapshot, relay copy, then the merge. Importing again is safe. */
  importFile(bytes: Uint8Array, opts: { crash?: 'beforeRelay' | 'afterRelay' | 'afterCommit' } = {}) {
    const file = decodeFile(bytes);
    this.snapshots++;
    const path = filePath(this.id, file.h, `relay/${file.h.device}`);
    if (opts.crash === 'beforeRelay') throw new Crash('before the relay copy');
    if (!this.folder!.exists(path)) this.folder!.writeAtomic(path, bytes);
    if (opts.crash === 'afterRelay') throw new Crash('after the relay copy, before the merge commit');
    const r = this.applyFile(file, path, { relay: { path, bytes } });
    if (opts.crash === 'afterCommit') throw new Crash('after the merge commit');
    return r === 'no-op' ? 'already imported' : r;
  }

  /** On start and daily: every file this device wrote is still there, byte for byte, or it is written again. */
  selfCheck() {
    let rewrote = 0;
    for (const [p, o] of this.syncFiles) {
      let ok = false;
      try {
        ok = sha256(this.folder!.read(p)) === o.sha;
      } catch {
        ok = false;
      }
      if (ok) continue;
      const bytes = this.localCopies.get(p) ?? (o.kind === 'changes' ? this.build(o.from, o.to, o.device, o.epoch) : undefined);
      if (!bytes || sha256(bytes) !== o.sha) {
        this.log.push(`self-check: cannot rebuild ${p}`);
        continue;
      }
      this.folder!.writeAtomic(p, bytes);
      rewrote++;
    }
    if (rewrote) this.log.push(`self-check: wrote ${rewrote} missing file(s) again`);
    return rewrote;
  }

  /** Publish everything I hold: one file any device can rebuild from (a deleted folder, a retired laptop). */
  dumpAll() {
    const rows = [...this.facts.values(), ...this.parked.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
    const bytes = encodeFile({ schema: SCHEMA, kind: 'dump', device: this.id, epoch: this.epoch, from: 0, to: 0, hlc_max: maxHlc(rows) }, rows);
    const path = filePath(this.id, headerOf(bytes), 'dump');
    this.folder!.writeAtomic(path, bytes);
    this.localCopies.set(path, bytes);
    this.own(path, bytes);
    return path;
  }

  /** Phone: the rows since the last export, or everything after a new epoch. */
  exportChanges() {
    const from = this.exportedEpoch === this.epoch ? this.exportedTo : 0;
    const b = this.build(from, this.max());
    this.exportedTo = this.max();
    this.exportedEpoch = this.epoch;
    return b;
  }
  exportEverything() {
    return this.build(0, this.max());
  }

  private addRange(h: Header) {
    if (h.kind !== 'changes' || h.to <= h.from) return;
    const k = `${h.device}/${h.epoch}`;
    this.ranges.set(k, [...(this.ranges.get(k) ?? []), [h.from, h.to]]);
  }
  /** Sync status: rows this device knows exist but has not received. Information only, never a gate. */
  gaps(): string[] {
    const out: string[] = [];
    for (const [k, rs] of this.ranges) {
      let upTo = 0;
      for (const [f, t] of [...rs].sort((a, b) => a[0] - b[0])) {
        if (f > upTo) out.push(`${k.slice(0, 8)} rows ${upTo + 1}..${f}`);
        upTo = Math.max(upTo, t);
      }
    }
    return out;
  }

  private static readonly DB = ['id', 'epoch', 'facts', 'parked', 'outbox', 'publishedTo', 'exportedTo', 'exportedEpoch', 'syncFiles', 'applied', 'seen', 'ranges', 'hlc'] as const;
  snapshot() {
    return structuredClone(Object.fromEntries(Device.DB.map((k) => [k, this[k]]))) as Record<(typeof Device.DB)[number], unknown>;
  }
  /** A raw copy of another database file: same id, same epoch. */
  copyDb(s: ReturnType<Device['snapshot']>) {
    Object.assign(this, structuredClone(s));
  }
  /** Settings › Restore snapshot: the database goes back, and a new epoch starts. */
  restore(s: ReturnType<Device['snapshot']>) {
    this.copyDb(s);
    this.newEpoch();
  }

  // ======================================================== folds over facts

  private all<T extends Fact['t']>(t: T): Of<T>[] {
    return [...this.facts.values()].filter((f): f is Of<T> => f.t === t);
  }
  writes(tbl: string, row: string, col: string): Write[] {
    return this.all('set').filter((s) => s.tbl === tbl && s.row === row && s.col === col);
  }
  reg(tbl: string, row: string, col: string): RegisterState | null {
    return register(this.writes(tbl, row, col), QUIET[`${tbl}.${col}`]);
  }
  value<T>(tbl: string, row: string, col: string, dflt: T): T {
    return (this.reg(tbl, row, col)?.value as T | undefined) ?? dflt;
  }
  foldOf(chip: string): ChipFold {
    const evs = this.all('event').filter((e) => e.chip === chip);
    return foldChip(evs, this.writes('picks', chip, 'pick'));
  }
  versions(chipType: string) {
    return this.all('setup_version').filter((v) => v.chipType === chipType);
  }
  versionLabel(id: string | null) {
    const v = id ? this.facts.get(id) : undefined;
    return v?.t === 'setup_version' ? `v${v.number}` : '—';
  }
  reasonLabel(list: string, ref: string | null): string | null {
    if (!ref) return null;
    const alias = this.facts.get(ids.choiceAlias(list, ref));
    const item = this.facts.get(ref)?.t === 'choice_item' ? ref : alias?.t === 'choice_alias' ? alias.item : null;
    return item ? this.value('choice_items', item, 'label', ref) : ref;
  }
  currentValue(visit: string, field: string) {
    const v = this.facts.get(visit);
    const edits = this.all('edit').filter((e) => e.record === visit && e.field === field);
    const r = register(edits);
    return { value: r ? r.value : v?.t === 'visit' ? (v.values[field] ?? null) : null, conflict: r?.conflict ?? false };
  }

  /** Every cache and card, as the screens would show them. Two converged devices give equal views. */
  view() {
    const cards: string[] = [];
    const regCard = (tbl: string, row: string, col: string) => {
      const r = this.reg(tbl, row, col);
      if (r?.conflict) cards.push(`${tbl}.${col} ${row.slice(0, 8)}: ${r.heads.map((h) => JSON.stringify((this.facts.get(h) as Of<'set'>).value)).join(' vs ')}`);
    };
    const chips: Record<string, unknown> = {};
    for (const c of this.all('chip')) {
      const f = this.foldOf(c.id);
      for (const col of ['code', 'name', 'deleted']) regCard('chips', c.id, col);
      for (const k of f.forks) cards.push(`fork ${c.id.slice(0, 8)}: ${k.groups.map((g) => g.join('+')).join(' | ')} -> ${k.chosen} (${k.how})`);
      // deleted on one device while another logged on it: the delete names the head it saw
      const del = this.reg('chips', c.id, 'deleted');
      const delSet = del?.value ? (this.facts.get(del.heads.at(-1)!) as Of<'set'>) : null;
      if (delSet && delSet.head !== f.head) cards.push(`deleted while logged ${c.id.slice(0, 8)}: deleted at ${delSet.head?.slice(0, 8)}, logged up to ${f.head?.slice(0, 8)}`);
      chips[c.id] = {
        code: this.value('chips', c.id, 'code', '—'),
        name: this.value('chips', c.id, 'name', null),
        deleted: this.value('chips', c.id, 'deleted', 0),
        status: f.state,
        placement: f.placement,
        rework: f.rework,
        conflicts: f.conflicts,
        setupVersion: this.versionLabel(f.version),
        verdict: f.verdict,
      };
    }
    const fixtures: Record<string, unknown> = {};
    for (const x of this.all('fixture')) {
      for (const col of ['label', 'slots', 'deleted']) regCard('fixtures', x.id, col);
      fixtures[x.id] = { label: this.value('fixtures', x.id, 'label', '—'), slots: this.value('fixtures', x.id, 'slots', null), deleted: this.value('fixtures', x.id, 'deleted', 0) };
    }
    const chipTypes: Record<string, unknown> = {};
    for (const t of this.all('chip_type')) {
      regCard('chip_types', t.id, 'current_setup');
      chipTypes[t.id] = { name: this.value('chip_types', t.id, 'name', '—'), current: this.versionLabel(this.value('chip_types', t.id, 'current_setup', null)), versions: this.versions(t.id).map((v) => `${v.id.slice(0, 8)}:v${v.number}`).sort() };
    }
    const items: Record<string, string> = {};
    for (const i of this.all('choice_item')) {
      regCard('choice_items', i.id, 'label');
      items[i.id] = this.value('choice_items', i.id, 'label', '—');
    }
    const lists: Record<string, unknown> = {};
    for (const l of this.all('expected_list')) {
      const rows = this.all('expected_chip').filter((e) => e.list === l.id).sort((a, b) => a.position - b.position);
      lists[l.id] = { name: this.value('expected_lists', l.id, 'name', '—'), chips: rows.map((r) => [r.position, this.value('chips', r.chip, 'code', '—')]) };
    }
    const values: Record<string, unknown> = {};
    for (const v of this.all('visit')) {
      for (const field of new Set([...Object.keys(v.values), ...this.all('edit').filter((e) => e.record === v.id).map((e) => e.field)])) {
        const cv = this.currentValue(v.id, field);
        values[`${v.id}.${field}`] = cv.value;
        if (cv.conflict) cards.push(`value ${v.id.slice(0, 8)}.${field}`);
      }
    }
    return { chips, fixtures, chipTypes, items, lists, values, cards: cards.sort(), parked: this.parked.size };
  }
  factsDump() {
    return [...this.facts.values()].map(canon).sort();
  }

  // ======================================================== commands (local planners)

  private set(tbl: string, row: string, col: string, value: unknown): Fact {
    return { t: 'set', id: randomUUID(), tbl, row, col, value, base: this.reg(tbl, row, col)?.heads ?? [], ...this.stamp() };
  }
  private event(chip: string, type: TransitionName, o: { reason?: string | null; run?: string | null; slot?: number | null }): Of<'event'> {
    const f = this.foldOf(chip);
    if (!(TRANSITIONS[type].from as readonly (ChipStatus | null)[]).includes(f.state)) throw new Error(`can't ${type} a chip that is ${f.state ?? 'new'}`);
    const chipType = f.chipType!;
    const version = this.value('chip_types', chipType, 'current_setup', '');
    return { t: 'event', id: randomUUID(), chip, type, reason: o.reason ?? null, run: o.run ?? null, slot: o.slot ?? null, base: f.head, version, chipType, ...this.stamp() };
  }

  /** A generic fact with one parent, for the file-layer tests (adversary C's model). */
  write(ref: string | null = null) {
    const row: Of<'note'> = { t: 'note', id: randomUUID(), ref, ...this.stamp() };
    this.commit([row]);
    return row;
  }

  createChipType(name: string, template = 'lpdn2') {
    const id = ids.chipType(name);
    if (this.facts.has(id)) throw new Error(`${name} already exists`);
    const v = ids.templateVersion(id, template, sha256(`${template}@1`));
    const list = ids.choiceList(id, 'reject_reasons');
    this.commit([
      { t: 'chip_type', id },
      { t: 'setup_version', id: v, chipType: id, number: 1, basedOn: null, fields: ['above_square'], tpl: template },
      { t: 'choice_list', id: list, chipType: id, key: 'reject_reasons' },
      this.set('chip_types', id, 'name', name),
      this.set('chip_types', id, 'current_setup', v),
    ]);
    return id;
  }
  /** A new setup version. Its number is fixed now and never changes (design §3, versions). */
  saveSetup(chipType: string, fields: string[]) {
    const number = Math.max(0, ...this.versions(chipType).map((v) => v.number)) + 1;
    const v: Fact = { t: 'setup_version', id: randomUUID(), chipType, number, basedOn: this.value('chip_types', chipType, 'current_setup', null), fields, tpl: null, ...this.stamp() };
    this.commit([v, this.set('chip_types', chipType, 'current_setup', v.id)]);
    return v.id;
  }
  addFixture(chipType: string, label: string, slots: number) {
    const id = ids.fixture(chipType, label);
    if (this.facts.has(id) && !this.value('fixtures', id, 'deleted', 0)) throw new Error(`${label} already exists`);
    const rows: Fact[] = this.facts.has(id) ? [this.set('fixtures', id, 'deleted', 0)] : [{ t: 'fixture', id, chipType }];
    this.commit([...rows, this.set('fixtures', id, 'label', label.trim()), this.set('fixtures', id, 'slots', slots)]);
    return id;
  }
  setRegister(tbl: string, row: string, col: string, value: unknown) {
    this.commit([this.set(tbl, row, col, value)]);
  }
  addChoiceItem(list: string, label: string) {
    const l = label.trim();
    if (!l) throw new Error('name the option');
    const id = ids.choiceItem(list, l);
    if (!this.facts.has(id)) this.commit([{ t: 'choice_item', id, list }, this.set('choice_items', id, 'label', l)]);
    return id;
  }
  checkIn(code: string, chipType: string, result: 'accept' | 'reject', o: { reason?: string; values?: Record<string, number | string | null>; name?: string } = {}) {
    const chip = ids.chip(code);
    const exists = this.facts.has(chip);
    const known = exists ? this.foldOf(chip) : null;
    if (known?.chipType && known.chipType !== chipType) throw new Error(`${code} belongs to another chip type`);
    if (!(TRANSITIONS[result].from as readonly (ChipStatus | null)[]).includes(known?.state ?? null)) throw new Error(`can't ${result} a chip that is ${known?.state}`);
    const version = this.value('chip_types', chipType, 'current_setup', '');
    const rows: Fact[] = exists ? [] : [{ t: 'chip', id: chip }, this.set('chips', chip, 'code', code.trim())];
    if (exists && this.value('chips', chip, 'deleted', 0)) rows.push(this.set('chips', chip, 'deleted', 0));
    if (o.name != null) rows.push(this.set('chips', chip, 'name', o.name));
    const visit: Fact = { t: 'visit', id: randomUUID(), chip, version, values: o.values ?? {}, ...this.stamp() };
    const ev: Fact = { t: 'event', id: randomUUID(), chip, type: result, reason: o.reason ?? null, run: null, slot: null, base: known?.head ?? null, version, chipType, ...this.stamp() };
    this.commit([...rows, visit, ev]);
    return { chip, visit: visit.id, event: ev.id };
  }
  startRun(fixture: string, codes: (string | null)[]) {
    const fx = this.facts.get(fixture) as Of<'fixture'>;
    const run: Fact = { t: 'run', id: randomUUID(), fixture, chipType: fx.chipType, ...this.stamp() };
    const evs = codes.flatMap((c, i) => (c ? [this.event(ids.chip(c), 'mount', { run: run.id, slot: i + 1 })] : []));
    this.commit([run, ...evs]);
    return run.id;
  }
  leave(code: string, type: 'stand_by' | 'remove_rework' | 'remove_fail', reason: string | null = null) {
    const chip = ids.chip(code);
    const p = this.foldOf(chip).placement;
    const ev = this.event(chip, type, { reason, run: p.run, slot: p.slot });
    this.commit([ev]);
    return ev.id;
  }
  unmount(run: string) {
    const evs = this.all('chip').flatMap((c) => {
      const p = this.foldOf(c.id).placement;
      return p.run === run ? [this.event(c.id, 'unmount', { run, slot: p.slot })] : [];
    });
    this.commit(evs);
    return evs.map((e) => e.id);
  }
  final(code: string, type: 'final_pass' | 'final_pass_check_out' | 'final_rework' | 'final_fail', reason: string | null = null) {
    const ev = this.event(ids.chip(code), type, { reason });
    this.commit([ev]);
    return ev.id;
  }
  checkOut(code: string) {
    const ev = this.event(ids.chip(code), 'check_out', {});
    this.commit([ev]);
    return ev.id;
  }
  deleteChip(code: string) {
    const chip = ids.chip(code);
    this.commit([{ ...(this.set('chips', chip, 'deleted', 1) as Of<'set'>), head: this.foldOf(chip).head }]);
  }
  correct(visit: string, field: string, value: number | string | null) {
    const base = register(this.all('edit').filter((e) => e.record === visit && e.field === field))?.heads ?? [];
    this.commit([{ t: 'edit', id: randomUUID(), record: visit, field, value, base, ...this.stamp() }]);
  }
  /** Expected list: the identity is the whole file. Every code gets its row, known to this device or not. */
  importList(chipType: string, name: string, cells: string[]) {
    const codes = cells.map((c) => c.trim()).filter((c, i, a) => c && a.findIndex((x) => nameKey(x) === nameKey(c)) === i);
    const list = ids.expectedList(chipType, codes);
    const version = this.value('chip_types', chipType, 'current_setup', '');
    const rows: Fact[] = this.facts.has(list) ? [] : [{ t: 'expected_list', id: list, chipType }];
    rows.push(this.set('expected_lists', list, 'name', name));
    let created = 0;
    codes.forEach((code, i) => {
      const chip = ids.chip(code);
      if (!this.facts.has(chip)) {
        created++;
        rows.push({ t: 'chip', id: chip }, this.set('chips', chip, 'code', code), { t: 'event', id: randomUUID(), chip, type: 'expect', reason: null, run: null, slot: null, base: null, version, chipType, ...this.stamp() });
      }
      const ec = ids.expectedChip(list, chip);
      if (!this.facts.has(ec)) rows.push({ t: 'expected_chip', id: ec, list, chip, position: i + 1 });
    });
    this.commit(rows);
    return { list, codes, created };
  }
  /** Resolve a fork: a pick write. Two devices that pick differently leave both heads, and the card stays. */
  resolveFork(code: string, eventId: string) {
    const chip = ids.chip(code);
    const fork = this.foldOf(chip).forks.find((k) => k.groups.some((g) => g.includes(eventId)))!;
    const members = new Set(fork.groups.flat());
    const base = register(this.writes('picks', chip, 'pick').filter((p) => members.has(p.value as string)))?.heads ?? [];
    this.commit([{ t: 'set', id: randomUUID(), tbl: 'picks', row: chip, col: 'pick', value: eventId, base, ...this.stamp() }]);
  }

  /** For tests: legacy facts that migration 002 writes on the phone (aliases for old choice keys). */
  addLegacyAlias(list: string, key: string, item: string) {
    this.commit([{ t: 'choice_alias', id: ids.choiceAlias(list, key), list, key, item }]);
  }
}

/** Publish on every device, then read on every device, until nothing changes. */
export function exchange(ds: Device[], rounds = 3) {
  for (let i = 0; i < rounds; i++) {
    for (const d of ds) if (d.folder) d.publish();
    for (const d of ds) d.read();
  }
}
