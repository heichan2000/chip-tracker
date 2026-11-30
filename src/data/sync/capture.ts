/**
 * Turns a command's planned statements into the statements of its one transaction (design section 4,
 * "Publishing"): every row inserted into a synced table gets an outbox row, every register write
 * becomes a sync_sets row naming the writes it replaces, and every chip event names the chip's head.
 * Planners stay pure; this is the only place that reads what the writer knew.
 */
import { insert, placeholders, uuid, type Planned, type RegisterWrite } from '../sql';
import type { Row, SqlTransport, SqlValue, Statement } from '../transport';
import { pkOf, registerOf, SYNCED, specOf, type TableSpec } from './registry';

type Query = SqlTransport['query'];

/** One file line: the payload and the stamps, in registry column order. */
export function lineOf(tbl: string, values: Record<string, unknown>): string {
  const spec = specOf(tbl, values);
  return JSON.stringify({ t: tbl, r: pick(values, spec.file), s: pick(values, spec.stamps) });
}

export function pick(values: Record<string, unknown>, cols: string[]): Record<string, SqlValue> {
  const out: Record<string, SqlValue> = {};
  for (const c of cols) out[c] = (values[c] ?? null) as SqlValue;
  return out;
}

/** Heads of a register or an edit chain: the writes no present write names as a base. */
export function heads(writes: { id: string; base: string[] }[]): string[] {
  const named = new Set(writes.flatMap((w) => w.base));
  return writes.filter((w) => !named.has(w.id)).map((w) => w.id);
}

export const baseIds = (r: Row): string[] => JSON.parse(String(r['base_ids'] ?? '[]')) as string[];

const INSERT_INTO = /^\s*INSERT\s+INTO\s+(\w+)/i;

async function rowsIn(q: Query, sql: string, ids: string[]): Promise<Row[]> {
  const out: Row[] = [];
  for (let i = 0; i < ids.length; i += 400) {
    const chunk = ids.slice(i, i + 400);
    out.push(...(await q(sql.replace('%', placeholders(chunk.length)), chunk)));
  }
  return out;
}

/** The statements of the transaction, and every row it inserts by table (what recompute folds in). */
export interface Captured {
  statements: Statement[];
  rows: Map<string, Row[]>;
}

export async function capture(q: Query, planned: Statement[]): Promise<Captured> {
  const items = planned as Planned[];
  for (const s of items) {
    const m = INSERT_INTO.exec(s.sql);
    if (m && SYNCED[m[1]!] && !s.row) throw new Error(`INSERT INTO ${m[1]} must go through insert() so it reaches the outbox`);
  }

  // Identity rows that already exist: the same key is the same row, so the insert is dropped (its payload must match).
  const present = new Set<string>();
  const restore = new Set<string>();
  const byTable = new Map<string, Planned[]>();
  for (const s of items) {
    if (!s.row || s.row.cache) continue;
    const spec = specOf(s.row.table, s.row.values);
    if (spec.identity) byTable.set(s.row.table, [...(byTable.get(s.row.table) ?? []), s]);
  }
  for (const [tbl, rows] of byTable) {
    const spec = SYNCED[tbl]!;
    const col = spec.pk[0]!;
    for (const r of await rowsIn(q, `SELECT * FROM ${tbl} WHERE ${col} IN (%)`, rows.map((s) => String(s.row!.values[col])))) {
      const mine = rows.find((s) => s.row!.values[col] === r[col])!;
      const have = specOf(tbl, r);
      if (JSON.stringify(pick(r, have.file)) !== JSON.stringify(pick(mine.row!.values, specOf(tbl, mine.row!.values).file))) {
        throw new Error(`identity row differs: ${tbl} ${String(r[col])}`);
      }
      present.add(`${tbl}\u001f${String(r[col])}`);
      if (r['deleted'] === 1) restore.add(`${tbl}\u001f${String(r[col])}`);
    }
  }

  // What the writer knew: chip heads, edit heads and register heads, from the database and from earlier in this transaction.
  const chipIds = new Set<string>();
  const editKeys = new Set<string>();
  const rowIds = new Set<string>();
  for (const s of items) {
    if (s.row?.table === 'chip_events') chipIds.add(String(s.row.values['chip_id']));
    if (s.row?.table === 'value_edits') editKeys.add(String(s.row.values['record_id']));
    if (s.write) {
      rowIds.add(s.write.rowId);
      if (s.write.headOfChip) chipIds.add(s.write.headOfChip);
    }
  }
  const chipHead = new Map<string, string | null>();
  for (const r of await rowsIn(q, 'SELECT record_id, head_event_id FROM chips WHERE record_id IN (%)', [...chipIds])) chipHead.set(String(r['record_id']), (r['head_event_id'] as string | null) ?? null);
  const edits = new Map<string, { id: string; base: string[] }[]>();
  for (const r of await rowsIn(q, 'SELECT id, record_id, field_def_id, base_ids FROM value_edits WHERE record_id IN (%)', [...editKeys])) {
    const k = `${String(r['record_id'])}\u001f${String(r['field_def_id'])}`;
    edits.set(k, [...(edits.get(k) ?? []), { id: String(r['id']), base: baseIds(r) }]);
  }
  const sets = new Map<string, { id: string; base: string[] }[]>();
  for (const r of await rowsIn(q, 'SELECT id, tbl, row_id, col, base_ids FROM sync_sets WHERE row_id IN (%)', [...rowIds])) {
    const k = `${String(r['tbl'])}\u001f${String(r['row_id'])}\u001f${String(r['col'])}`;
    sets.set(k, [...(sets.get(k) ?? []), { id: String(r['id']), base: baseIds(r) }]);
  }

  const out: Statement[] = [];
  const outbox: Statement[] = [];
  const rows = new Map<string, Row[]>();
  const note = (r: NonNullable<Planned['row']>) => rows.set(r.table, [...(rows.get(r.table) ?? []), r.values]);
  const keep = (s: Planned) => {
    if (s.row) note(s.row);
    if (s.row && !s.row.cache && SYNCED[s.row.table]) {
      outbox.push({ sql: 'INSERT INTO sync_outbox (tbl, line, hlc) VALUES (?, ?, ?)', params: [s.row.table, lineOf(s.row.table, s.row.values), Number(s.row.values['hlc'] ?? 0)] });
    }
    out.push({ sql: s.sql, params: s.params ?? [] });
  };
  for (const s of items) {
    if (s.write) {
      for (const st of expandWrite(s.write, sets, chipHead)) keep(st);
      continue;
    }
    const row = s.row;
    if (!row || row.cache) {
      if (row) note(row);
      out.push({ sql: s.sql, params: s.params ?? [] });
      continue;
    }
    const spec = specOf(row.table, row.values);
    if (spec.identity) {
      const k = `${row.table}\u001f${pkOf(spec, row.values)}`;
      if (present.has(k)) {
        // Making a row whose key matches a deleted row restores it (design section 3).
        if (restore.delete(k)) {
          const v = row.values;
          const w: RegisterWrite = { id: uuid(), tbl: row.table, rowId: pkOf(spec, v), col: 'deleted', value: 0, at: String(v['created_at'] ?? v['updated_at']), deviceId: String(v['device_id']), operatorId: (v['operator_id'] as string | null) ?? null, hlc: Number(v['hlc']) };
          for (const st of expandWrite(w, sets, chipHead)) keep(st);
        }
        continue;
      }
      present.add(k);
    }
    if (row.table === 'chip_events') {
      const chip = String(row.values['chip_id']);
      const values: Record<string, SqlValue> = { ...row.values, base_event_id: chipHead.get(chip) ?? null };
      chipHead.set(chip, String(values['id']));
      keep(insert('chip_events', values));
      continue;
    }
    if (row.table === 'value_edits') {
      const k = `${String(row.values['record_id'])}\u001f${String(row.values['field_def_id'])}`;
      const chain = edits.get(k) ?? [];
      const values: Record<string, SqlValue> = { ...row.values, base_ids: JSON.stringify(heads(chain).sort()) };
      edits.set(k, [...chain, { id: String(values['id']), base: heads(chain) }]);
      keep(insert('value_edits', values));
      continue;
    }
    keep(s);
  }
  return { statements: [...out, ...outbox], rows };
}

/** A register write: its sync_sets row and, unless the register is virtual, the update of its cache column. */
function expandWrite(w: RegisterWrite, sets: Map<string, { id: string; base: string[] }[]>, chipHead: Map<string, string | null>): Planned[] {
  const reg = registerOf(w.tbl, w.col);
  const k = `${w.tbl}\u001f${w.rowId}\u001f${w.col}`;
  const chain = sets.get(k) ?? [];
  const base = (w.base ?? heads(chain)).sort();
  sets.set(k, [...chain, { id: w.id, base }]);
  const row = {
    id: w.id,
    tbl: w.tbl,
    row_id: w.rowId,
    col: w.col,
    value: JSON.stringify(w.value),
    base_ids: JSON.stringify(base),
    head_event_id: w.headOfChip ? (chipHead.get(w.headOfChip) ?? null) : null,
    at: w.at,
    device_id: w.deviceId,
    operator_id: w.operatorId,
    hlc: w.hlc,
  };
  const out: Planned[] = [insert('sync_sets', row)];
  if (!reg.virtual) {
    const spec: TableSpec = SYNCED[w.tbl]!;
    out.push({ sql: `UPDATE ${w.tbl} SET ${w.col} = ? WHERE ${spec.pk[0]} = ?`, params: [w.value, w.rowId] });
  }
  return out;
}
