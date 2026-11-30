/**
 * Migration 003's planning step (design section 8, steps 6 and 7), run on the legacy rows before the
 * transaction: the re-key map, the generic re-key through PRAGMA foreign_key_list, and the backfills.
 * Rowid order is the insert order on one device, so links and clocks are backfilled in it.
 */
import { ids, nameKey, v5 } from '../identity';
import { definitionsHash, type NormalizedDefs } from '../setup';
import { K } from '../sync/hlc';
import { SYNCED, TABLE_ORDER } from '../sync/registry';
import iceman from '../templates/iceman.json';
import lpdn2 from '../templates/lpdn2.json';
import type { Row, SqlTransport, SqlValue, Statement } from '../transport';

type IdMap = Map<string, Map<string, string>>;
const s = (r: Row, c: string) => String(r[c]);
const TEMPLATE_ITEMS: Record<string, Map<string, Set<string>>> = Object.fromEntries(
  [lpdn2, iceman].map((t) => [t.key, new Map(t.choiceLists.map((l) => [l.key, new Set(l.items.map((i) => i.key))]))]),
);

export interface RekeyReport {
  /** Rows per table that took a deterministic id. */
  rekeyed: Record<string, number>;
  /** Rows that share a natural key with another row and keep their random id (a deleted twin, a re-import). */
  kept: { tbl: string; id: string; key: string }[];
  statements: number;
}

/**
 * Old id → new id per table. Rows that map to one id are grouped: the live row, else the first by rowid,
 * takes the deterministic id; the others keep their random ids. Nothing aborts and nothing is merged.
 */
export async function buildMap(t: SqlTransport): Promise<{ map: IdMap; kept: RekeyReport['kept']; typedItems: Map<string, { oldKey: string; list: string; device: string }> }> {
  const map: IdMap = new Map();
  const kept: RekeyReport['kept'] = [];
  const assign = (tbl: string, rows: { id: string; key: string; live: boolean }[], idOf: (key: string) => string) => {
    const m = map.get(tbl) ?? new Map<string, string>();
    map.set(tbl, m);
    const groups = new Map<string, typeof rows>();
    for (const r of rows) groups.set(r.key, [...(groups.get(r.key) ?? []), r]);
    for (const [key, g] of groups) {
      const winner = g.find((r) => r.live) ?? g[0]!;
      m.set(winner.id, idOf(key));
      for (const r of g) if (r !== winner) kept.push({ tbl, id: r.id, key });
    }
  };
  const q = (sql: string, p: SqlValue[] = []) => t.query(sql, p);
  const nid = (tbl: string, old: string) => map.get(tbl)?.get(old) ?? old;

  assign('chip_types', (await q('SELECT id, name, deleted FROM chip_types ORDER BY rowid')).map((r) => ({ id: s(r, 'id'), key: s(r, 'name'), live: r['deleted'] === 0 })).map((r) => ({ ...r, key: nameKey(r.key) })), (k) => v5('chip_type', k));
  assign(
    'choice_lists',
    (await q('SELECT id, chip_type_id, stable_key FROM choice_lists ORDER BY rowid')).map((r) => ({ id: s(r, 'id'), key: `${nid('chip_types', s(r, 'chip_type_id'))}\u001f${s(r, 'stable_key')}`, live: true })),
    (k) => ids.choiceList(...(k.split('\u001f') as [string, string])),
  );
  // A template item is keyed by its template key; a typed item by its label, and its key becomes its id.
  const typedItems = new Map<string, { oldKey: string; list: string; device: string }>();
  const items = await q(
    'SELECT i.id, i.list_id, i.key, i.label, i.hidden, i.deleted, i.device_id, l.stable_key AS list_key, ct.template_key FROM choice_items i JOIN choice_lists l ON l.id = i.list_id JOIN chip_types ct ON ct.id = l.chip_type_id ORDER BY i.rowid',
  );
  assign(
    'choice_items',
    items.map((r) => {
      const list = nid('choice_lists', s(r, 'list_id'));
      const tpl = TEMPLATE_ITEMS[s(r, 'template_key')]?.get(s(r, 'list_key'))?.has(s(r, 'key'));
      return { id: s(r, 'id'), key: tpl ? `${list}\u001ftpl\u001f${s(r, 'key')}` : `${list}\u001flabel\u001f${nameKey(s(r, 'label'))}`, live: r['hidden'] === 0 && r['deleted'] === 0 };
    }),
    (k) => {
      const [list, kind, rest] = k.split('\u001f') as [string, string, string];
      return kind === 'tpl' ? ids.templateItem(list, rest) : v5('choice_item', list, 'label', rest);
    },
  );
  for (const r of items) {
    const tpl = TEMPLATE_ITEMS[s(r, 'template_key')]?.get(s(r, 'list_key'))?.has(s(r, 'key'));
    if (!tpl) typedItems.set(s(r, 'id'), { oldKey: s(r, 'key'), list: nid('choice_lists', s(r, 'list_id')), device: s(r, 'device_id') });
  }
  assign('materials', (await q('SELECT id, name, deleted FROM materials ORDER BY rowid')).map((r) => ({ id: s(r, 'id'), key: nameKey(s(r, 'name')), live: r['deleted'] === 0 })), (k) => v5('material', k));
  assign('tool_types', (await q('SELECT id, stable_key FROM tool_types ORDER BY rowid')).map((r) => ({ id: s(r, 'id'), key: s(r, 'stable_key'), live: true })), (k) => ids.toolType(k));
  assign(
    'fixtures',
    (await q('SELECT id, chip_type_id, label, deleted FROM fixtures ORDER BY rowid')).map((r) => ({ id: s(r, 'id'), key: `${nid('chip_types', s(r, 'chip_type_id'))}\u001f${nameKey(s(r, 'label'))}`, live: r['deleted'] === 0 })),
    (k) => v5('fixture', ...(k.split('\u001f') as [string, string])),
  );
  assign('records', (await q('SELECT c.record_id, c.chip_code, r.deleted FROM chips c JOIN records r ON r.id = c.record_id ORDER BY r.rowid')).map((r) => ({ id: s(r, 'record_id'), key: nameKey(s(r, 'chip_code')), live: r['deleted'] === 0 })), (k) => v5('chip', k));

  // Expected lists: the codes the list holds, in position order (old lists do not store the whole file).
  const lists = [];
  for (const r of await q('SELECT id, chip_type_id FROM expected_lists ORDER BY rowid')) {
    const codes = (await q('SELECT c.chip_code FROM expected_chips e JOIN chips c ON c.record_id = e.chip_id WHERE e.list_id = ? ORDER BY e.position', [s(r, 'id')])).map((x) => s(x, 'chip_code'));
    lists.push({ id: s(r, 'id'), key: ids.expectedList(nid('chip_types', s(r, 'chip_type_id')), codes), live: true });
  }
  assign('expected_lists', lists, (k) => k);
  assign(
    'expected_chips',
    (await q('SELECT id, list_id, chip_id FROM expected_chips ORDER BY rowid')).map((r) => ({ id: s(r, 'id'), key: ids.expectedChip(nid('expected_lists', s(r, 'list_id')), nid('records', s(r, 'chip_id'))), live: true })),
    (k) => k,
  );

  // A v1 made from a template takes the id a fresh install computes from the same definitions; one edited by hand hashes differently.
  const versions = await q('SELECT v.id, v.chip_type_id, v.notes, ct.template_key FROM setup_versions v JOIN chip_types ct ON ct.id = v.chip_type_id WHERE v.version = 1 AND ct.template_key IS NOT NULL ORDER BY v.rowid');
  const vRows: { id: string; key: string; live: boolean }[] = [];
  const defs: Record<string, { id: string; key: string; live: boolean }[]> = { step_defs: [], phase_defs: [], field_defs: [], layer_defs: [] };
  for (const v of versions) {
    const vid = s(v, 'id');
    const steps = await q('SELECT id, stable_key, position, name, description, mode, role FROM step_defs WHERE setup_version_id = ?', [vid]);
    const phases = await q('SELECT p.id, s.stable_key AS step, p.stable_key, p.position, p.label, p.one_at_a_time FROM phase_defs p JOIN step_defs s ON s.id = p.step_def_id WHERE s.setup_version_id = ?', [vid]);
    const fields = await q(
      'SELECT f.id, f.stable_key, f.scope, s.stable_key AS step, f.label, f.type, f.unit, f.spec_min, f.spec_max, f.options_json, f.role, f.binding, f.sort, f.hidden FROM field_defs f LEFT JOIN step_defs s ON s.id = f.step_def_id WHERE f.setup_version_id = ?',
      [vid],
    );
    const layers = await q('SELECT l.id, l.stable_key, l.position, l.label, m.name AS material FROM layer_defs l LEFT JOIN materials m ON m.id = l.material_id WHERE l.setup_version_id = ?', [vid]);
    const norm: NormalizedDefs = {
      notes: (v['notes'] as string | null) ?? null,
      steps: steps.map((r) => ({ stable_key: s(r, 'stable_key'), position: Number(r['position']), name: s(r, 'name'), description: (r['description'] as string | null) ?? null, mode: s(r, 'mode'), role: s(r, 'role') })),
      phases: phases.map((r) => ({ step: s(r, 'step'), stable_key: s(r, 'stable_key'), position: Number(r['position']), label: s(r, 'label'), one_at_a_time: Number(r['one_at_a_time']) })),
      fields: fields.map((r) => ({
        stable_key: s(r, 'stable_key'),
        scope: s(r, 'scope'),
        step: (r['step'] as string | null) ?? null,
        label: s(r, 'label'),
        type: s(r, 'type'),
        unit: (r['unit'] as string | null) ?? null,
        spec_min: (r['spec_min'] as number | null) ?? null,
        spec_max: (r['spec_max'] as number | null) ?? null,
        options_json: (r['options_json'] as string | null) ?? null,
        role: (r['role'] as string | null) ?? null,
        binding: (r['binding'] as string | null) ?? null,
        sort: Number(r['sort']),
        hidden: Number(r['hidden']),
      })),
      layers: layers.map((r) => ({ stable_key: s(r, 'stable_key'), position: Number(r['position']), label: (r['label'] as string | null) ?? null, material: r['material'] == null ? null : nameKey(s(r, 'material')) })),
    };
    const nv = ids.templateVersion(nid('chip_types', s(v, 'chip_type_id')), s(v, 'template_key'), definitionsHash(norm));
    vRows.push({ id: vid, key: nv, live: true });
    for (const r of steps) defs['step_defs']!.push({ id: s(r, 'id'), key: ids.stepDef(nv, s(r, 'stable_key')), live: true });
    for (const r of phases) defs['phase_defs']!.push({ id: s(r, 'id'), key: ids.phaseDef(nv, s(r, 'step'), s(r, 'stable_key')), live: true });
    for (const r of fields) defs['field_defs']!.push({ id: s(r, 'id'), key: ids.fieldDef(nv, s(r, 'stable_key')), live: true });
    for (const r of layers) defs['layer_defs']!.push({ id: s(r, 'id'), key: ids.layerDef(nv, s(r, 'stable_key')), live: true });
  }
  assign('setup_versions', vRows, (k) => k);
  for (const [tbl, rows] of Object.entries(defs)) assign(tbl, rows, (k) => k);
  const recipes = await q('SELECT r.id, r.chip_type_id, r.step_key, r.values_json, r.change_note, ct.template_key FROM recipes r JOIN chip_types ct ON ct.id = r.chip_type_id WHERE r.version = 1 AND ct.template_key IS NOT NULL ORDER BY r.rowid');
  assign(
    'recipes',
    recipes.map((r) => ({ id: s(r, 'id'), key: ids.templateRecipe(nid('chip_types', s(r, 'chip_type_id')), s(r, 'template_key'), s(r, 'step_key'), s(r, 'values_json'), (r['change_note'] as string | null) ?? null), live: true })),
    (k) => k,
  );

  for (const m of map.values()) for (const [o, n] of [...m]) if (o === n) m.delete(o);
  return { map, kept, typedItems };
}

/** The generic re-key: every column that references a re-keyed table, found by PRAGMA foreign_key_list. */
export async function planRekey(t: SqlTransport, map: IdMap): Promise<Statement[]> {
  const tables = (await t.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")).map((r) => s(r, 'name'));
  const out: Statement[] = [{ sql: 'CREATE TEMP TABLE rekey (tbl TEXT NOT NULL, old TEXT NOT NULL, new TEXT NOT NULL, PRIMARY KEY (tbl, old))' }];
  for (const [tbl, x] of map) for (const [o, n] of x) out.push({ sql: 'INSERT INTO temp.rekey VALUES (?, ?, ?)', params: [tbl, o, n] });
  const sub = (tbl: string, col: string) => `(SELECT new FROM temp.rekey WHERE tbl = '${tbl}' AND old = ${col})`;
  const has = (tbl: string, col: string) => `${col} IN (SELECT old FROM temp.rekey WHERE tbl = '${tbl}')`;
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

/** The wall time each table's hlc starts from. */
const HLC_FROM: Record<string, string> = {
  operators: 'created_at', chip_types: 'created_at', setup_versions: 'created_at', materials: 'created_at', layer_defs: 'created_at', step_defs: 'created_at',
  phase_defs: 'created_at', choice_lists: 'created_at', choice_items: 'created_at', field_defs: 'created_at', fixtures: 'created_at', tool_types: 'created_at',
  tools: 'created_at', recipes: 'created_at', records: 'created_at', chips: 'updated_at', runs: 'started_at', run_slots: 'updated_at', chip_events: 'at',
  value_edits: 'edited_at', expected_lists: 'created_at', expected_chips: 'created_at', photos: 'created_at', saved_views: 'created_at',
};

/**
 * The backfills, planned from the legacy rows with the new ids:
 * - chip_events.base_event_id: the chip's previous event in rowid order; setup_version_id: the step record's version, else the chip's.
 * - value_edits.base_ids: the previous edit of the same record and field in rowid order.
 * - field_values.first_*: the value before the first edit, else the value. A first value that an edit filled in is not a fact.
 * - hlc per table in rowid order: max(wall time × 1000, previous + 1), so it rises with insert order even where the clock stepped back.
 * - one register write for every legacy value a register now holds (from the registry), and the current recipe.
 * - one choice_aliases row for every typed item, whose key becomes its id.
 */
export async function planBackfill(t: SqlTransport, map: IdMap, typedItems: Map<string, { oldKey: string; list: string; device: string }>): Promise<Statement[]> {
  const nid = (tbl: string, old: SqlValue) => (old == null ? null : (map.get(tbl)?.get(String(old)) ?? String(old)));
  const out: Statement[] = [
    { sql: 'UPDATE chip_events SET base_event_id = (SELECT p.id FROM chip_events p WHERE p.chip_id = chip_events.chip_id AND p.rowid < chip_events.rowid ORDER BY p.rowid DESC LIMIT 1)' },
    { sql: 'UPDATE chip_events SET setup_version_id = COALESCE((SELECT r.setup_version_id FROM records r WHERE r.id = chip_events.step_record_id), (SELECT r.setup_version_id FROM records r WHERE r.id = chip_events.chip_id))' },
    { sql: "UPDATE value_edits SET base_ids = COALESCE((SELECT json_array(p.id) FROM value_edits p WHERE p.record_id = value_edits.record_id AND p.field_def_id = value_edits.field_def_id AND p.rowid < value_edits.rowid ORDER BY p.rowid DESC LIMIT 1), '[]')" },
    { sql: "UPDATE chips SET head_event_id = (SELECT e.id FROM chip_events e WHERE e.chip_id = chips.record_id AND e.type <> 'expect' ORDER BY e.rowid DESC LIMIT 1)" },
    {
      sql: `UPDATE field_values SET (first_num, first_text, first_ref) = (SELECT e.old_num, e.old_text, e.old_ref FROM value_edits e
            WHERE e.record_id = field_values.record_id AND e.field_def_id = field_values.field_def_id ORDER BY e.rowid LIMIT 1)
            WHERE EXISTS (SELECT 1 FROM value_edits e WHERE e.record_id = field_values.record_id AND e.field_def_id = field_values.field_def_id)`,
    },
    {
      sql: `UPDATE field_values SET first_num = value_num, first_text = value_text, first_ref = value_ref
            WHERE NOT EXISTS (SELECT 1 FROM value_edits e WHERE e.record_id = field_values.record_id AND e.field_def_id = field_values.field_def_id)`,
    },
  ];
  for (const [oldId, it] of typedItems) {
    const id = nid('choice_items', oldId)!;
    out.push({ sql: 'UPDATE choice_items SET key = id WHERE id = ?', params: [id] });
    out.push({ sql: 'INSERT INTO choice_aliases (id, list_id, from_device_id, key, item_id) VALUES (?, ?, ?, ?, ?)', params: [ids.choiceAlias(it.list, it.device, it.oldKey), it.list, it.device, it.oldKey, id] });
  }

  let last = 0;
  for (const [tbl, col] of Object.entries(HLC_FROM)) {
    let prev = 0;
    for (const r of await t.query(`SELECT rowid AS rid, ${col} AS w FROM ${tbl} ORDER BY rowid`)) {
      prev = Math.max(Date.parse(s(r, 'w')) * K, prev + 1);
      out.push({ sql: `UPDATE ${tbl} SET hlc = ? WHERE rowid = ?`, params: [prev, r['rid'] as number] });
    }
    last = Math.max(last, prev);
  }

  const write = (tbl: string, row: string, col: string, value: SqlValue, r: Row, head: SqlValue = null) => {
    last += 1;
    out.push({
      sql: 'INSERT INTO sync_sets (id, tbl, row_id, col, value, base_ids, head_event_id, at, device_id, operator_id, hlc) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      params: [v5('sync_set', s(r, 'device_id'), 'legacy', tbl, row, col), tbl, row, col, JSON.stringify(value), '[]', head, String(r['updated_at'] ?? r['created_at']), s(r, 'device_id'), (r['operator_id'] as string | null) ?? null, last],
    });
  };
  // The registry also names tables later migrations add (devices, 004); they hold no legacy values.
  const tables = new Set((await t.query("SELECT name FROM sqlite_master WHERE type = 'table'")).map((r) => String(r['name'])));
  for (const tbl of TABLE_ORDER) {
    const spec = SYNCED[tbl]!;
    const regs = spec.registers.filter((x) => !x.virtual);
    if (!regs.length || !tables.has(tbl)) continue;
    const pk = spec.pk[0]!;
    for (const r of await t.query(`SELECT * FROM ${tbl} ORDER BY rowid`)) {
      const row = nid(tbl === 'chips' ? 'records' : tbl, r[pk]!)!;
      for (const reg of regs) {
        const v = r[reg.col] ?? null;
        if (reg.dflt !== undefined && v === reg.dflt) continue;
        const value = reg.ref ? nid(reg.ref, v) : v;
        const head = tbl === 'records' && reg.col === 'deleted' && r['kind'] === 'chip' ? ((await t.query("SELECT id FROM chip_events WHERE chip_id = ? AND type <> 'expect' ORDER BY rowid DESC LIMIT 1", [r['id']!]))[0]?.['id'] ?? null) : null;
        write(tbl, row, reg.col, value, r, head);
      }
    }
  }
  // The current recipe was the highest version; now it is a register.
  for (const r of await t.query('SELECT r.* FROM recipes r WHERE r.deleted = 0 AND r.version = (SELECT MAX(x.version) FROM recipes x WHERE x.chip_type_id = r.chip_type_id AND x.step_key = r.step_key AND x.deleted = 0) ORDER BY r.rowid')) {
    write('chip_types', nid('chip_types', r['chip_type_id']!)!, 'current_recipe', nid('recipes', r['id']!), r);
  }
  out.push({ sql: "INSERT INTO app_meta (key, value) VALUES ('hlc', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", params: [String(last)] });
  return out;
}

/** Re-key then backfill. The schema statements of migration 003 run first, in the same transaction. */
export async function planMigration003(t: SqlTransport): Promise<{ statements: Statement[]; report: RekeyReport }> {
  const { map, kept, typedItems } = await buildMap(t);
  const statements = [...(await planRekey(t, map)), ...(await planBackfill(t, map, typedItems))];
  return { statements, report: { rekeyed: Object.fromEntries([...map].map(([k, v]) => [k, v.size])), kept, statements: statements.length } };
}
