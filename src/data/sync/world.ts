/**
 * Several devices for the sync tests (design section 12, "The build suite"): each is createDataAdapter over
 * sql.js with a fixed device id, a clock offset and an operator picked. They share one test clock.
 */
import { adapterInternals, createDataAdapter, type AdapterInternals } from '../adapter';
import { ids } from '../identity';
import { createSqlJsTransport, type SqlJsTransport } from '../sqljs-transport';
import { testNative, type TestNative } from '../test-helpers';
import { FakeFolder } from './folder';
import type { Row } from '../transport';
import type { ChipId, ChipTypeId, DataAdapter, FixtureId, RunId } from '../types';
import type { Line } from './merge';
import { TABLE_ORDER, specOf } from './registry';
import { pick } from './capture';

export interface Dev {
  name: string;
  folder: FakeFolder | null;
  native: TestNative;
  id: string;
  a: DataAdapter;
  t: SqlJsTransport;
  i: AdapterInternals;
}

export function world(start = '2026-12-01T08:00:00Z') {
  let T = Date.parse(start);
  let n = 0;
  const folder = new FakeFolder();
  folder.now = () => T;
  const clock = {
    now: () => T,
    tick(min = 1) {
      T += min * 60_000;
    },
  };
  /** noFolder: the phone, which only exports and imports files. */
  /** A laptop whose computer name is `name`, unless kind is 'phone'. */
  async function device(name: string, opts: { offsetMin?: number; operator?: string; id?: string; noFolder?: boolean; kind?: 'laptop' | 'phone' } = {}): Promise<Dev> {
    const t = await createSqlJsTransport();
    const id = opts.id ?? `${String(++n).padStart(8, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const offset = (opts.offsetMin ?? 0) * 60_000;
    const native = opts.kind === 'phone' ? testNative({ device: 'phone' }) : testNative({ device: 'laptop', name });
    const f = opts.noFolder ? null : folder;
    const a = await createDataAdapter({ transport: t, native, deviceId: id, now: () => new Date(T + offset), syncFolder: f });
    await a.setOperator(await a.addOperator(opts.operator ?? name));
    return { name, id, a, t, i: adapterInternals(a), folder: f, native };
  }
  return { clock, device, folder };
}

export async function linesOf(d: Dev): Promise<Line[]> {
  return (await d.i.outbox()).map((o) => JSON.parse(o.line) as Line);
}

/** Through the shared folder: every device publishes, then every device reads every file it has not read. */
export async function exchange(ds: Dev[], rounds = 2): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    for (const d of ds) await d.i.engine.publish();
    for (const d of ds) await d.i.engine.read();
  }
}

/**
 * Every file column, stamp, register and cache of every synced table, plus the cards, sorted by key.
 * Two devices have converged when their dumps are equal (local columns are left out).
 */
export async function dump(d: Dev): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {};
  for (const tbl of TABLE_ORDER) {
    const rows = await d.t.query(`SELECT * FROM ${tbl}`);
    out[tbl] = rows
      .map((r: Row) => {
        const s = specOf(tbl, r);
        return pick(r, [...s.file, ...s.stamps, ...s.registers.filter((x) => !x.virtual).map((x) => x.col), ...s.caches]);
      })
      .map((r) => JSON.stringify(r))
      .sort();
  }
  out['sync_cards'] = (await d.t.query('SELECT key, kind, tbl, row_id, col, detail FROM sync_cards')).map((r) => JSON.stringify(r)).sort();
  out['sync_parked'] = (await d.t.query('SELECT tbl, pk FROM sync_parked')).map((r) => JSON.stringify(r)).sort();
  return out;
}

/** What the screens show: chips, every chip's detail and every run it was on. */
export async function views(d: Dev): Promise<unknown> {
  const chips = await d.a.chips();
  // Home is left out: its "today" follows each device's own clock.
  const out: Record<string, unknown> = { chips, types: await d.a.listChipTypes(), cards: await d.a.syncCards() };
  for (const c of chips.rows) {
    const detail = await d.a.chipDetail(c.chipId);
    out[c.chipCode] = detail;
    for (const it of detail.timeline) if (it.runId && !out['run:' + it.runId]) out['run:' + it.runId] = await d.a.fixtureRunView(it.runId);
  }
  return out;
}

/** The path of the first difference, with both values, or null. */
export function firstDiff(a: unknown, b: unknown, path = ''): string | null {
  if (JSON.stringify(a) === JSON.stringify(b)) return null;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const d = firstDiff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
      if (d) return d;
    }
  }
  return `${path}: ${JSON.stringify(a)?.slice(0, 400)} vs ${JSON.stringify(b)?.slice(0, 400)}`;
}

// ---------- Commands by chip code, for readable scenarios

export const lp = ids.chipType('LPDN2') as ChipTypeId;
export const chip = (code: string) => ids.chip(code) as ChipId;
export const fixture = (label: string) => ids.fixture(lp, label) as FixtureId;

export async function placement(d: Dev, code: string): Promise<{ run: RunId | null; slot: number | null; status: string }> {
  const r = (await d.t.query('SELECT run_id, slot, status FROM chips WHERE record_id = ?', [chip(code)]))[0]!;
  return { run: (r['run_id'] as RunId | null) ?? null, slot: (r['slot'] as number | null) ?? null, status: String(r['status']) };
}

export async function checkIn(d: Dev, code: string, result: 'accept' | 'reject' = 'accept', reason?: string) {
  return d.a.checkIn({ chipTypeId: lp, chipCode: code, result, ...(reason ? { rejectReasonKey: reason } : {}), values: [] });
}

export async function mount(d: Dev, label: string, codes: (string | null)[]) {
  const slots = Number((await d.t.query('SELECT slots FROM fixtures WHERE id = ?', [fixture(label)]))[0]!['slots']);
  const placed = Array.from({ length: slots }, (_, i) => (codes[i] ? chip(codes[i]!) : null));
  return (await d.a.startRun({ fixtureId: fixture(label), slots: placed })).runId;
}

export async function failReason(d: Dev, n = 0): Promise<string> {
  return (await d.a.getSetup(lp)).choiceLists.find((l) => l.purpose === 'fail_reason')!.items[n]!.key;
}

export async function leave(d: Dev, code: string, outcome: 'stand_by' | 'rework' | 'fail', reason?: string) {
  const p = await placement(d, code);
  return d.a.removeChip({ runId: p.run!, slot: p.slot!, outcome, ...(outcome === 'stand_by' ? {} : { reasonKey: reason ?? (await failReason(d)) }) });
}

export async function lastEvent(d: Dev, code: string): Promise<string> {
  return String((await d.t.query('SELECT id FROM chip_events WHERE chip_id = ? ORDER BY rowid DESC LIMIT 1', [chip(code)]))[0]!['id']);
}

export async function verdict(d: Dev, eventId: string): Promise<string> {
  return String((await d.t.query('SELECT merge_state FROM chip_events WHERE id = ?', [eventId]))[0]!['merge_state']);
}

export async function rework(d: Dev, code: string): Promise<number> {
  return (await d.a.chips()).rows.find((r) => r.chipCode === code)?.reworkCount ?? -1;
}
