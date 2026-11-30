/**
 * Every cache and card is a fold of the facts present (design sections 1 and 6). A local command and a
 * merge both end here: given the keys a transaction touched and the rows it brings in, this computes the
 * cache columns and the cards from the database plus those rows, so every device computes the same values.
 */
import { placeholders } from '../sql';
import type { Row, SqlTransport, SqlValue, Statement } from '../transport';
import { baseIds } from './capture';
import { byStamp, foldChip, register, type ChipFold, type Ev, type Write } from './fold';
import { registerOf, SYNCED } from './registry';

type Query = SqlTransport['query'];

/** Keys a transaction touched: chip ids, register keys (tbl␟row␟col) and value keys (record␟field). */
export interface Touched {
  chips: Set<string>;
  registers: Set<string>;
  values: Set<string>;
}

/** Rows going in with this transaction, by table. */
export type Incoming = Map<string, Row[]>;

/** Cache column values: table → primary key (columns joined by U+001F) → column → value. */
export type Caches = Map<string, Map<string, Record<string, SqlValue>>>;

export interface Card {
  key: string;
  kind: 'register' | 'fork' | 'value' | 'deleted';
  tbl: string;
  row_id: string;
  col: string | null;
  detail: string;
}

/** A fork picked one way stays a card row, so the timeline can mark its sides, but it no longer asks anyone anything. */
export const isOpenCard = (kind: string, detail: Record<string, unknown>) => !(kind === 'fork' && detail['how'] === 'picked');

export interface Recomputed {
  caches: Caches;
  /** Cache-only field_values rows a correction needs where the record's first value was blank. */
  valueRows: Row[];
  cards: Card[];
  /** Card scopes to clear before the cards are written: [kind, row_id, col]. */
  cleared: [Card['kind'], string, string | null][];
}

const SEP = '\u001f';
const LEAVE_OFF: Record<string, string> = { stand_by: 'stand_by', unmount: 'unmounted', remove_rework: 'rework', remove_fail: 'fail' };

export function emptyTouched(): Touched {
  return { chips: new Set(), registers: new Set(), values: new Set() };
}

/** The keys a set of rows touches. */
export function touchedBy(rows: Incoming, into: Touched = emptyTouched()): Touched {
  for (const r of rows.get('chip_events') ?? []) into.chips.add(String(r['chip_id']));
  for (const r of rows.get('run_slots') ?? []) into.chips.add(String(r['chip_id']));
  for (const r of rows.get('expected_chips') ?? []) into.chips.add(String(r['chip_id']));
  for (const r of rows.get('sync_sets') ?? []) {
    into.registers.add([r['tbl'], r['row_id'], r['col']].join(SEP));
    if ((r['tbl'] === 'chips' && r['col'] === 'pick') || (r['tbl'] === 'records' && r['col'] === 'deleted')) into.chips.add(String(r['row_id']));
  }
  for (const r of rows.get('value_edits') ?? []) into.values.add(`${String(r['record_id'])}${SEP}${String(r['field_def_id'])}`);
  return into;
}

async function rowsIn(q: Query, sql: string, ids: string[], params: SqlValue[] = []): Promise<Row[]> {
  const out: Row[] = [];
  for (let i = 0; i < ids.length; i += 400) {
    const chunk = ids.slice(i, i + 400);
    out.push(...(await q(sql.replace('%', placeholders(chunk.length)), [...chunk, ...params])));
  }
  return out;
}

/** Database rows plus incoming rows, the incoming ones winning on the same key. */
function withIncoming(db: Row[], incoming: Row[] | undefined, key: (r: Row) => string, keep: (r: Row) => boolean = () => true): Row[] {
  const m = new Map(db.map((r) => [key(r), r]));
  for (const r of incoming ?? []) if (keep(r)) m.set(key(r), r);
  return [...m.values()];
}

const toWrite = (r: Row, value: unknown): Write => ({ id: String(r['id']), hlc: Number(r['hlc']), device: String(r['device_id']), value, base: baseIds(r) });

export async function recompute(q: Query, touched: Touched, incoming: Incoming): Promise<Recomputed> {
  const caches: Caches = new Map();
  const put = (tbl: string, pk: string, values: Record<string, SqlValue>) => {
    const t = caches.get(tbl) ?? new Map<string, Record<string, SqlValue>>();
    caches.set(tbl, t);
    t.set(pk, { ...t.get(pk), ...values });
  };
  const cards: Card[] = [];
  const cleared: Recomputed['cleared'] = [];
  const sets = async (rowIds: string[]) => withIncoming(await rowsIn(q, 'SELECT * FROM sync_sets WHERE row_id IN (%)', rowIds), incoming.get('sync_sets'), (r) => String(r['id']));

  // ---------- Registers
  const regKeys = [...touched.registers].map((k) => k.split(SEP) as [string, string, string]);
  const regWrites = await sets([...new Set(regKeys.map((k) => k[1]))]);
  for (const [tbl, row, col] of regKeys) {
    const spec = registerOf(tbl, col);
    const writes = regWrites.filter((w) => w['tbl'] === tbl && w['row_id'] === row && w['col'] === col);
    const r = register(writes.map((w) => toWrite(w, JSON.parse(String(w['value'])))), spec.quiet as ((a: unknown, b: unknown) => boolean) | undefined);
    if (!r) continue;
    if (!spec.virtual) put(tbl, row, { [col]: r.value as SqlValue });
    if (col === 'pick') continue; // a pick's card is its fork
    cleared.push(['register', row, `${tbl}.${col}`]);
    if (r.conflict) {
      const heads = r.heads.map((h) => writes.find((w) => w['id'] === h)!).map((w) => ({ id: w['id'], value: JSON.parse(String(w['value'])), at: w['at'], device_id: w['device_id'], operator_id: w['operator_id'] }));
      cards.push({ key: `register${SEP}${tbl}${SEP}${row}${SEP}${col}`, kind: 'register', tbl, row_id: row, col: `${tbl}.${col}`, detail: JSON.stringify({ heads }) });
    }
  }

  // ---------- Chips: the event tree
  const chipIds = [...touched.chips];
  if (chipIds.length) {
    const events = withIncoming(await rowsIn(q, 'SELECT * FROM chip_events WHERE chip_id IN (%)', chipIds), incoming.get('chip_events'), (r) => String(r['id']), (r) => touched.chips.has(String(r['chip_id'])));
    const versionIds = [...new Set(events.map((e) => String(e['setup_version_id'])))];
    const versions = withIncoming(await rowsIn(q, 'SELECT id, chip_type_id FROM setup_versions WHERE id IN (%)', versionIds), incoming.get('setup_versions'), (r) => String(r['id']));
    const typeOf = new Map(versions.map((v) => [String(v['id']), String(v['chip_type_id'])]));
    const chipSets = await sets(chipIds);
    const slots = withIncoming(await rowsIn(q, 'SELECT run_id, slot, chip_id, off_status, off_at FROM run_slots WHERE chip_id IN (%)', chipIds), incoming.get('run_slots'), (r) => `${String(r['run_id'])}${SEP}${String(r['slot'])}`);
    const expected = withIncoming(await rowsIn(q, 'SELECT id, chip_id FROM expected_chips WHERE chip_id IN (%)', chipIds), incoming.get('expected_chips'), (r) => String(r['id']), (r) => touched.chips.has(String(r['chip_id'])));
    const runIds = [...new Set([...events.map((e) => e['run_id']), ...slots.map((s) => s['run_id'])].filter((x): x is string => typeof x === 'string'))];
    const runs = withIncoming(await rowsIn(q, 'SELECT id, recipe_id, started_at FROM runs WHERE id IN (%)', runIds), incoming.get('runs'), (r) => String(r['id']));
    const recipeOf = new Map(runs.map((r) => [String(r['id']), (r['recipe_id'] as string | null) ?? null]));

    for (const chip of chipIds) {
      const evRows = events.filter((e) => e['chip_id'] === chip);
      if (!evRows.length) continue;
      const evs: Ev[] = evRows.map((r) => ({
        id: String(r['id']),
        type: String(r['type']) as Ev['type'],
        reason: (r['reason_key'] as string | null) ?? null,
        run: (r['run_id'] as string | null) ?? null,
        slot: (r['slot'] as number | null) ?? null,
        base: (r['base_event_id'] as string | null) ?? null,
        chipType: typeOf.get(String(r['setup_version_id'])) ?? '',
        version: String(r['setup_version_id']),
        hlc: Number(r['hlc']),
        device: String(r['device_id']),
      }));
      const picks = chipSets.filter((w) => w['tbl'] === 'chips' && w['row_id'] === chip && w['col'] === 'pick').map((w) => toWrite(w, JSON.parse(String(w['value']))));
      const f = foldChip(evs, picks);
      const byId = new Map(evRows.map((r) => [String(r['id']), r]));
      const applied = f.applied.map((id) => byId.get(id)!);
      const lastMount = [...applied].reverse().find((e) => e['type'] === 'mount');
      const first = evRows.find((e) => e['id'] === f.applied[0]) ?? evRows.filter((e) => e['type'] === 'expect').sort((a, b) => Number(a['hlc']) - Number(b['hlc']))[0];
      const touchedAt = evRows.filter((e) => f.verdict[String(e['id'])] === 'applied').reduce((m, e) => (String(e['at']) > m ? String(e['at']) : m), '');
      put('chips', chip, {
        status: f.state ?? (first?.['to_status'] as string | null) ?? 'expected',
        run_id: f.placement.run,
        slot: f.placement.slot,
        recipe_id: lastMount ? (recipeOf.get(String(lastMount['run_id'])) ?? null) : null,
        head_event_id: f.head,
        ...(touchedAt ? { updated_at: touchedAt } : {}),
      });
      if (f.chipType && f.version) put('records', chip, { chip_type_id: f.chipType, setup_version_id: f.version });
      for (const e of evRows) put('chip_events', String(e['id']), { merge_state: f.verdict[String(e['id'])] ?? 'waiting' });
      const checkIn = applied[0] && (applied[0]['type'] === 'accept' || applied[0]['type'] === 'reject') ? String(applied[0]['at']) : null;
      for (const x of expected.filter((x) => x['chip_id'] === chip)) put('expected_chips', String(x['id']), { checked_in_at: checkIn });
      for (const s of slots.filter((x) => x['chip_id'] === chip)) put('run_slots', `${String(s['run_id'])}${SEP}${String(s['slot'])}`, slotOutcome(evRows, f, String(s['run_id']), Number(s['slot'])));
      chipCards(chip, f, evRows, chipSets, cards, cleared);
    }

    // A run ends when every slot is off: at the last chip's leaving time.
    const runSlots = withIncoming(await rowsIn(q, 'SELECT run_id, slot, off_status, off_at FROM run_slots WHERE run_id IN (%)', runIds), incoming.get('run_slots'), (r) => `${String(r['run_id'])}${SEP}${String(r['slot'])}`);
    for (const run of runs) {
      const id = String(run['id']);
      const mine = runSlots.filter((s) => s['run_id'] === id).map((s) => ({ ...s, ...caches.get('run_slots')?.get(`${id}${SEP}${String(s['slot'])}`) }));
      if (!mine.length) continue;
      const open = mine.some((s) => s['off_status'] == null);
      const times = mine.map((s) => s['off_at']).filter((x): x is string => typeof x === 'string');
      put('runs', id, { ended_at: open ? null : times.length ? times.reduce((a, b) => (b > a ? b : a)) : String(run['started_at']) });
    }
  }

  // ---------- Current values: the edits of a record's field
  const valueRows: Row[] = [];
  const valueKeys = [...touched.values].map((k) => k.split(SEP) as [string, string]);
  if (valueKeys.length) {
    const records = [...new Set(valueKeys.map((k) => k[0]))];
    const edits = withIncoming(await rowsIn(q, 'SELECT * FROM value_edits WHERE record_id IN (%)', records), incoming.get('value_edits'), (r) => String(r['id']));
    const have = withIncoming(await rowsIn(q, 'SELECT record_id, field_def_id, first_num, first_text, first_ref FROM field_values WHERE record_id IN (%)', records), incoming.get('field_values'), (r) => `${String(r['record_id'])}${SEP}${String(r['field_def_id'])}`);
    for (const [record, field] of valueKeys) {
      const mine = edits.filter((e) => e['record_id'] === record && e['field_def_id'] === field);
      const r = register(mine.map((e) => toWrite(e, [e['new_num'] ?? null, e['new_text'] ?? null, e['new_ref'] ?? null])), (a, b) => JSON.stringify(a) === JSON.stringify(b));
      if (!r) continue;
      const [num, text, ref] = r.value as SqlValue[];
      const pk = `${record}${SEP}${field}`;
      put('field_values', pk, { value_num: num ?? null, value_text: text ?? null, value_ref: ref ?? null });
      // A row that only caches corrections (the first value was blank) is stamped by the earliest first correction.
      const by = mine.filter((e) => !baseIds(e).length).sort((a, b) => byStamp(toWrite(a, 0), toWrite(b, 0)))[0] ?? mine[0]!;
      const row = have.find((h) => h['record_id'] === record && h['field_def_id'] === field);
      if (row && row['first_num'] == null && row['first_text'] == null && row['first_ref'] == null) put('field_values', pk, { device_id: String(by['device_id']), operator_id: (by['operator_id'] as string | null) ?? null });
      if (!row) {
        valueRows.push({ record_id: record, field_def_id: field, value_num: num ?? null, value_text: text ?? null, value_ref: ref ?? null, updated_at: String(by['edited_at']), device_id: String(by['device_id']), operator_id: (by['operator_id'] as string | null) ?? null });
      }
      cleared.push(['value', record, field]);
      if (r.conflict) {
        const heads = r.heads.map((h) => mine.find((e) => e['id'] === h)!).map((e) => ({ id: e['id'], value: [e['new_num'], e['new_text'], e['new_ref']], at: e['edited_at'], device_id: e['device_id'], operator_id: e['operator_id'] }));
        cards.push({ key: `value${SEP}${record}${SEP}${field}`, kind: 'value', tbl: 'field_values', row_id: record, col: field, detail: JSON.stringify({ heads }) });
      }
    }
  }
  return { caches, valueRows, cards, cleared };
}

/** Where a chip's mount on a run's slot ended: off by its applied leaving event, void if the mount lost a fork. */
function slotOutcome(evRows: Row[], f: ChipFold, run: string, slot: number): Record<string, SqlValue> {
  const mount = evRows.find((e) => e['type'] === 'mount' && e['run_id'] === run && e['slot'] === slot);
  if (!mount) return {};
  if (f.verdict[String(mount['id'])] !== 'applied') return { off_status: 'void', off_after_pass: null, off_at: null };
  const leave = evRows.find((e) => f.verdict[String(e['id'])] === 'applied' && LEAVE_OFF[String(e['type'])] && e['run_id'] === run && e['slot'] === slot);
  return leave ? { off_status: LEAVE_OFF[String(leave['type'])]!, off_after_pass: (leave['pass_no'] as number | null) ?? null, off_at: String(leave['at']) } : { off_status: null, off_after_pass: null, off_at: null };
}

function chipCards(chip: string, f: ChipFold, evRows: Row[], chipSets: Row[], cards: Card[], cleared: Recomputed['cleared']) {
  cleared.push(['fork', chip, null], ['deleted', chip, null]);
  const side = (id: string) => {
    const e = evRows.find((x) => x['id'] === id)!;
    return { id, type: e['type'], reason: e['reason_key'], run: e['run_id'], slot: e['slot'], at: e['at'], device_id: e['device_id'], operator_id: e['operator_id'] };
  };
  for (const k of f.forks) {
    cards.push({ key: `fork${SEP}${chip}${SEP}${k.from ?? 'root'}`, kind: 'fork', tbl: 'chips', row_id: chip, col: null, detail: JSON.stringify({ from: k.from, groups: k.groups.map((g) => g.map(side)), chosen: k.chosen, how: k.how }) });
  }
  // Deleted on one device while another logged on it: the delete names the head it saw.
  const del = chipSets.filter((w) => w['tbl'] === 'records' && w['row_id'] === chip && w['col'] === 'deleted');
  const r = register(del.map((w) => toWrite(w, JSON.parse(String(w['value'])))));
  if (r?.value === 1) {
    const winner = del.find((w) => w['id'] === r.heads.at(-1))!;
    if ((winner['head_event_id'] ?? null) !== f.head) {
      cards.push({ key: `deleted${SEP}${chip}`, kind: 'deleted', tbl: 'records', row_id: chip, col: null, detail: JSON.stringify({ deletedAt: winner['head_event_id'] ?? null, head: f.head, by: { at: winner['at'], device_id: winner['device_id'], operator_id: winner['operator_id'] } }) });
    }
  }
}

/** UPDATE statements for cache values of rows already in the database (or inserted earlier in the transaction). */
export function cacheUpdates(caches: Caches, skip: (tbl: string, pk: string) => boolean = () => false): Statement[] {
  const out: Statement[] = [];
  for (const [tbl, rows] of caches) {
    const pk = SYNCED[tbl]!.pk;
    for (const [key, values] of rows) {
      if (skip(tbl, key)) continue;
      const cols = Object.keys(values);
      if (!cols.length) continue;
      out.push({ sql: `UPDATE ${tbl} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE ${pk.map((c) => `${c} = ?`).join(' AND ')}`, params: [...cols.map((c) => values[c] ?? null), ...key.split(SEP)].map((v, i) => (i >= cols.length && pk[i - cols.length] === 'slot' ? Number(v) : v)) as SqlValue[] });
    }
  }
  return out;
}

/** Statements that write the recomputed cards and the cache-only value rows. */
export function cardAndValueStatements(r: Recomputed): Statement[] {
  const out: Statement[] = [];
  for (const [kind, row, col] of r.cleared) out.push({ sql: `DELETE FROM sync_cards WHERE kind = ? AND row_id = ?${col === null ? '' : ' AND col = ?'}`, params: col === null ? [kind, row] : [kind, row, col] });
  for (const c of r.cards) out.push({ sql: 'INSERT INTO sync_cards (key, kind, tbl, row_id, col, detail) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET detail = excluded.detail', params: [c.key, c.kind, c.tbl, c.row_id, c.col, c.detail] });
  for (const v of r.valueRows) {
    const cols = ['record_id', 'field_def_id', 'value_num', 'value_text', 'value_ref', 'updated_at', 'device_id', 'operator_id'];
    out.push({ sql: `INSERT INTO field_values (${cols.join(', ')}) VALUES (${placeholders(cols.length)})`, params: cols.map((c) => v[c] ?? null) });
  }
  return out;
}
