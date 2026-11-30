/**
 * The .ctsync file (design section 4): UTF-8 JSON Lines, a header, then one row per line. Every header
 * field is a function of the rows and the range, so rebuilding a range from the outbox gives the same bytes.
 */
import { sha256Hex } from '../identity';
import { hlcText } from './hlc';
import { MergeError, type Line } from './merge';
import { NotReady } from './folder';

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

export interface SyncFile {
  h: Header;
  lines: Line[];
  body: string;
}

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

/** `body` is the rows' lines as the outbox stored them, joined by '\n'. */
export function encodeFile(h: Omit<Header, 'format' | 'v' | 'rows' | 'sha256'>, lines: string[]): Uint8Array {
  const body = lines.join('\n');
  const header: Header = { format: 'chip-tracker-sync', v: 2, schema: h.schema, kind: h.kind, device: h.device, epoch: h.epoch, from: h.from, to: h.to, rows: lines.length, hlc_max: h.hlc_max, sha256: sha256Hex(body) };
  return enc.encode(JSON.stringify(header) + '\n' + body);
}

/** Header valid, hash and row count hold. Anything else is NotReady: a partial or damaged file, read again later. */
export function decodeFile(bytes: Uint8Array): SyncFile {
  let s: string;
  try {
    s = dec.decode(bytes);
  } catch {
    throw new NotReady('not UTF-8');
  }
  const nl = s.indexOf('\n');
  if (nl < 0) throw new NotReady('no header line');
  let h: Header;
  try {
    h = JSON.parse(s.slice(0, nl)) as Header;
  } catch {
    throw new NotReady('bad header');
  }
  const body = s.slice(nl + 1);
  if (h.format !== 'chip-tracker-sync' || h.v !== 2 || sha256Hex(body) !== h.sha256) throw new NotReady('hash mismatch');
  let lines: Line[];
  try {
    lines = body === '' ? [] : body.split('\n').map((l) => JSON.parse(l) as Line);
  } catch {
    throw new MergeError('a line is not JSON although the hash holds');
  }
  if (lines.length !== h.rows) throw new NotReady('row count mismatch');
  return { h, lines, body };
}

export const headerOf = (bytes: Uint8Array): Header => JSON.parse(new TextDecoder().decode(bytes).split('\n')[0]!) as Header;

const pad = (n: number) => String(n).padStart(10, '0');
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/** The only names a reader opens. Box conflict copies, partial files and anything else are ignored. */
export const NAME = new RegExp(`^devices/${UUID}/(?:\\d{4}-\\d{2}|relay/${UUID}|dump)/\\d{10}-\\d{10}-[0-9a-f]{12}\\.ctsync$`);

export const fileName = (h: Header) => `${pad(h.from)}-${pad(h.to)}-${h.sha256.slice(0, 12)}.ctsync`;

/** devices/<writer>/<YYYY-MM | relay/<source> | dump>/<from>-<to>-<hash>.ctsync */
export function filePath(writer: string, h: Header, sub: 'month' | 'dump' | { relay: string }): string {
  const dir = sub === 'month' ? hlcText(h.hlc_max).slice(0, 7) : sub === 'dump' ? 'dump' : `relay/${sub.relay}`;
  return `devices/${writer}/${dir}/${fileName(h)}`;
}
