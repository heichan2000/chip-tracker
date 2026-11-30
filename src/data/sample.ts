/**
 * Synthetic sample data for the browser demo (?demo=1), dev and tests. Never loaded on the phone.
 * Reproduces design/2026-11-23-phone-v1/sample-data/2026-11-23-sample-dataset.json plus the
 * current-day chips of Prototype.dc.html, by running the real commands with a moving clock,
 * so every number the screens show is computed from these records.
 */
import dataset from '../../design/2026-11-23-phone-v1/sample-data/2026-11-23-sample-dataset.json';
import { adapterInternals } from './adapter';
import type { ChipId, ChipTypeId, DataAdapter, FieldInput, FieldValue, FixtureId, PhaseKey, RunId, SetupView, ToolId } from './types';

interface HistChip {
  id: string;
  date: string;
  fx: string;
  slot: number;
  recipe?: string;
  above: number;
  out: string;
  reason: string;
  rework?: number;
  rwReason?: string;
  sw?: number;
}

const P9 = 'p9' as PhaseKey;
const P3 = 'p3' as PhaseKey;
const P05 = 'p05' as PhaseKey;

const REASON_KEY: Record<string, string> = {
  'Skew over tolerance': 'skew_over_tolerance',
  'Past polish square': 'past_polish_square',
  Split: 'split',
  'Heavy damage': 'heavy_damage',
};

const r1 = (x: number) => Math.round(x * 10) / 10;

/** "Nov 11", "07:30" → ISO UTC. The sample is synthetic; local time is written as UTC. */
function at(date: string, hhmm: string, plusMin = 0): string {
  const day = Number(date.replace('Nov ', ''));
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return new Date(Date.UTC(2026, 10, day, h, m + plusMin)).toISOString();
}

export async function seedSampleData(adapter: DataAdapter): Promise<void> {
  const internals = adapterInternals(adapter);
  const restore = internals.now();
  const set = (iso: string) => internals.setNow(() => new Date(iso));
  try {
    await seed(adapter, set);
  } finally {
    internals.setNow(restore);
  }
  // The demo opens as Mina confirmed today, so its first save does not ask "Still Mina?".
  await adapter.setOperator((await adapter.operators()).current!.id);
}

/** Made-up operator names, as in the laptop mockups. The demo logs as Mina. */
const OPERATOR_NAMES = ['Mina', 'Arjun', 'Sofia', 'Tomas'];

async function seed(a: DataAdapter, set: (iso: string) => void): Promise<void> {
  set(at('Nov 11', '07:00'));
  const operators = [];
  for (const name of OPERATOR_NAMES) operators.push(await a.addOperator(name));
  await a.setOperator(operators[0]!);
  const lp = await a.createChipTypeFromTemplate('lpdn2');
  const ice = await a.createChipTypeFromTemplate('iceman');
  const lps = await a.getSetup(lp);
  const ics = await a.getSetup(ice);
  set(at('Nov 11', '07:05'));
  const f9a = await a.addTool({ toolTypeKey: 'film', label: 'F9-006', phaseKey: P9 });
  const f3 = await a.addTool({ toolTypeKey: 'film', label: 'F3-004', phaseKey: P3 });
  const f05 = await a.addTool({ toolTypeKey: 'film', label: 'F05-002', phaseKey: P05 });
  let f9: ToolId = f9a;

  const fx = async (chipTypeId: ChipTypeId, label: string): Promise<{ id: FixtureId; slots: number }> => {
    const f = (await a.mountView(chipTypeId)).fixtures.find((x) => x.label === label)!;
    return { id: f.id, slots: f.slots };
  };
  const vals = (s: SetupView, v: Record<string, FieldValue>): FieldInput[] =>
    Object.entries(v)
      .filter(([, x]) => x !== null)
      .map(([k, value]) => ({ fieldDefId: s.fields.find((f) => f.stableKey === k)!.id, value }));
  const finalOk = { fi_surface: 'pass', fi_edge_chipping: 'pass', fi_at_square: 'pass' };
  const ids = new Map<string, ChipId>();

  const checkIn = async (s: SetupView, chipTypeId: ChipTypeId, code: string, above: number, iso: string) => {
    set(iso);
    const r = await a.checkIn({ chipTypeId, chipCode: code, result: 'accept', values: vals(s, { above_square: above }) });
    ids.set(code, r.chipId);
  };
  const start = async (chipTypeId: ChipTypeId, label: string, slots: [number, string][], iso: string): Promise<RunId> => {
    const f = await fx(chipTypeId, label);
    const arr: (ChipId | null)[] = Array(f.slots).fill(null);
    for (const [slot, code] of slots) arr[slot - 1] = ids.get(code)!;
    set(iso);
    return (await a.startRun({ fixtureId: f.id, slots: arr })).runId;
  };
  /** readings: slot → value; batch: time (s) and rpm; film optional. */
  const pass = async (s: SetupView, runId: RunId, phase: PhaseKey, iso: string, readings: Map<number, number>, batch: { time?: number; rpm?: number; film?: ToolId | null }) => {
    set(iso);
    await a.logPass({
      runId,
      phaseKey: phase,
      batch: vals(s, { time: batch.time ?? null, rpm: batch.rpm ?? null, film: batch.film ?? null }),
      readings: [...readings].map(([slot, v]) => ({ slot, values: vals(s, { remaining: v }) })),
    });
  };
  const remove = async (runId: RunId, slot: number, outcome: 'stand_by' | 'rework' | 'fail', reason: string | null, iso: string) => {
    set(iso);
    await a.removeChip({ runId, slot, outcome, reasonKey: reason ? REASON_KEY[reason]! : null });
  };
  const final = async (code: string, iso: string, checkOutAt?: string) => {
    set(iso);
    await a.finalInspection({ chipId: ids.get(code)!, result: 'pass', values: vals(lps, finalOk) });
    if (checkOutAt) {
      set(checkOutAt);
      await a.checkOut(ids.get(code)!);
    }
  };

  // ---------- LPDN2 history, Nov 11 – Nov 20 ----------
  const hist = dataset.hist as HistChip[];
  const runs = [...new Set(hist.map((h) => `${h.date}|${h.fx}`))].map((k) => {
    const [date, fxLabel] = k.split('|') as [string, string];
    return { date, fxLabel, chips: hist.filter((h) => h.date === date && h.fx === fxLabel) };
  });
  for (const run of runs) {
    const rv = run.chips[0]!.recipe!;
    if (rv === 'v2' && run.date === 'Nov 16') {
      set(at('Nov 16', '06:00'));
      await a.createRecipeVersion(lp, recipeValues(false), 'Switch to 3 µm earlier to cut chipping on thin chips.');
    }
    if (rv === 'v3' && run.date === 'Nov 20') {
      set(at('Nov 20', '06:00'));
      await a.createRecipeVersion(lp, recipeValues(true), '0.5 µm polish changed to one at a time for thick LPDN2 chips.');
    }
    if (run.date === 'Nov 18') {
      set(at('Nov 17', '18:00'));
      await a.setToolRetired(f9a, true);
      set(at('Nov 18', '06:30'));
      f9 = await a.addTool({ toolTypeKey: 'film', label: 'F9-007', phaseKey: P9 });
    }
    for (const [k, h] of run.chips.entries()) await checkIn(lps, lp, h.id, h.above, at(h.date, '07:30', k));
    const runId = await start(lp, run.fxLabel, run.chips.map((h) => [h.slot, h.id]), at(run.date, '07:55'));
    const live = new Map(run.chips.map((h) => [h.slot, h]));
    for (let p = 1; p <= 4; p++) {
      const rd = new Map([...live].map(([slot, h]) => [slot, p === 4 ? h.sw! : r1(h.above - ((h.above - h.sw!) * p) / 4)]));
      await pass(lps, runId, P9, at(run.date, '08:20', (p - 1) * 25), rd, { time: 180, rpm: 300, film: f9 });
    }
    for (const [slot, h] of live) {
      if (h.rework) {
        await remove(runId, slot, 'rework', h.rwReason!, at(run.date, '10:20'));
        live.delete(slot);
      }
    }
    for (let p = 5; p <= 6; p++) {
      const rd = new Map([...live].map(([slot, h]) => [slot, p === 5 ? r1(h.sw! * 0.55 + 4) : r1(6 + (slot % 3) * 1.5)]));
      await pass(lps, runId, P3, at(run.date, p === 5 ? '10:30' : '10:55'), rd, { time: 150, rpm: 200, film: f3 });
      if (p === 5) {
        for (const [slot, h] of live) {
          if (h.out === 'fail' && h.reason !== 'Past polish square') {
            await remove(runId, slot, 'fail', h.reason, at(run.date, '10:40'));
            live.delete(slot);
          }
        }
      }
    }
    if (rv === 'v3') {
      // one at a time: each chip its own polish pass; the last one unmounts the fixture
      set(at(run.date, '11:10'));
      await a.setRunPhase(runId, P05);
      for (const [i, slot] of [...live.keys()].entries()) {
        set(at(run.date, '11:20', i * 10));
        await a.polishOne({ runId, slot, batch: vals(lps, { time: 120, rpm: 120, film: f05 }), values: vals(lps, { po_at_square: 'pass', po_surface: 'pass' }) });
      }
    } else {
      const polishes = run.date === 'Nov 18' ? 2 : 1;
      for (let p = 1; p <= polishes; p++) {
        const rd = new Map([...live].map(([slot]) => [slot, p < polishes ? 2 : 0]));
        await pass(lps, runId, P05, at(run.date, p === 1 ? '11:20' : '11:40'), rd, { time: 120, rpm: 120, film: f05 });
      }
      for (const [slot, h] of live) {
        if (h.out === 'fail') {
          await remove(runId, slot, 'fail', h.reason, at(run.date, '11:50'));
          live.delete(slot);
        }
      }
      if (!(await a.fixtureRunView(runId)).endedAt) {
        set(at(run.date, '12:00'));
        await a.unmountRun(runId);
      }
    }
    // reworked chips come back the same day on the same fixture (same ID, rework ×1)
    const reworked = run.chips.filter((h) => h.rework);
    if (reworked.length) {
      const rr = await start(lp, run.fxLabel, reworked.map((h) => [h.slot, h.id]), at(run.date, '13:05'));
      await pass(lps, rr, P05, at(run.date, '13:30'), new Map(reworked.map((h) => [h.slot, 0])), { time: 120 });
      set(at(run.date, '13:40'));
      await a.unmountRun(rr);
    }
    for (const h of run.chips) if (h.out === 'pass') await final(h.id, at(h.date, '14:10'), at(h.date, '14:15'));
  }

  // ---------- LPDN2 Nov 22 on FX-LP-02 ----------
  const nov22: [string, number, string][] = [
    ['LPDN2-0035', 157.2, '08:14'],
    ['LPDN2-0036', 133.5, '08:16'],
    ['LPDN2-0037', 149.9, '08:18'],
    ['LPDN2-0039', 161.0, '08:20'],
  ];
  for (const [code, above, t] of nov22) await checkIn(lps, lp, code, above, at('Nov 22', t));
  set(at('Nov 22', '08:19'));
  const dicing = await a.addChoiceItem(lps.choiceLists.find((l) => l.purpose === 'reject_reason')!.id, 'Dicing damage');
  await a.checkIn({ chipTypeId: lp, chipCode: 'LPDN2-0038', result: 'reject', rejectReasonKey: dicing, values: [] });
  const extra = dataset.extra as Record<string, { sw: number }>;
  const sw22 = new Map<number, number>([
    [1, extra['LPDN2-0035']!.sw],
    [2, extra['LPDN2-0036']!.sw],
    [3, extra['LPDN2-0037']!.sw],
    [4, 58.3],
  ]);
  const run22 = await start(lp, 'FX-LP-02', nov22.map(([code], i) => [i + 1, code]), at('Nov 22', '08:40'));
  for (let p = 1; p <= 4; p++) {
    const rd = new Map(nov22.map(([, above], i) => [i + 1, p === 4 ? sw22.get(i + 1)! : r1(above - ((above - sw22.get(i + 1)!) * p) / 4)]));
    await pass(lps, run22, P9, at('Nov 22', '09:05', (p - 1) * 25), rd, { time: 180, rpm: 300, film: f9 });
  }
  await remove(run22, 4, 'rework', 'Skew over tolerance', at('Nov 22', '10:30'));
  await pass(lps, run22, P3, at('Nov 22', '10:40'), new Map([[1, 18.2], [2, 16.4], [3, 6.1]]), { time: 150, rpm: 200, film: f3 });
  await pass(lps, run22, P3, at('Nov 22', '11:00'), new Map([[1, 8.6], [2, 7.9], [3, 0]]), { time: 150, rpm: 200, film: f3 });
  await remove(run22, 3, 'fail', 'Past polish square', at('Nov 22', '11:10'));
  set(at('Nov 22', '11:40'));
  await a.setRunPhase(run22, P05);
  for (const [slot, t] of [[1, '11:50'], [2, '12:05']] as const) {
    set(at('Nov 22', t));
    await a.polishOne({ runId: run22, slot, batch: vals(lps, { time: 120, rpm: 120, film: f05 }), values: vals(lps, { po_at_square: 'pass', po_surface: 'pass' }) });
  }
  await final('LPDN2-0035', at('Nov 22', '13:30'), at('Nov 22', '13:35'));
  await final('LPDN2-0036', at('Nov 22', '13:40'));

  // ---------- Iceman Nov 22 on FX-ICE-02 ----------
  const iceHist = (dataset.ice as HistChip[]).concat([
    { id: 'ICE-0126', date: 'Nov 22', fx: 'FX-ICE-02', slot: 10, above: 129.5, out: 'pass', reason: '' },
    { id: 'ICE-0127', date: 'Nov 22', fx: 'FX-ICE-02', slot: 11, above: 138.0, out: 'pass', reason: '' },
  ]);
  iceHist.sort((x, y) => x.slot - y.slot);
  for (const [k, h] of iceHist.entries()) await checkIn(ics, ice, h.id, h.above, at('Nov 22', '07:00', k));
  const ice22 = await start(ice, 'FX-ICE-02', iceHist.map((h) => [h.slot, h.id]), at('Nov 22', '07:45'));
  const iceLive = new Map(iceHist.map((h) => [h.slot, h]));
  const iceAt = (h: HistChip, p: number) => r1(p <= 4 ? h.above - ((h.above - 30) * p) / 4 : p <= 6 ? 30 - (20 * (p - 4)) / 2 : p === 7 ? 4 : 0);
  for (let p = 1; p <= 8; p++) {
    const phase = p <= 4 ? P9 : p <= 6 ? P3 : P05;
    const rd = new Map([...iceLive].map(([slot, h]) => [slot, iceAt(h, p)]));
    await pass(ics, ice22, phase, at('Nov 22', '08:10', (p - 1) * 30), rd, { time: p <= 4 ? 180 : p <= 6 ? 150 : 120, rpm: p <= 4 ? 280 : p <= 6 ? 200 : 120, film: p <= 4 ? f9 : p <= 6 ? f3 : f05 });
    if (p === 5) {
      for (const [slot, h] of iceLive) {
        if (h.out === 'fail') {
          await remove(ice22, slot, 'fail', h.reason, at('Nov 22', '10:40'));
          iceLive.delete(slot);
        }
      }
    }
  }
  set(at('Nov 22', '14:35'));
  await a.unmountRun(ice22);
  for (const h of iceLive.values()) {
    set(at('Nov 22', '15:00'));
    await a.finalInspection({ chipId: ids.get(h.id)!, result: 'pass', values: vals(ics, finalOk) });
    if (h.id !== 'ICE-0127') {
      set(at('Nov 22', '15:05'));
      await a.checkOut(ids.get(h.id)!);
    }
  }

  // ---------- Today, Nov 23 ----------
  // Iceman FX-ICE-02: 16 chips, pass 8 on 0.5 µm, slots 4 and 11 off on stand by
  const iceToday: [string, number][] = Array.from({ length: 16 }, (_, i) => ['ICE-' + String(133 + i).padStart(4, '0'), 125 + i * 3]);
  for (const [k, [code, above]] of iceToday.entries()) await checkIn(ics, ice, code, above, at('Nov 23', '06:50', k));
  const ice23 = await start(ice, 'FX-ICE-02', iceToday.map(([code], i) => [i + 1, code]), at('Nov 23', '07:05'));
  const wp = iceToday.map(([, a0], i) => {
    const out = i === 3 || i === 10;
    return [[0, a0], [4, 30 + ((i * 7) % 11) - 5], [6, 10 + ((i * 5) % 7) - 3], [8, out ? 0 : r1(1.5 + (i % 5) * 0.6)]] as [number, number][];
  });
  const interp = (pts: [number, number][], p: number) => {
    const j = pts.findIndex((q) => q[0] >= p);
    const [pa, va] = pts[j - 1]!;
    const [pb, vb] = pts[j]!;
    return r1(va + ((vb - va) * (p - pa)) / (pb - pa));
  };
  const iceTimes = ['07:30', '07:55', '08:20', '08:40', '09:05', '09:25', '09:50', '10:15'];
  for (let p = 1; p <= 8; p++) {
    const phase = p <= 4 ? P9 : p <= 6 ? P3 : P05;
    const rd = new Map(wp.map((pts, i) => [i + 1, interp(pts, p)]));
    await pass(ics, ice23, phase, at('Nov 23', iceTimes[p - 1]!), rd, { time: p <= 4 ? 180 : p <= 6 ? 150 : 120, rpm: p <= 4 ? 280 : p <= 6 ? 200 : 120, film: p <= 4 ? f9 : p <= 6 ? f3 : f05 });
  }
  await remove(ice23, 4, 'stand_by', null, at('Nov 23', '10:20'));
  await remove(ice23, 11, 'stand_by', null, at('Nov 23', '10:21'));

  // LPDN2 expected list for today, then FX-LP-01 at pass 4 on 9 µm
  set(at('Nov 23', '07:30'));
  await a.importExpectedList(lp, [['Chip ID'], ...Array.from({ length: 12 }, (_, i) => ['LPDN2-' + String(41 + i).padStart(4, '0')])], 'Nov 23 expected');
  const lpToday: [string, number, number][] = [
    ['LPDN2-0041', 152.4, 41.8],
    ['LPDN2-0042', 128.6, 84.0],
    ['LPDN2-0043', 166.1, 37.2],
    ['LPDN2-0044', 174.3, 61.5],
    ['LPDN2-0045', 141.8, 52.7],
    ['LPDN2-0046', 135.2, 29.4],
  ];
  for (const [k, [code, above]] of lpToday.entries()) await checkIn(lps, lp, code, above, at('Nov 23', '07:40', k * 2));
  const lp23 = await start(lp, 'FX-LP-01', lpToday.map(([code], i) => [i + 1, code]), at('Nov 23', '08:05'));
  const lpTimes = ['08:20', '08:50', '09:20', '09:50'];
  for (let p = 1; p <= 4; p++) {
    const rd = new Map<number, number>();
    lpToday.forEach(([code, above, end], i) => {
      const lastPass = code === 'LPDN2-0042' ? 2 : 4;
      if (p <= lastPass) rd.set(i + 1, p === lastPass ? end : r1(above - ((above - end) * p) / lastPass));
    });
    await pass(lps, lp23, P9, at('Nov 23', lpTimes[p - 1]!), rd, { time: 180, rpm: 300, film: f9 });
    if (p === 2) await remove(lp23, 2, 'fail', 'Split', at('Nov 23', '08:55'));
  }
  await remove(lp23, 5, 'rework', 'Skew over tolerance', at('Nov 23', '09:52'));
  await checkIn(lps, lp, 'LPDN2-0047', 148.7, at('Nov 23', '08:30'));
}

function recipeValues(onePolish: boolean) {
  return {
    phases: {
      p9: { used: true, switchAt: 40, switchNote: '30 ± 10 µm' },
      p6: { used: false },
      p3: { used: true, switchAt: 10, switchNote: '~10 µm' },
      p05: { used: true, note: onePolish ? 'to the square · one at a time' : 'to the square · batch' },
    },
  };
}
