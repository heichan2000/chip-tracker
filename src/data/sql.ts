import type { Ctx } from './ctx';
import type { Row, SqlValue, Statement } from './transport';

/** UUID v4 from getRandomValues (randomUUID needs a secure context; the Android webview may not be one). */
export function uuid(): string {
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** A register write before the adapter fills in what the writer knew (src/data/sync/capture.ts). */
export interface RegisterWrite {
  id: string;
  tbl: string;
  rowId: string;
  col: string;
  value: SqlValue;
  at: string;
  deviceId: string;
  operatorId: string | null;
  hlc: number;
  /** A chip delete stores the chip's head event, so a later event on another device shows a card. */
  headOfChip?: string;
  /** The writes this one replaces, when not every head of its register (a pick names only its fork's picks). */
  base?: string[];
}

/** A planned statement. The tags tell the adapter what to copy to the outbox; the transport ignores them. */
export interface Planned extends Statement {
  row?: { table: string; values: Record<string, SqlValue>; cache?: boolean };
  write?: RegisterWrite;
}

export function insert(table: string, row: Record<string, SqlValue>, opts: { cache?: boolean } = {}): Planned {
  const cols = Object.keys(row);
  return {
    sql: `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
    params: cols.map((c) => row[c] ?? null),
    row: { table, values: row, ...(opts.cache ? { cache: true } : {}) },
  };
}

/**
 * A register write (design section 1): a sync_sets row, plus the update of the column that caches it.
 * The writes it replaces (base_ids) are filled in when the command runs.
 */
export function set(ctx: Ctx, tbl: string, rowId: string, col: string, value: SqlValue, opts: { headOfChip?: string; base?: string[] } = {}): Planned {
  return { sql: '', write: { id: ctx.id(), tbl, rowId, col, value, at: ctx.now, deviceId: ctx.deviceId, operatorId: ctx.operatorId, hlc: ctx.hlc(), ...opts } };
}

export function update(table: string, set: Record<string, SqlValue>, where: Record<string, SqlValue>): Statement {
  const s = Object.keys(set);
  const w = Object.keys(where);
  return {
    sql: `UPDATE ${table} SET ${s.map((c) => `${c} = ?`).join(', ')} WHERE ${w.map((c) => `${c} = ?`).join(' AND ')}`,
    params: [...s.map((c) => set[c] ?? null), ...w.map((c) => where[c] ?? null)],
  };
}

export function placeholders(n: number): string {
  return Array.from({ length: n }, () => '?').join(', ');
}

export function str(row: Row, col: string): string {
  const v = row[col];
  if (typeof v !== 'string') throw new Error(`column ${col} is not text`);
  return v;
}

export function strOrNull(row: Row, col: string): string | null {
  const v = row[col];
  return v == null ? null : String(v);
}

export function num(row: Row, col: string): number {
  const v = row[col];
  if (typeof v !== 'number') throw new Error(`column ${col} is not a number`);
  return v;
}

export function numOrNull(row: Row, col: string): number | null {
  const v = row[col];
  return typeof v === 'number' ? v : null;
}
