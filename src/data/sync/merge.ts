/**
 * Merge (design section 5): a union of insert-once facts. The rows that go in are the largest set of
 * candidates (the file's new rows plus every parked row) whose parents are present or going in with them;
 * the rest wait in sync_parked. Caches and cards come from recompute, as for a local command.
 * Plain INSERT writes every row: a key already present was filtered out, so a failure is a real failure.
 */
import { placeholders } from '../sql';
import type { Row, SqlTransport, SqlValue, Statement } from '../transport';
import { pick } from './capture';
import { cacheUpdates, cardAndValueStatements, recompute, touchedBy, type Incoming } from './recompute';
import { pkOf, registerOf, specOf, SYNCED, TABLE_ORDER, type TableSpec } from './registry';

type Query = SqlTransport['query'];

/** One row of a file. */
export interface Line {
  t: string;
  r: Row;
  s: Row;
}

/** A file that breaks the format, or an identity row that differs from the one here: a bug, never kept silently. */
export class MergeError extends Error {}

export interface MergePlan {
  statements: Statement[];
  inserted: number;
  parked: number;
  hlcMax: number;
}

const SEP = '\u001f';
const keyOf = (l: Line) => `${l.t}${SEP}${pkOf(specOf(l.t, l.r), l.r)}`;
const sameKeys = (o: Row, cols: string[]) => Object.keys(o).length === cols.length && cols.every((c) => c in o);
/** Stamps order: the earliest (hlc, device_id) is kept. */
const earlier = (a: Row, b: Row) => Number(a['hlc'] ?? 0) - Number(b['hlc'] ?? 0) || String(a['device_id'] ?? '').localeCompare(String(b['device_id'] ?? '')) || JSON.stringify(a).localeCompare(JSON.stringify(b));

export function checkLine(l: Line): void {
  const spec = SYNCED[l.t];
  if (!spec || !l.r || !l.s) throw new MergeError(`unknown table ${String(l.t)}`);
  const s = specOf(l.t, l.r);
  if (!sameKeys(l.r, s.file) || !sameKeys(l.s, s.stamps)) throw new MergeError(`${l.t}: columns ${Object.keys(l.r).join(',')} / ${Object.keys(l.s).join(',')} are not the registry's`);
  if (l.t === 'sync_sets') registerOf(String(l.r['tbl']), String(l.r['col']));
}

async function rowsIn(q: Query, sql: string, ids: string[]): Promise<Row[]> {
  const out: Row[] = [];
  for (let i = 0; i < ids.length; i += 400) {
    const chunk = ids.slice(i, i + 400);
    out.push(...(await q(sql.replace('%', placeholders(chunk.length)), chunk)));
  }
  return out;
}

export async function planMerge(q: Query, fileLines: Line[], src: string, now: string): Promise<MergePlan> {
  for (const l of fileLines) checkLine(l);
  const parkedRows = await q('SELECT tbl, pk, line FROM sync_parked');
  const parkedLine = new Map(parkedRows.map((r) => [`${String(r['tbl'])}${SEP}${String(r['pk'])}`, String(r['line'])]));
  const parkedKeys = new Set(parkedLine.keys());
  const all = [...fileLines, ...parkedRows.map((r) => JSON.parse(String(r['line'])) as Line)];

  // One candidate per key; the same key twice must carry the same payload, and keeps the earliest stamps.
  const cand = new Map<string, Line>();
  for (const l of all) {
    const k = keyOf(l);
    const have = cand.get(k);
    if (!have) cand.set(k, l);
    else if (JSON.stringify(have.r) !== JSON.stringify(l.r)) throw new MergeError(`${l.t} ${k.split(SEP).slice(1).join(' ')}: two payloads for one key`);
    else if (earlier(l.s, have.s) < 0) cand.set(k, l);
  }

  // Present rows: an identity row must match, and keeps the earlier stamps.
  const statements: Statement[] = [{ sql: 'PRAGMA defer_foreign_keys = ON' }];
  const byTable = new Map<string, Line[]>();
  for (const l of cand.values()) byTable.set(l.t, [...(byTable.get(l.t) ?? []), l]);
  const present = new Set<string>();
  /** Present rows whose copy here carries earlier stamps: written once the operator they name is here. */
  const earlierStamps: Line[] = [];
  for (const [tbl, ls] of byTable) {
    const spec = SYNCED[tbl]!;
    const found = await rowsIn(q, `SELECT * FROM ${tbl} WHERE ${spec.pk[0]} IN (%)`, [...new Set(ls.map((l) => String(l.r[spec.pk[0]!])))]);
    const local = new Map(found.map((r) => [pkOf(spec, r), r]));
    for (const l of ls) {
      const pk = pkOf(spec, l.r);
      const r = local.get(pk);
      if (!r) continue;
      const s = specOf(tbl, r);
      if (JSON.stringify(pick(r, s.file)) !== JSON.stringify(l.r)) throw new MergeError(`identity payload differs: ${tbl} ${pk}\n  have ${JSON.stringify(pick(r, s.file))}\n  file ${JSON.stringify(l.r)}`);
      present.add(`${tbl}${SEP}${pk}`);
      const mine = pick(r, s.stamps);
      if (s.stamps.length && earlier(l.s, mine) < 0) earlierStamps.push(l);
    }
  }
  const pending = new Map([...cand].filter(([k]) => !present.has(k)));

  // What the pending rows need: their parents, a register's row and value, an identity row's first writes, a chip's first event.
  const need = new Map<string, Set<string>>();
  const want = (tbl: string, id: SqlValue) => {
    if (id == null) return;
    need.set(tbl, (need.get(tbl) ?? new Set()).add(String(id)));
  };
  const regTarget = (l: Line) => ({ tbl: String(l.r['tbl']), id: String(l.r['row_id']), reg: registerOf(String(l.r['tbl']), String(l.r['col'])) });
  const stampParents = (l: Line) => Object.entries(specOf(l.t, l.r).parents).filter(([col]) => col in l.s);
  for (const l of earlierStamps) for (const [col, parent] of stampParents(l)) want(parent, l.s[col] ?? null);
  for (const l of pending.values()) {
    const spec = specOf(l.t, l.r);
    for (const [col, parent] of Object.entries(spec.parents)) want(parent, l.r[col] ?? l.s[col] ?? null);
    if (l.t === 'sync_sets') {
      const { tbl, id, reg } = regTarget(l);
      want(tbl, id);
      if (reg.ref) want(reg.ref, JSON.parse(String(l.r['value'])) as SqlValue);
    }
  }
  const have = new Set<string>(present);
  for (const [tbl, idsNeeded] of need) {
    const col = SYNCED[tbl]!.pk[0]!;
    for (const r of await rowsIn(q, `SELECT ${col} AS k FROM ${tbl} WHERE ${col} IN (%)`, [...idsNeeded])) have.add(`${tbl}${SEP}${String(r['k'])}`);
  }
  const identityIds = [...pending.values()].filter((l) => specOf(l.t, l.r).identity).map((l) => pkOf(specOf(l.t, l.r), l.r));
  const writesHere = new Set((await rowsIn(q, 'SELECT tbl, row_id, col FROM sync_sets WHERE row_id IN (%)', identityIds)).map((r) => `${String(r['tbl'])}${SEP}${String(r['row_id'])}${SEP}${String(r['col'])}`));
  const firstHere = new Set((await rowsIn(q, 'SELECT chip_id FROM chip_events WHERE base_event_id IS NULL AND chip_id IN (%)', identityIds)).map((r) => String(r['chip_id'])));

  const going = new Map(pending);
  const isThere = (tbl: string, id: SqlValue) => id == null || have.has(`${tbl}${SEP}${String(id)}`) || going.has(`${tbl}${SEP}${String(id)}`);
  for (let changed = true; changed; ) {
    changed = false;
    const writesGoing = new Set<string>();
    const firstsGoing = new Set<string>();
    for (const l of going.values()) {
      if (l.t === 'sync_sets') writesGoing.add(`${String(l.r['tbl'])}${SEP}${String(l.r['row_id'])}${SEP}${String(l.r['col'])}`);
      if (l.t === 'chip_events' && l.r['base_event_id'] == null) firstsGoing.add(String(l.r['chip_id']));
    }
    for (const [k, l] of going) {
      const spec = specOf(l.t, l.r);
      let ok = Object.entries(spec.parents).every(([col, parent]) => isThere(parent, l.r[col] ?? l.s[col] ?? null));
      if (ok && l.t === 'sync_sets') {
        const { tbl, id, reg } = regTarget(l);
        ok = isThere(tbl, id) && (!reg.ref || isThere(reg.ref, JSON.parse(String(l.r['value'])) as SqlValue));
      }
      if (ok && spec.identity) {
        const pk = pkOf(spec, l.r);
        for (const reg of spec.registers) {
          const w = `${l.t}${SEP}${pk}${SEP}${reg.col}`;
          if (reg.dflt === undefined && !reg.virtual && !writesHere.has(w) && !writesGoing.has(w)) ok = false;
        }
        if (l.t === 'records' && !firstHere.has(pk) && !firstsGoing.has(pk)) ok = false;
      }
      if (!ok) {
        going.delete(k);
        changed = true;
      }
    }
  }

  // Earlier stamps of present rows, when what they name is here or going in; else they wait, parked.
  const stampsWait = new Map<string, Line>();
  for (const l of earlierStamps) {
    const spec = specOf(l.t, l.r);
    if (stampParents(l).every(([col, parent]) => isThere(parent, l.s[col] ?? null))) statements.push(updateRow(l.t, SYNCED[l.t]!, pkOf(spec, l.r), l.s));
    else stampsWait.set(keyOf(l), l);
  }

  // Caches of the rows going in, folded with what is here.
  const incoming: Incoming = new Map();
  for (const l of going.values()) incoming.set(l.t, [...(incoming.get(l.t) ?? []), { ...l.r, ...l.s }]);
  const r = await recompute(q, touchedBy(incoming), incoming);
  const goingKeys = new Set(going.keys());
  for (const tbl of TABLE_ORDER) {
    for (const l of incoming.get(tbl) ?? []) {
      const spec = specOf(tbl, l);
      const pk = pkOf(spec, l);
      const c = r.caches.get(tbl)?.get(pk) ?? {};
      const row: Row = { ...l };
      for (const reg of spec.registers) if (!reg.virtual) row[reg.col] = reg.col in c ? c[reg.col]! : (reg.dflt ?? null);
      for (const col of spec.caches) row[col] = col in c ? c[col]! : cacheDefault(tbl, col, l);
      for (const col of spec.local) row[col] = now;
      const cols = Object.keys(row);
      statements.push({ sql: `INSERT INTO ${tbl} (${cols.join(', ')}) VALUES (${placeholders(cols.length)})`, params: cols.map((x) => row[x] ?? null) });
    }
  }
  statements.push(...cacheUpdates(r.caches, (tbl, pk) => goingKeys.has(`${tbl}${SEP}${pk}`)), ...cardAndValueStatements(r));

  for (const k of [...goingKeys, ...present]) {
    if (!parkedKeys.has(k) || stampsWait.has(k)) continue;
    const [tbl, ...pk] = k.split(SEP);
    statements.push({ sql: 'DELETE FROM sync_parked WHERE tbl = ? AND pk = ?', params: [tbl!, pk.join(SEP)] });
  }
  let parked = 0;
  for (const [k, l] of [...pending, ...stampsWait]) {
    if (going.has(k)) continue;
    parked++;
    // A row parked twice (made on two devices) waits with the earliest stamps either copy carries.
    if (parkedKeys.has(k)) {
      if (parkedLine.get(k) !== JSON.stringify(l)) statements.push({ sql: 'UPDATE sync_parked SET line = ?, src = ? WHERE tbl = ? AND pk = ?', params: [JSON.stringify(l), src, l.t, k.split(SEP).slice(1).join(SEP)] });
      continue;
    }
    statements.push({ sql: 'INSERT INTO sync_parked (tbl, pk, line, src) VALUES (?, ?, ?, ?)', params: [l.t, k.split(SEP).slice(1).join(SEP), JSON.stringify(l), src] });
  }
  const hlcMax = fileLines.reduce((m, l) => Math.max(m, Number(l.s['hlc'] ?? 0)), 0);
  return { statements, inserted: going.size, parked, hlcMax };
}

/** A cache column with no fold to compute it yet: the value a fresh row starts with. */
function cacheDefault(tbl: string, col: string, l: Row): SqlValue {
  if (tbl === 'field_values') return l[col.replace('value_', 'first_')] ?? null;
  if (tbl === 'chip_events' && col === 'merge_state') return 'waiting';
  return null;
}

function updateRow(tbl: string, spec: TableSpec, pk: string, values: Row): Statement {
  const cols = Object.keys(values);
  const keys = pk.split(SEP);
  return { sql: `UPDATE ${tbl} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE ${spec.pk.map((c) => `${c} = ?`).join(' AND ')}`, params: [...cols.map((c) => values[c] ?? null), ...keys.map((k, i) => (spec.pk[i] === 'slot' ? Number(k) : k))] };
}
