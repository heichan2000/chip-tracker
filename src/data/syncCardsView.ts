/**
 * The Sync cards screen's read model (design/2026-11-28-sync-v1, boards 16 to 21). A card row holds ids;
 * this turns them into what people read: chip codes, fixture, pass and slot, field labels, setup version
 * numbers, device labels and operator names (hidden operators too, design section 7), every side's
 * duplicates, what followed it and who picked it (G6), and the value a fix replaced (G7).
 */
import type { Db } from './queries';
import { toolLabels } from './queries';
import { reasonLabel, type Setup } from './setup';
import { strOrNull } from './sql';
import type { Labels } from './sync/labels';
import { byStamp } from './sync/fold';
import { isOpenCard } from './sync/recompute';
import type { Row, SqlValue } from './transport';
import type { ChipId, ChipTypeId, PassId, SetupVersionId, SyncCard, SyncCardView, SyncForkSide, SyncWho } from './types';
import { decodeValue, displayValue } from './values';
import { passView } from './views';

type Ev = Row & { id: string };

const SHORT: Record<string, [string, SyncForkSide['tone']]> = {
  accept: ['Accept', 'pass'],
  reject: ['Reject', 'fail'],
  mount: ['Mount', 'other'],
  stand_by: ['Stand By', 'other'],
  unmount: ['Unmount', 'other'],
  remove_rework: ['Rework', 'rework'],
  remove_fail: ['Fail', 'fail'],
  final_pass: ['Pass', 'pass'],
  final_pass_check_out: ['Pass', 'pass'],
  final_rework: ['Rework', 'rework'],
  final_fail: ['Fail', 'fail'],
  check_out: ['Check out', 'other'],
  expect: ['Expected', 'other'],
};

export async function syncCardsView(db: Db, cards: SyncCard[], labels: Labels): Promise<SyncCardView[]> {
  const q = db.q;
  const names = new Map((await q('SELECT id, name FROM operators')).map((r) => [String(r['id']), String(r['name'])]));
  const who = (r: Row, at = 'at'): SyncWho => ({ device: labels(String(r['device_id'])), operator: r['operator_id'] ? (names.get(String(r['operator_id'])) ?? null) : null, at: String(r[at]) });
  const one = async (sql: string, params: SqlValue[]) => (await q(sql, params))[0];
  const fixtureOfRun = async (run: unknown) => (run ? strOrNull((await one('SELECT f.label FROM runs r JOIN fixtures f ON f.id = r.fixture_id WHERE r.id = ?', [String(run)])) ?? {}, 'label') : null);

  /** The words the chip timeline uses for an event, in the setup's step names. */
  async function eventLabel(setup: Setup, e: Row): Promise<string> {
    const step = (role: string, dflt: string) => setup.steps.find((s) => s.role === role)?.name ?? dflt;
    const after = e['pass_no'] != null ? `Removed after pass ${String(e['pass_no'])}` : 'Removed';
    switch (e['type']) {
      case 'expect':
        return 'On the expected list';
      case 'accept':
        return `${step('check_in', 'Check-In')} · accepted`;
      case 'reject':
        return `${step('check_in', 'Check-In')} · rejected`;
      case 'mount':
        return `Mounted on ${(await fixtureOfRun(e['run_id'])) ?? 'a fixture'} · slot ${String(e['slot'] ?? '—')}`;
      case 'stand_by':
        return `${after} · Stand By`;
      case 'unmount':
        return `Unmounted · to ${step('final', 'Final inspection').toLowerCase()}`;
      case 'remove_rework':
        return `${after} · Rework`;
      case 'remove_fail':
        return `${after} · Fail`;
      case 'final_pass':
        return `${step('final', 'Final inspection')} · Pass`;
      case 'final_pass_check_out':
        return `${step('final', 'Final inspection')} · Pass · checked out`;
      case 'final_rework':
        return `${step('final', 'Final inspection')} · Rework`;
      case 'final_fail':
        return `${step('final', 'Final inspection')} · Fail`;
      case 'check_out':
        return 'Checked out · logged in MES';
      default:
        return String(e['type']);
    }
  }

  async function chipOf(chipId: string) {
    const r = (await one('SELECT c.chip_code, r.chip_type_id, t.name FROM chips c JOIN records r ON r.id = c.record_id JOIN chip_types t ON t.id = r.chip_type_id WHERE c.record_id = ?', [chipId]))!;
    return { code: String(r['chip_code']), type: String(r['name']), setup: await db.setup(String(r['chip_type_id']) as ChipTypeId) };
  }

  async function fork(c: SyncCard): Promise<SyncCardView> {
    const ch = await chipOf(c.rowId);
    const evs = (await q('SELECT * FROM chip_events WHERE chip_id = ?', [c.rowId])) as Ev[];
    const byId = new Map(evs.map((e) => [String(e['id']), e]));
    const groups = (c.detail['groups'] as { id: string }[][]).map((g) => g.map((x) => byId.get(x.id)!));
    const chosen = String(c.detail['chosen']);
    const from = c.detail['from'] ? byId.get(String(c.detail['from'])) : undefined;
    const members = new Map(groups.flatMap((g, i) => g.map((e) => [String(e['id']), i] as const)));
    const picks = (await q("SELECT * FROM sync_sets WHERE tbl = 'chips' AND row_id = ? AND col = 'pick'", [c.rowId])).filter((p) => members.has(JSON.parse(String(p['value'])) as string));
    // What followed a side: the events below its members, by their links, oldest first.
    const below = (ids: Set<string>): Ev[] => {
      const out: Ev[] = [];
      for (let grew = true; grew; ) {
        grew = false;
        for (const e of evs) if (e['base_event_id'] && ids.has(String(e['base_event_id'])) && !ids.has(String(e['id']))) (ids.add(String(e['id'])), out.push(e), (grew = true));
      }
      return out.sort((a, b) => byStamp(stamp(a), stamp(b)));
    };
    const sides: SyncForkSide[] = [];
    for (const g of groups) {
      const e = g[0]!;
      const [short, tone] = SHORT[String(e['type'])] ?? [String(e['type']), 'other'];
      const purpose = e['type'] === 'reject' ? 'reject_reason' : 'fail_reason';
      sides.push({
        choice: String(e['id']),
        stands: g.some((x) => x['id'] === chosen),
        label: await eventLabel(ch.setup, e),
        short,
        tone,
        type: String(e['type']),
        reason: reasonLabel(ch.setup, purpose, strOrNull(e, 'reason_key')),
        events: g.map((x) => who(x)),
        then: await Promise.all(below(new Set(g.map((x) => String(x['id'])))).map((x) => eventLabel(ch.setup, x))),
        picks: picks.filter((p) => members.get(JSON.parse(String(p['value'])) as string) === sides.length).map((p) => who(p)),
      });
    }
    const times = [...groups.flat().map((e) => String(e['at'])), ...picks.map((p) => String(p['at']))];
    return { kind: 'fork', key: c.key, at: latest(times), chipId: c.rowId as ChipId, chipCode: ch.code, chipType: ch.type, after: from ? await afterOf(from, groups[0]![0]!) : null, how: c.detail['how'] as 'provisional', sides };
  }

  /** What two results were logged after: "Stand By (pass 8, FX-ICE-02 slot 4)", "pass 4 (FX-LP-01 slot 5)". */
  async function afterOf(from: Row, side: Row): Promise<string> {
    const fx = await fixtureOfRun(from['run_id']);
    switch (from['type']) {
      case 'mount':
        return side['pass_no'] != null ? `pass ${String(side['pass_no'])} (${fx} slot ${String(from['slot'])})` : `the mount on ${fx} slot ${String(from['slot'])}`;
      case 'stand_by':
        return `Stand By (pass ${String(from['pass_no'] ?? '—')}, ${fx} slot ${String(from['slot'])})`;
      case 'unmount':
        return `the unmount from ${fx}`;
      case 'accept':
        return 'Check-In';
      default:
        return (SHORT[String(from['type'])]?.[0] ?? String(from['type'])).toLowerCase();
    }
  }

  async function value(c: SyncCard): Promise<SyncCardView> {
    const rec = (await one('SELECT r.*, c.chip_code FROM records r LEFT JOIN chips c ON c.record_id = r.chip_id WHERE r.id = ?', [c.rowId]))!;
    const defRow = (await one('SELECT setup_version_id FROM field_defs WHERE id = ?', [c.col!]))!;
    const setup = await db.setup(String(rec['chip_type_id']) as ChipTypeId, String(defRow['setup_version_id']) as SetupVersionId);
    const def = setup.fields.find((f) => f.id === c.col)!;
    const tools = await toolLabels(q);
    const show = (row: Row) => decodeValue(def, row);
    // The unit is its own field: the screen sets it smaller next to the number.
    const text = (v: ReturnType<typeof show>) => {
      const s = displayValue(def, v, (id) => tools.get(id));
      return def.unit && s.endsWith(` ${def.unit}`) ? s.slice(0, -def.unit.length - 1) : s;
    };
    const heads = (c.detail['heads'] as { id: string }[]).map((h) => h.id);
    const edits = await q(`SELECT * FROM value_edits WHERE id IN (${heads.map(() => '?').join(', ')})`, heads);
    const old = edits[0] ? show({ value_num: edits[0]['old_num'] ?? null, value_text: edits[0]['old_text'] ?? null, value_ref: edits[0]['old_ref'] ?? null }) : null;

    let what = `${String(rec['chip_code'] ?? '')} · ${def.label}`;
    let pass: Awaited<ReturnType<typeof passView>> | null = null;
    if (rec['kind'] === 'slot_reading') {
      pass = await passView(db, String(rec['parent_id']) as PassId);
      what = `${pass.fixtureLabel} · pass ${pass.passNo} · slot ${String(rec['seq'])}`;
    }
    const reading = pass?.readings.find((r) => r.recordId === c.rowId);
    const round = (n: number) => Math.round(n * 10000) / 10000;
    const cur = await one('SELECT value_num, value_text, value_ref FROM field_values WHERE record_id = ? AND field_def_id = ?', [c.rowId, c.col!]);
    const current = cur ? JSON.stringify(show(cur)) : '';
    const groups = new Map<string, Row[]>();
    for (const e of edits.sort((a, b) => byStamp(stamp(a), stamp(b)))) {
      const k = JSON.stringify([e['new_num'], e['new_text'], e['new_ref']]);
      groups.set(k, [...(groups.get(k) ?? []), e]);
    }
    const sides = [...groups.values()].map((g) => {
      const v = show({ value_num: g[0]!['new_num'] ?? null, value_text: g[0]!['new_text'] ?? null, value_ref: g[0]!['new_ref'] ?? null });
      const num = typeof v === 'number' ? v : null;
      let removal: number | null = null;
      let passAverage: number | null = null;
      if (pass && reading && def.binding === 'remaining_um' && num !== null && reading.previous !== null) {
        removal = round(reading.previous - num);
        const all = pass.readings.map((r) => (r.recordId === c.rowId ? removal : r.removal)).filter((x): x is number => x !== null);
        passAverage = all.length ? round(all.reduce((a, b) => a + b, 0) / all.length) : null;
      }
      return { choice: String(g[0]!['id']), stands: JSON.stringify(v) === current, value: text(v), num, heads: g.map((e) => who(e, 'edited_at')), removal, passAverage };
    });
    return {
      kind: 'value',
      key: c.key,
      at: latest(edits.map((e) => String(e['edited_at']))),
      chipId: (strOrNull(rec, 'chip_id') as ChipId | null) ?? null,
      chipCode: strOrNull(rec, 'chip_code'),
      what,
      field: def.label,
      unit: def.unit,
      old: old === null ? null : text(old),
      sides,
    };
  }

  async function register(c: SyncCard): Promise<SyncCardView> {
    const [tbl, col] = c.col!.split('.') as [string, string];
    const heads = (c.detail['heads'] as { id: string }[]).map((h) => h.id);
    const writes = (await q(`SELECT * FROM sync_sets WHERE id IN (${heads.map(() => '?').join(', ')})`, heads)).sort((a, b) => byStamp(stamp(a), stamp(b)));
    const latestValue = writes.at(-1)!['value'];
    const groups = new Map<string, Row[]>();
    for (const w of writes) groups.set(String(w['value']), [...(groups.get(String(w['value'])) ?? []), w]);
    const at = latest(writes.map((w) => String(w['at'])));
    const base = { kind: 'register' as const, key: c.key, at };

    const versioned = tbl === 'chip_types' ? VERSIONED[col] : undefined;
    if (versioned) {
      const type = (await one('SELECT name FROM chip_types WHERE id = ?', [c.rowId]))!;
      const versions = await q(`SELECT id, version, based_on_id, created_at, device_id FROM ${versioned.table} WHERE chip_type_id = ? ORDER BY version, created_at, id`, [c.rowId]);
      // A version made from nothing is the template's v1; every later one is based on another.
      const origin = (v: Row) => (v['based_on_id'] == null ? `From the ${String(type['name'])} template` : null);
      const sides = [];
      for (const [value, g] of groups) {
        const v = versions.find((x) => x['id'] === JSON.parse(value))!;
        const chips = Number((await one(versioned.chips, [String(v['id'])]))!['n']);
        sides.push({ choice: String(g[0]!['id']), stands: value === latestValue, value: `v${String(v['version'])}`, heads: g.map((w) => who(w)), origin: origin(v) ?? `Made on ${labels(String(v['device_id']))}`, chips });
      }
      const history = versions
        .map((v) => ({ n: Number(v['version']), version: `v${String(v['version'])}`, madeOn: origin(v) ?? labels(String(v['device_id'])), at: String(v['created_at']) }))
        .sort((a, b) => a.n - b.n || a.at.localeCompare(b.at) || a.madeOn.localeCompare(b.madeOn))
        .map(({ n: _, ...h }) => h);
      return { ...base, what: String(type['name']), field: versioned.field, chipType: String(type['name']), setup: true, runs: null, sides, history };
    }

    let what = c.rowId;
    let chipType: string | null = null;
    let runs: number | null = null;
    const row = await one(`SELECT * FROM ${tbl} WHERE ${tbl === 'chips' ? 'record_id' : 'id'} = ?`, [c.rowId]);
    if (tbl === 'fixtures' && row) {
      what = String(row['label']);
      chipType = strOrNull((await one('SELECT name FROM chip_types WHERE id = ?', [String(row['chip_type_id'])])) ?? {}, 'name');
      runs = Number((await one('SELECT COUNT(*) AS n FROM runs WHERE fixture_id = ?', [c.rowId]))!['n']);
    } else if (row) {
      what = String(row['chip_code'] ?? row['label'] ?? row['name'] ?? c.rowId);
    }
    const sides = [...groups].map(([value, g]) => ({ choice: String(g[0]!['id']), stands: value === latestValue, value: String(JSON.parse(value) ?? '—'), heads: g.map((w) => who(w)), origin: null, chips: null }));
    return { ...base, what, field: col.replace(/_/g, ' '), chipType, setup: false, runs, sides, history: null };
  }

  async function deleted(c: SyncCard): Promise<SyncCardView> {
    const ch = await chipOf(c.rowId);
    const by = c.detail['by'] as Row;
    const sawId = c.detail['deletedAt'] as string | null;
    const headId = c.detail['head'] as string | null;
    const saw = sawId ? await one('SELECT * FROM chip_events WHERE id = ?', [sawId]) : undefined;
    const head = headId ? (await one('SELECT * FROM chip_events WHERE id = ?', [headId]))! : undefined;
    return {
      kind: 'deleted',
      key: c.key,
      at: latest([String(by['at']), ...(head ? [String(head['at'])] : [])]),
      chipId: c.rowId as ChipId,
      chipCode: ch.code,
      chipType: ch.type,
      deleted: { ...who(by), sawUpTo: saw ? await eventLabel(ch.setup, saw) : null },
      after: head ? { ...who(head), label: await eventLabel(ch.setup, head) } : { device: '—', operator: null, at: String(by['at']), label: '—' },
      sides: [
        { choice: 'restore', stands: false },
        { choice: 'keep', stands: true },
      ],
    };
  }

  const out: SyncCardView[] = [];
  for (const c of cards.filter((x) => isOpenCard(x.kind, x.detail))) out.push(await (c.kind === 'fork' ? fork(c) : c.kind === 'value' ? value(c) : c.kind === 'register' ? register(c) : deleted(c)));
  return out.sort((a, b) => b.at.localeCompare(a.at) || a.key.localeCompare(b.key));
}

/** Registers whose value is a version of the chip type: the card shows version numbers, where each was made and its chips. */
const VERSIONED: Record<string, { table: string; field: string; chips: string }> = {
  current_setup_version_id: { table: 'setup_versions', field: 'current setup version', chips: "SELECT COUNT(*) AS n FROM records WHERE kind = 'chip' AND setup_version_id = ? AND deleted = 0" },
  current_recipe: { table: 'recipes', field: 'current recipe', chips: 'SELECT COUNT(DISTINCT s.chip_id) AS n FROM run_slots s JOIN runs r ON r.id = s.run_id WHERE r.recipe_id = ?' },
};

const stamp = (r: Row) => ({ id: String(r['id']), hlc: Number(r['hlc']), device: String(r['device_id']) });
const latest = (times: string[]) => times.reduce((m, t) => (t > m ? t : m), '');
