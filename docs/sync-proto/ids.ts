// THROWAWAY PROTOTYPE for docs/2026-11-24-sync-and-operators-design.md. Not product code.
// Deterministic ids (design §3) and the numeric hybrid logical clock (design §2).
import { createHash } from 'node:crypto';

const NS = Buffer.from('3f0c7d5e9a1b4c2d8e6f1a2b3c4d5e6f', 'hex');

/** UUIDv5 of the parts joined by U+001F. */
export function v5(...parts: string[]): string {
  const h = createHash('sha1').update(NS).update(parts.join('\u001f'), 'utf8').digest();
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

export const sha256 = (s: string | Uint8Array) => createHash('sha256').update(s).digest('hex');

/** The one normalization behind every natural key: NFC, trimmed, inner whitespace collapsed, Unicode lower case. */
export const nameKey = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

export const ids = {
  chip: (code: string) => v5('chip', nameKey(code)),
  chipType: (name: string) => v5('chip_type', nameKey(name)),
  fixture: (chipType: string, label: string) => v5('fixture', chipType, nameKey(label)),
  choiceList: (chipType: string, stableKey: string) => v5('choice_list', chipType, stableKey),
  /** A typed item: its label is its identity, so two different labels never share an id. */
  choiceItem: (list: string, label: string) => v5('choice_item', list, 'label', nameKey(label)),
  templateItem: (list: string, key: string) => v5('choice_item', list, 'tpl', key),
  /** Migration 002 only: an old slug key of a phone item, so old reason keys and choice values resolve. */
  choiceAlias: (list: string, key: string) => v5('choice_alias', list, key),
  /** The whole file's codes in file order: independent of what the importing device already holds. */
  expectedList: (chipType: string, codes: string[]) => v5('expected_list', chipType, sha256(codes.map(nameKey).join('\n'))),
  expectedChip: (list: string, chip: string) => v5('expected_chip', list, chip),
  templateVersion: (chipType: string, templateKey: string, templateHash: string) => v5('setup_version', chipType, 'template', templateKey, templateHash),
  operator: (name: string) => v5('operator', nameKey(name)),
};

/** slugKey with the µ fix: NFKD turns U+00B5 into U+03BC, so both map to u. Used only for field stable keys. */
export function slugKey(label: string, taken: Set<string>): string {
  const base =
    label
      .normalize('NFKD')
      .replace(/[µμ]/g, 'u')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'field';
  let k = base;
  for (let i = 2; taken.has(k); i++) k = `${base}_${i}`;
  return k;
}

// ---------------------------------------------------------------- HLC

/** Stamps per millisecond. The counter is bounded: past K it carries into the physical part. */
export const K = 1000;
export type Hlc = number;

/** One integer: max(wall · K, last + 1). Safe as a JS number until the year 2255. */
export const nextHlc = (last: Hlc, wallMs: number): Hlc => Math.max(wallMs * K, last + 1);
export const mergeHlc = (a: Hlc, b: Hlc): Hlc => Math.max(a, b);
export const hlcText = (h: Hlc) => `${new Date(Math.floor(h / K)).toISOString()}+${String(h % K).padStart(3, '0')}`;
