// The design's property test (section 12), ported from docs/sync-proto/converge.test.ts to the real adapter:
// Jin's laptop and phone (its clock 4 s slow) run random commands on four chip codes. Between commands the
// phone exports its changes and the laptop imports them (sometimes crashing at each import step, sometimes the
// USB drive is lost, sometimes a file is imported twice). After the phone exports everything once, the laptop
// holds every phone fact, nothing is parked, and a fresh device that replays every file in a shuffled order
// has the same facts, caches, cards and views. CI runs 200 seeds; set CONVERGE_SEEDS to run more or fewer.
import { describe, expect, it } from 'vitest';
import { adapterInternals, createDataAdapter } from '../adapter';
import { DataError } from '../errors';
import { createSqlJsTransport } from '../sqljs-transport';
import { testNative } from '../test-helpers';
import type { FieldInput, RunId } from '../types';
import { Crash } from './engine';
import { decodeFile } from './format';
import { chip, dump, firstDiff, fixture, lp, views, world, type Dev } from './world';

const SEEDS = Number(process.env['CONVERGE_SEEDS'] ?? (process.env['CI'] ? 200 : 25));

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CODES = ['P-1', 'P-2', 'P-3', 'P-4'];
const LABELS = ['Edge chip', 'edge chip', 'Crack', 'Chip >5µm', 'Chip <5µm'];
const LISTS = [['P-1', 'P-3'], ['P-2', 'P-4', 'P-1']];
const stats = { seeds: 0, commands: 0, refused: 0, importCrashes: 0, lostExports: 0, reimports: 0, maxParked: 0, forks: 0, cards: 0, facts: 0 };

async function runSeed(seed: number) {
  const r = rng(seed);
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)]!;
  const w = world('2026-12-01T08:00:00Z');
  const laptop = await w.device('LAPTOP-1');
  const phone = await w.device('Phone', { kind: 'phone', offsetMin: -4 / 60 });
  const all = [laptop, phone];
  const exports: Uint8Array[] = [];
  for (const d of all) await d.a.createChipTypeFromTemplate('lpdn2'); // every device from the same template: one chip type, one v1
  for (const d of all) await d.a.addFixture(lp, 'FX-1', 2);
  await laptop.a.addFixture(lp, 'FX-2', 2);
  const setup = await laptop.a.getSetup(lp);
  const above = setup.fields.find((f) => f.stableKey === 'above_square')!;
  const rejectList = setup.choiceLists.find((l) => l.purpose === 'reject_reason')!.id;
  const failKeys = setup.choiceLists.find((l) => l.purpose === 'fail_reason')!.items.map((i) => i.key);
  const val = (v: number): FieldInput[] => [{ fieldDefId: above.id, value: v }];

  const command = async (d: Dev) => {
    const code = pick(CODES);
    const c = (await d.t.query('SELECT status, run_id, slot FROM chips WHERE record_id = ?', [chip(code)]))[0];
    switch (Math.floor(r() * 12)) {
      case 0:
      case 1: {
        const reasons = (await d.a.getSetup(lp)).choiceLists.find((l) => l.id === rejectList)!.items;
        const reject = r() < 0.2 && reasons.length > 0;
        return d.a.checkIn({ chipTypeId: lp, chipCode: code, result: reject ? 'reject' : 'accept', ...(reject ? { rejectReasonKey: pick(reasons).key } : {}), values: val(Math.round(r() * 100)) });
      }
      case 2: {
        const known = (await d.t.query('SELECT id FROM fixtures WHERE id IN (?, ?)', [fixture('FX-1'), fixture('FX-2')])).map((x) => String(x['id']));
        return d.a.startRun({ fixtureId: pick(known) as never, slots: [chip(code), null] });
      }
      case 3:
        if (!c?.['run_id']) return null;
        return d.a.removeChip({ runId: c['run_id'] as RunId, slot: Number(c['slot']), outcome: pick(['stand_by', 'rework', 'fail'] as const), reasonKey: pick(failKeys) }).catch(async (e: unknown) => {
          if (e instanceof DataError && e.code === 'invalid_input') return d.a.removeChip({ runId: c['run_id'] as RunId, slot: Number(c['slot']), outcome: 'stand_by' });
          throw e;
        });
      case 4:
        return c?.['run_id'] ? d.a.unmountRun(c['run_id'] as RunId) : null;
      case 5: {
        const result = pick(['pass', 'rework', 'fail', 'pass'] as const);
        return d.a.finalInspection({ chipId: chip(code), result, ...(result === 'pass' ? { checkOutNow: r() < 0.5 } : { reasonKey: pick(failKeys) }), values: [] });
      }
      case 6:
        return d.a.addChoiceItem(rejectList as never, pick(LABELS));
      case 7: {
        const visits = await d.t.query("SELECT id FROM records WHERE kind = 'step' AND def_key = 'check_in' ORDER BY id");
        return visits.length ? d.a.correctValues([{ recordId: String(pick(visits)['id']) as never, fieldDefId: above.id, value: Math.round(r() * 100) }]) : null;
      }
      case 8:
        return r() < 0.5 ? d.a.deleteChip(chip(code)) : d.a.importExpectedList(lp, [['Chip ID'], ...pick(LISTS).map((x) => [x])], `List ${seed}`);
      case 9: {
        const forks = (await d.a.syncCards()).filter((k) => k.kind === 'fork');
        if (forks.length) {
          const k = pick(forks);
          return d.a.resolveCard(k.key, pick(k.choices));
        }
        return d.a.saveSetup(lp, [{ kind: 'add_field', field: { label: `f${Math.floor(r() * 3)}`, type: 'number', scope: 'chip' } }]);
      }
      case 10: {
        const cards = (await d.a.syncCards()).filter((k) => k.kind !== 'fork');
        if (cards.length) {
          const k = pick(cards);
          return d.a.resolveCard(k.key, pick(k.choices));
        }
        return d.a.addFixture(lp, pick(['FX-3', 'fx-3']), 1 + Math.floor(r() * 4));
      }
      default:
        return d.a.checkIn({ chipTypeId: lp, chipCode: code, chipName: pick(['a', 'b']), result: 'accept', values: [] });
    }
  };

  for (let step = 0; step < 45; step++) {
    w.clock.tick(r() * 2);
    const d = pick(all);
    try {
      await command(d);
      stats.commands++;
    } catch (e) {
      if (!(e instanceof DataError)) throw new Error(`seed ${seed} step ${step} on ${d.name}: ${String(e)}`, { cause: e }); // anything but a refused command is a bug
      stats.refused++;
    }
    if (r() < 0.35) {
      const f = await phone.i.engine.exportFile();
      await phone.i.engine.exported(f.to, f.epoch);
      if (r() < 0.15) {
        stats.lostExports++; // the USB drive is lost
        continue;
      }
      exports.push(f.bytes);
      try {
        await laptop.i.engine.importFile(f.bytes, r() < 0.3 ? { crash: pick(['beforeMerge', 'afterCommit'] as const) } : {});
      } catch (e) {
        if (!(e instanceof Crash)) throw e;
        stats.importCrashes++;
        await laptop.i.engine.importFile(f.bytes); // Jin imports the same file again
      }
      if (r() < 0.2) {
        stats.reimports++;
        await laptop.i.engine.importFile(pick(exports)); // an old file imported again
      }
      stats.maxParked = Math.max(stats.maxParked, (await laptop.a.syncStatus()).parked);
    }
  }

  // Final exchange: Jin exports everything once and the laptop imports it.
  const everything = (await phone.i.engine.exportFile(true)).bytes;
  exports.push(everything);
  await laptop.i.engine.importFile(everything);
  // A fresh device with no operator of its own replays every file there is, in a shuffled order.
  const t = await createSqlJsTransport();
  const a = await createDataAdapter({ transport: t, native: testNative(), deviceId: '99999999-0000-4000-8000-000000000999', now: () => new Date(w.clock.now()) });
  const replay: Dev = { name: 'REPLAY', id: '99999999-0000-4000-8000-000000000999', a, t, i: adapterInternals(a), native: testNative() };
  const files = [...exports, (await laptop.i.engine.exportFile(true)).bytes].map((b) => decodeFile(b));
  for (const f of files.sort(() => r() - 0.5)) await replay.i.engine.applyFile(f);
  return { laptop, replay, phone };
}

describe('convergence', () => {
  it(`${SEEDS} seeds: the laptop holds every phone fact, nothing parked, and a replay of the files equals it`, async () => {
    const started = performance.now();
    for (let seed = 1; seed <= SEEDS; seed++) {
      const { laptop, replay, phone } = await runSeed(seed);
      const d0 = await dump(laptop);
      expect(firstDiff(await dump(replay), d0), `seed ${seed} replay facts and caches`).toBe(null);
      expect(firstDiff(await views(replay), await views(laptop)), `seed ${seed} replay views`).toBe(null);
      expect(d0['sync_parked'], `seed ${seed}`).toEqual([]);
      for (const o of await phone.i.outbox()) {
        const l = JSON.parse(o.line) as { t: string; r: Record<string, unknown> };
        const pk = l.t === 'chips' ? 'record_id' : l.t === 'run_slots' || l.t === 'field_values' ? null : 'id';
        if (pk) expect((await laptop.t.query(`SELECT 1 FROM ${l.t} WHERE ${pk} = ?`, [l.r[pk] as string])).length, `seed ${seed}: a phone fact is missing (${l.t})`).toBe(1);
      }
      stats.seeds++;
      stats.facts += Number((await laptop.t.query('SELECT COUNT(*) AS n FROM sync_sets'))[0]!['n']) + Number((await laptop.t.query('SELECT COUNT(*) AS n FROM chip_events'))[0]!['n']);
      const cards = await laptop.a.syncCards();
      stats.cards += cards.length;
      stats.forks += cards.filter((c) => c.kind === 'fork').length;
    }
    console.log(`converged on ${SEEDS} seeds in ${Math.round(performance.now() - started)} ms`, JSON.stringify(stats));
  }, 3_600_000);
});
