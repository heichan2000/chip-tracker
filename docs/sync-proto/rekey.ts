// THROWAWAY PROTOTYPE for docs/2026-11-24-sync-and-operators-design.md §8. Not product code.
// The sync migration's planning step (named 002 here; 003 once the operator migration lands as 002) on the real schema (src/data/migrations/001-init.ts): the re-key map,
// the generic FK-driven re-key, and the backfills (base_event_id, setup_version_id, hlc, register writes,
// choice aliases). TypeScript plans; one transaction runs it all.
import iceman from '../../src/data/templates/iceman.json';
import lpdn2 from '../../src/data/templates/lpdn2.json';
import type { Row, SqlTransport, Statement } from '../../src/data/transport';
import { ids, K, nameKey, sha256, v5 } from './ids';

type Map2 = Map<string, Map<string, string>>;
const s = (r: Row, c: string) => String(r[c]);
const TEMPLATE_ITEMS: Record<string, Map<string, Set<string>>> = Object.fromEntries(
  [lpdn2, iceman].map((t) => [t.key, new Map(t.choiceLists.map((l) => [l.key, new Set(l.items.map((i) => i.key))]))]),
);

export interface RekeyPlan {
  map: Map2;
  /** Rows that share a natural key with another row and keep their random id (a deleted twin, a re-import). */
  kept: { tbl: string; id: string; key: string }[];
}

/**
 * Old id → new id per table. Rows that map to one id are grouped: the live row, else the first by rowid,
 * takes the deterministic id; the others keep their random ids. Nothing aborts and nothing is merged.
 */
export async function buildMap(t: SqlTransport): Promise<RekeyPlan> {
  const map: Map2 = new Map();
  const kept: RekeyPlan['kept'] = [];
  const assign = (tbl: string, rows: { id: string; key: string; live: boolean }[], idOf: (key: string) => string) => {
    const m = new Map<string, string>();
    map.set(tbl, m);
    const groups = new Map<string, typeof rows>();
    for (const r of rows) groups.set(r.key, [...(groups.get(r.key) ?? []), r]);
    for (const [key, g] of groups) {
      const winner = g.find((r) => r.live) ?? g[0]!;
      m.set(winner.id, idOf(key));
      for (const r of g) if (r !== winner) kept.push({ tbl, id: r.id, key });
    }
    return m;
  };
  const q = (sql: string, p: (string | number)[] = []) => t.query(sql, p);
  const nid = (tbl: string, old: string) => map.get(tbl)?.get(old) ?? old;

  const types = await q('SELECT id, name, deleted FROM chip_types ORDER BY rowid');
  assign('chip_types', types.map((r) => ({ id: s(r, 'id'), key: nameKey(s(r, 'name')), live: r['deleted'] === 0 })), (k) => v5('chip_type', k));

  const lists = await q('SELECT id, chip_type_id, stable_key FROM choice_lists ORDER BY rowid');
  assign('choice_lists', lists.map((r) => ({ id: s(r, 'id'), key: `${nid('chip_types', s(r, 'chip_type_id'))}\u001f${s(r, 'stable_key')}`, live: true })), (k) => ids.choiceList(...(k.split('\u001f') as [string, string])));

  // Items: a template item is keyed by its template key; a typed item by its label.
  const items = await q('SELECT i.id, i.list_id, i.key, i.label, i.hidden, l.stable_key AS list_key, ct.template_key FROM choice_items i JOIN choice_lists l ON l.id = i.list_id JOIN chip_types ct ON ct.id = l.chip_type_id ORDER BY i.rowid');
  assign(
    'choice_items',
    items.map((r) => {
      const list = nid('choice_lists', s(r, 'list_id'));
      const tpl = TEMPLATE_ITEMS[s(r, 'template_key')]?.get(s(r, 'list_key'))?.has(s(r, 'key'));
      return { id: s(r, 'id'), key: tpl ? `${list}\u001ftpl\u001f${s(r, 'key')}` : `${list}\u001flabel\u001f${nameKey(s(r, 'label'))}`, live: r['hidden'] === 0 };
    }),
    (k) => {
      const [list, kind, rest] = k.split('\u001f') as [string, string, string];
      return kind === 'tpl' ? ids.templateItem(list, rest) : ids.choiceItem(list, rest);
    },
  );

  assign('materials', (await q('SELECT id, name, deleted FROM materials ORDER BY rowid')).map((r) => ({ id: s(r, 'id'), key: nameKey(s(r, 'name')), live: r['deleted'] === 0 })), (k) => v5('material', k));
  assign('tool_types', (await q('SELECT id, stable_key FROM tool_types ORDER BY rowid')).map((r) => ({ id: s(r, 'id'), key: s(r, 'stable_key'), live: true })), (k) => v5('tool_type', k));
  assign(
    'fixtures',
    (await q('SELECT id, chip_type_id, label, deleted FROM fixtures ORDER BY rowid')).map((r) => ({ id: s(r, 'id'), key: `${nid('chip_types', s(r, 'chip_type_id'))}\u001f${nameKey(s(r, 'label'))}`, live: r['deleted'] === 0 })),
    (k) => v5('fixture', ...(k.split('\u001f') as [string, string])),
  );
  assign('records', (await q('SELECT c.record_id, c.chip_code, r.deleted FROM chips c JOIN records r ON r.id = c.record_id ORDER BY r.rowid')).map((r) => ({ id: s(r, 'record_id'), key: nameKey(s(r, 'chip_code')), live: r['deleted'] === 0 })), (k) => v5('chip', k));

  // Expected lists: the codes the list holds, in position order (the whole file is not stored on old lists).
  const els = await q('SELECT id, chip_type_id FROM expected_lists ORDER BY rowid');
  const elRows = [];
  for (const r of els) {
    const codes = (await q('SELECT c.chip_code FROM expected_chips e JOIN chips c ON c.record_id = e.chip_id WHERE e.list_id = ? ORDER BY e.position', [s(r, 'id')])).map((x) => s(x, 'chip_code'));
    elRows.push({ id: s(r, 'id'), key: ids.expectedList(nid('chip_types', s(r, 'chip_type_id')), codes), live: true });
  }
  assign('expected_lists', elRows, (k) => k);
  assign(
    'expected_chips',
    (await q('SELECT id, list_id, chip_id FROM expected_chips ORDER BY rowid')).map((r) => ({ id: s(r, 'id'), key: ids.expectedChip(nid('expected_lists', s(r, 'list_id')), nid('records', s(r, 'chip_id'))), live: true })),
    (k) => k,
  );
  // A v1 made from a template: its id is v5 of chip type, template key and a hash of its definitions, so
  // every laptop that made LPDN2 from one template before sync holds the same v1. A v1 from another
  // template, or edited by hand, hashes differently and stays its own version.
  const tplVersions = await q("SELECT v.id, v.chip_type_id, v.notes, ct.template_key FROM setup_versions v JOIN chip_types ct ON ct.id = v.chip_type_id WHERE v.version = 1 AND ct.template_key IS NOT NULL ORDER BY v.rowid");
  const vMap = new Map<string, string>();
  const defs: Record<string, { id: string; key: string; live: boolean }[]> = { step_defs: [], phase_defs: [], field_defs: [], layer_defs: [] };
  for (const v of tplVersions) {
    const vid = s(v, 'id');
    const steps = await q('SELECT id, stable_key, position, name, description, mode, role FROM step_defs WHERE setup_version_id = ? ORDER BY stable_key', [vid]);
    const phases = await q('SELECT p.id, s.stable_key AS step, p.stable_key, p.position, p.label, p.one_at_a_time FROM phase_defs p JOIN step_defs s ON s.id = p.step_def_id WHERE s.setup_version_id = ? ORDER BY s.stable_key, p.stable_key', [vid]);
    const fields = await q('SELECT f.id, f.stable_key, f.scope, s.stable_key AS step, f.label, f.type, f.unit, f.spec_min, f.spec_max, f.options_json, f.role, f.binding, f.sort, f.hidden FROM field_defs f LEFT JOIN step_defs s ON s.id = f.step_def_id WHERE f.setup_version_id = ? ORDER BY f.stable_key', [vid]);
    const layers = await q('SELECT l.id, l.stable_key, l.position, l.label, m.name AS material FROM layer_defs l LEFT JOIN materials m ON m.id = l.material_id WHERE l.setup_version_id = ? ORDER BY l.stable_key', [vid]);
    const strip = (rows: Row[]) => rows.map(({ id: _id, ...rest }) => rest);
    const hash = sha256(JSON.stringify({ notes: v['notes'], steps: strip(steps), phases: strip(phases), fields: strip(fields), layers: strip(layers).map((l) => ({ ...l, material: l['material'] == null ? null : nameKey(String(l['material'])) })) }));
    const nv = ids.templateVersion(nid('chip_types', s(v, 'chip_type_id')), s(v, 'template_key'), hash);
    vMap.set(vid, nv);
    for (const r of steps) defs['step_defs']!.push({ id: s(r, 'id'), key: v5('step_def', nv, s(r, 'stable_key')), live: true });
    for (const r of phases) defs['phase_defs']!.push({ id: s(r, 'id'), key: v5('phase_def', nv, s(r, 'step'), s(r, 'stable_key')), live: true });
    for (const r of fields) defs['field_defs']!.push({ id: s(r, 'id'), key: v5('field_def', nv, s(r, 'stable_key')), live: true });
    for (const r of layers) defs['layer_defs']!.push({ id: s(r, 'id'), key: v5('layer_def', nv, s(r, 'stable_key')), live: true });
  }
  assign('setup_versions', [...vMap].map(([id, key]) => ({ id, key, live: true })), (k) => k);
  for (const [tbl, rows] of Object.entries(defs)) assign(tbl, rows, (k) => k);
  const tplRecipes = await q("SELECT r.id, r.chip_type_id, r.step_key, r.values_json, r.change_note, ct.template_key FROM recipes r JOIN chip_types ct ON ct.id = r.chip_type_id WHERE r.version = 1 AND ct.template_key IS NOT NULL ORDER BY r.rowid");
  assign('recipes', tplRecipes.map((r) => ({ id: s(r, 'id'), key: v5('recipe', nid('chip_types', s(r, 'chip_type_id')), 'template', s(r, 'template_key'), s(r, 'step_key'), sha256(`${r['values_json']}\u001f${r['change_note']}`)), live: true })), (k) => k);

  for (const m of map.values()) for (const [o, n] of [...m]) if (o === n) m.delete(o);
  return { map, kept };
}

/** The generic re-key: every column that references a re-keyed table, found by PRAGMA foreign_key_list. */
export async function planRekey(t: SqlTransport, map: Map2): Promise<Statement[]> {
  const tables = (await t.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")).map((r) => s(r, 'name'));
  const out: Statement[] = [{ sql: 'PRAGMA defer_foreign_keys = ON' }, { sql: 'CREATE TEMP TABLE rekey (tbl TEXT NOT NULL, old TEXT NOT NULL, new TEXT NOT NULL, PRIMARY KEY (tbl, old))' }];
  for (const [tbl, x] of map) for (const [o, n] of x) out.push({ sql: 'INSERT INTO rekey VALUES (?, ?, ?)', params: [tbl, o, n] });
  const sub = (tbl: string, col: string) => `(SELECT new FROM rekey WHERE tbl = '${tbl}' AND old = ${col})`;
  const has = (tbl: string, col: string) => `${col} IN (SELECT old FROM rekey WHERE tbl = '${tbl}')`;
  for (const child of tables) {
    for (const fk of await t.query(`PRAGMA foreign_key_list(${child})`)) {
      const parent = s(fk, 'table');
      if (!map.has(parent)) continue;
      const col = s(fk, 'from');
      out.push({ sql: `UPDATE ${child} SET ${col} = ${sub(parent, col)} WHERE ${has(parent, col)}` });
    }
  }
  for (const tbl of map.keys()) out.push({ sql: `UPDATE ${tbl} SET id = ${sub(tbl, 'id')} WHERE ${has(tbl, 'id')}` });
  out.push({ sql: 'DROP TABLE temp.rekey' });
  return out;
}

/** Tables with a wall time to seed the hlc from, and that time's column. field_values is WITHOUT ROWID and gets none. */
const HLC_FROM: Record<string, string> = {
  chip_types: 'created_at', setup_versions: 'created_at', materials: 'created_at', layer_defs: 'created_at', step_defs: 'created_at',
  phase_defs: 'created_at', choice_lists: 'created_at', choice_items: 'created_at', field_defs: 'created_at', fixtures: 'created_at',
  tool_types: 'created_at', tools: 'created_at', recipes: 'created_at', records: 'created_at', runs: 'started_at', chip_events: 'at',
  value_edits: 'edited_at', expected_lists: 'created_at', expected_chips: 'created_at', photos: 'created_at', saved_views: 'created_at',
};

/**
 * setup_versions and recipes lose their table-level UNIQUE on the version number (two devices can both
 * make a v2). SQLite can only drop it by rebuilding the table. Foreign keys stay on: they are deferred,
 * the old rows are copied with their rowids, and the commit checks every reference.
 */
const SYNC = 'created_at TEXT NOT NULL, updated_at TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0';
const rebuild = (tbl: string, create: string, cols: string) => [
  `CREATE TEMP TABLE copy_${tbl} AS SELECT rowid AS rid, ${cols} FROM ${tbl}`,
  `DROP TABLE ${tbl}`,
  create,
  `INSERT INTO ${tbl} (rowid, ${cols}) SELECT rid, ${cols} FROM temp.copy_${tbl} ORDER BY rid`,
  `DROP TABLE temp.copy_${tbl}`,
];
const REBUILD = [
  'PRAGMA defer_foreign_keys = ON',
  ...rebuild(
    'setup_versions',
    `CREATE TABLE setup_versions (id TEXT PRIMARY KEY, chip_type_id TEXT NOT NULL REFERENCES chip_types(id), version INTEGER NOT NULL, notes TEXT, ${SYNC}, based_on_id TEXT REFERENCES setup_versions(id), hlc INTEGER)`,
    'id, chip_type_id, version, notes, created_at, updated_at, device_id, deleted',
  ),
  'CREATE INDEX setup_versions_by_type ON setup_versions(chip_type_id, version)',
  ...rebuild(
    'recipes',
    `CREATE TABLE recipes (id TEXT PRIMARY KEY, chip_type_id TEXT NOT NULL REFERENCES chip_types(id), step_key TEXT NOT NULL, version INTEGER NOT NULL, values_json TEXT NOT NULL, change_note TEXT, ${SYNC}, based_on_id TEXT REFERENCES recipes(id), hlc INTEGER)`,
    'id, chip_type_id, step_key, version, values_json, change_note, created_at, updated_at, device_id, deleted',
  ),
  'CREATE INDEX recipes_by_type ON recipes(chip_type_id, step_key, version)',
];

/** Columns and tables 002 adds (only those the prototype needs; the design lists the rest). */
export const SCHEMA_002: string[] = [
  ...REBUILD,
  'CREATE TABLE operators (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, device_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0)',
  'CREATE TABLE sync_sets (id TEXT PRIMARY KEY, tbl TEXT NOT NULL, row_id TEXT NOT NULL, col TEXT NOT NULL, value TEXT, base_ids TEXT NOT NULL, head_event_id TEXT, hlc INTEGER NOT NULL, at TEXT NOT NULL, device_id TEXT NOT NULL, operator_id TEXT REFERENCES operators(id))',
  'CREATE INDEX sync_sets_by_row ON sync_sets(tbl, row_id, col)',
  'CREATE TABLE choice_aliases (id TEXT PRIMARY KEY, list_id TEXT NOT NULL REFERENCES choice_lists(id), key TEXT NOT NULL, item_id TEXT NOT NULL REFERENCES choice_items(id))',
  'ALTER TABLE chip_events ADD COLUMN base_event_id TEXT REFERENCES chip_events(id)',
  'ALTER TABLE chip_events ADD COLUMN setup_version_id TEXT REFERENCES setup_versions(id)',
  'ALTER TABLE value_edits ADD COLUMN base_ids TEXT',
  ...Object.keys(HLC_FROM).filter((tbl) => tbl !== 'setup_versions' && tbl !== 'recipes').map((tbl) => `ALTER TABLE ${tbl} ADD COLUMN hlc INTEGER`),
];

/**
 * The backfills, planned from the legacy rows (after the re-key map is known, so they use new ids):
 * - base_event_id: the previous event of the same chip in rowid order (insert order on one device).
 * - setup_version_id on events: the step record's version, else the chip's.
 * - hlc: per table in rowid order, a running max of wall time · K, so it is monotonic in insert order.
 * - value_edits.base_ids: the previous edit of the same record and field in rowid order.
 * - register writes for every legacy value a register now holds, deletes included.
 * - choice aliases: every old item key resolves to its item.
 */
export async function planBackfill(t: SqlTransport, deviceId: string, map: Map2): Promise<Statement[]> {
  const nid = (tbl: string, old: string | null) => (old == null ? null : (map.get(tbl)?.get(old) ?? old));
  const out: Statement[] = [];
  out.push({ sql: 'UPDATE chip_events SET base_event_id = (SELECT p.id FROM chip_events p WHERE p.chip_id = chip_events.chip_id AND p.rowid < chip_events.rowid ORDER BY p.rowid DESC LIMIT 1)' });
  out.push({ sql: 'UPDATE chip_events SET setup_version_id = COALESCE((SELECT r.setup_version_id FROM records r WHERE r.id = chip_events.step_record_id), (SELECT r.setup_version_id FROM records r WHERE r.id = chip_events.chip_id))' });
  out.push({ sql: "UPDATE value_edits SET base_ids = COALESCE((SELECT json_array(p.id) FROM value_edits p WHERE p.record_id = value_edits.record_id AND p.field_def_id = value_edits.field_def_id AND p.rowid < value_edits.rowid ORDER BY p.rowid DESC LIMIT 1), '[]')" });
  let last = 0;
  for (const [tbl, col] of Object.entries(HLC_FROM)) {
    let prev = 0;
    for (const r of await t.query(`SELECT rowid AS rid, ${col} AS w FROM ${tbl} ORDER BY rowid`)) {
      prev = Math.max(Date.parse(s(r, 'w')) * K, prev + 1);
      out.push({ sql: `UPDATE ${tbl} SET hlc = ? WHERE rowid = ?`, params: [prev, r['rid'] as number] });
    }
    last = Math.max(last, prev);
  }
  let n = 0;
  const set = (tbl: string, row: string, col: string, value: unknown, at: string) => {
    last += 1;
    out.push({ sql: 'INSERT INTO sync_sets (id, tbl, row_id, col, value, base_ids, hlc, at, device_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', params: [v5('sync_set', deviceId, 'legacy', String(++n)), tbl, row, col, JSON.stringify(value), '[]', last, at, deviceId] });
  };
  for (const r of await t.query('SELECT c.record_id, c.chip_code, c.chip_name, r.deleted, r.created_at FROM chips c JOIN records r ON r.id = c.record_id ORDER BY r.rowid')) {
    const id = nid('records', s(r, 'record_id'))!;
    set('chips', id, 'code', s(r, 'chip_code'), s(r, 'created_at'));
    if (r['chip_name'] != null) set('chips', id, 'name', s(r, 'chip_name'), s(r, 'created_at'));
  }
  for (const r of await t.query("SELECT id, updated_at FROM records WHERE deleted = 1 ORDER BY rowid")) set('records', nid('records', s(r, 'id'))!, 'deleted', 1, s(r, 'updated_at'));
  for (const r of await t.query('SELECT id, name, current_setup_version_id, deleted, updated_at FROM chip_types ORDER BY rowid')) {
    const id = nid('chip_types', s(r, 'id'))!;
    set('chip_types', id, 'name', s(r, 'name'), s(r, 'updated_at'));
    set('chip_types', id, 'current_setup', nid('setup_versions', r['current_setup_version_id'] as string | null), s(r, 'updated_at'));
    if (r['deleted']) set('chip_types', id, 'deleted', 1, s(r, 'updated_at'));
  }
  for (const r of await t.query('SELECT id, label, slots, deleted, updated_at FROM fixtures ORDER BY rowid')) {
    const id = nid('fixtures', s(r, 'id'))!;
    set('fixtures', id, 'label', s(r, 'label'), s(r, 'updated_at'));
    set('fixtures', id, 'slots', r['slots'], s(r, 'updated_at'));
    if (r['deleted']) set('fixtures', id, 'deleted', 1, s(r, 'updated_at'));
  }
  for (const r of await t.query('SELECT id, list_id, key, label, hidden, sort, updated_at FROM choice_items ORDER BY rowid')) {
    const id = nid('choice_items', s(r, 'id'))!;
    const list = nid('choice_lists', s(r, 'list_id'))!;
    set('choice_items', id, 'label', s(r, 'label'), s(r, 'updated_at'));
    set('choice_items', id, 'sort', r['sort'], s(r, 'updated_at'));
    if (r['hidden']) set('choice_items', id, 'hidden', 1, s(r, 'updated_at'));
    out.push({ sql: 'INSERT INTO choice_aliases (id, list_id, key, item_id) VALUES (?, ?, ?, ?)', params: [ids.choiceAlias(list, s(r, 'key')), list, s(r, 'key'), id] });
  }
  for (const r of await t.query('SELECT id, name, deleted, updated_at FROM materials ORDER BY rowid')) {
    const id = nid('materials', s(r, 'id'))!;
    set('materials', id, 'name', s(r, 'name'), s(r, 'updated_at'));
    if (r['deleted']) set('materials', id, 'deleted', 1, s(r, 'updated_at'));
  }
  for (const r of await t.query('SELECT id, name, updated_at FROM expected_lists ORDER BY rowid')) set('expected_lists', nid('expected_lists', s(r, 'id'))!, 'name', s(r, 'name'), s(r, 'updated_at'));
  return out;
}

/** Migration 002 in one transaction: schema, re-key, backfills. */
export async function migrate002(t: SqlTransport, deviceId: string) {
  const plan = await buildMap(t);
  const backfill = await planBackfill(t, deviceId, plan.map);
  const rekey = await planRekey(t, plan.map);
  const statements = [...SCHEMA_002.map((sql) => ({ sql })), ...rekey, ...backfill];
  await t.tx(statements);
  return { ...plan, statements: statements.length };
}
