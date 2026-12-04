/**
 * The .ctsync file (design section 4): UTF-8 JSON Lines, a header, then one row per line. Every header
 * field is a function of the rows and the range, so rebuilding a range from the outbox gives the same bytes.
 */
import { sha256Hex } from '../identity';
import { MergeError, type Line } from './merge';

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

/** A file that is not whole: cut short, damaged, or not a Chip Tracker sync file. */
export class BadFile extends Error {}

/** Header valid, hash and row count hold. Anything else is BadFile. */
export function decodeFile(bytes: Uint8Array): SyncFile {
  let s: string;
  try {
    s = dec.decode(bytes);
  } catch {
    throw new BadFile('not UTF-8');
  }
  const nl = s.indexOf('\n');
  if (nl < 0) throw new BadFile('no header line');
  let h: Header;
  try {
    h = JSON.parse(s.slice(0, nl)) as Header;
  } catch {
    throw new BadFile('bad header');
  }
  const body = s.slice(nl + 1);
  if (h.format !== 'chip-tracker-sync' || h.v !== 2 || sha256Hex(body) !== h.sha256) throw new BadFile('hash mismatch');
  let lines: Line[];
  try {
    lines = body === '' ? [] : body.split('\n').map((l) => JSON.parse(l) as Line);
  } catch {
    throw new MergeError('a line is not JSON although the hash holds');
  }
  if (lines.length !== h.rows) throw new BadFile('row count mismatch');
  return { h, lines, body };
}

export const headerOf = (bytes: Uint8Array): Header => JSON.parse(new TextDecoder().decode(bytes).split('\n')[0]!) as Header;
