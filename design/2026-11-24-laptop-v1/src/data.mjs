// Synthetic data for the laptop mockups. Everything comes from the phone sample dataset
// (design/2026-11-23-phone-v1/sample-data) and the live state in screens/Prototype.dc.html initial().
// Counts, averages and removals are computed here, never typed into the boards.
import { readFileSync } from 'node:fs';

const ds = JSON.parse(readFileSync(new URL('../../2026-11-23-phone-v1/sample-data/2026-11-23-sample-dataset.json', import.meta.url), 'utf8'));

export const r1 = (x) => Math.round(x * 10) / 10;
export const f1 = (x) => (x == null ? '—' : r1(x).toFixed(1));

/** Long synthetic chip IDs (TYPE-WAFER-LOT-SEQ-X) so the boards prove long IDs fit. The SEQ matches sample-data. */
export function lid(short) {
  const [t, n] = short.split('-');
  const seq = Number(n);
  if (t === 'LPDN2') {
    const [w, lot] = seq <= 18 ? ['W90A', '901'] : seq <= 30 ? ['W90B', '902'] : seq <= 39 ? ['W90C', '903'] : ['W90D', '904'];
    return `LPDN2-${w}-${lot}-${n}-X`;
  }
  const [w, lot] = seq <= 132 ? ['W91A', '911'] : ['W91B', '912'];
  return `ICE-${w}-${lot}-${n}-X`;
}

export const OPERATORS = [
  { name: 'Mina', ini: 'MI', last: 'Today 07:40 · DESK-2', key: 1 },
  { name: 'Arjun', ini: 'AR', last: 'Today 06:50 · DESK-1', key: 2 },
  { name: 'Sofia', ini: 'SO', last: 'Nov 22 · DESK-3', key: 3 },
  { name: 'Tomas', ini: 'TO', last: 'Nov 20 · DESK-1', key: 4 },
  { name: 'Jin', ini: 'JI', last: 'Today 06:30 · phone', key: 5 },
];

// ---------- chips (same 83 chips as the phone prototype) ----------
const chips = new Map();
const C = (short, type, st, o = {}) => chips.set(short, { short, id: lid(short), type, st, rework: 0, above: null, last: null, run: null, slot: null, reason: '', recipe: null, when: '', by: 'Jin', ...o });

C('LPDN2-0041', 'LPDN2', 'run', { recipe: 'v3', run: 'FX-LP-01', slot: 1, above: 152.4, last: 41.8, when: 'Today 09:50', by: 'Mina' });
C('LPDN2-0042', 'LPDN2', 'scrap', { recipe: 'v3', reason: 'Split', above: 128.6, last: 84.0, when: 'Today 08:55', by: 'Mina' });
C('LPDN2-0043', 'LPDN2', 'run', { recipe: 'v3', run: 'FX-LP-01', slot: 3, above: 166.1, last: 37.2, when: 'Today 09:50', by: 'Mina' });
C('LPDN2-0044', 'LPDN2', 'run', { recipe: 'v3', run: 'FX-LP-01', slot: 4, above: 174.3, last: 61.5, when: 'Today 09:50', by: 'Mina' });
C('LPDN2-0045', 'LPDN2', 'mount', { recipe: 'v3', rework: 1, reason: 'Skew over tolerance', above: 141.8, last: 52.7, when: 'Today 09:52', by: 'Mina' });
C('LPDN2-0046', 'LPDN2', 'run', { recipe: 'v3', run: 'FX-LP-01', slot: 6, above: 135.2, last: 29.4, when: 'Today 09:58', by: 'Mina' });
C('LPDN2-0039', 'LPDN2', 'mount', { recipe: 'v3', rework: 1, reason: 'Skew over tolerance', above: 161.0, last: 58.3, when: 'Nov 22 10:30' });
C('LPDN2-0047', 'LPDN2', 'mount', { above: 148.7, when: 'Today 08:30', by: 'Mina' });
for (const n of ['0048', '0049', '0050', '0051', '0052']) C('LPDN2-' + n, 'LPDN2', 'intake', { when: 'Today 07:30', by: 'Jin' });
C('LPDN2-0036', 'LPDN2', 'mes', { recipe: 'v3', above: 133.5, last: 0, when: 'Nov 22 13:40' });
C('LPDN2-0035', 'LPDN2', 'done', { recipe: 'v3', above: 157.2, last: 0, when: 'Nov 22 13:35' });
C('LPDN2-0037', 'LPDN2', 'scrap', { recipe: 'v3', reason: 'Past polish square', above: 149.9, when: 'Nov 22 11:10' });
C('LPDN2-0038', 'LPDN2', 'rejected', { reason: 'Dicing damage', when: 'Nov 22 08:19' });
C('ICE-0127', 'Iceman', 'mes', { above: 138.0, last: 0, when: 'Nov 22 15:00' });
C('ICE-0126', 'Iceman', 'done', { above: 129.5, last: 0, when: 'Nov 22 15:05' });

// FX-ICE-02: 16 slots, passes at 9 / 3 / 0.5 µm, slots 4 and 11 reached the square on pass 8 (Stand By).
export const ICE_SLOTS = [];
for (let i = 0; i < 16; i++) {
  const short = 'ICE-' + String(133 + i).padStart(4, '0');
  const out = i === 3 || i === 10;
  const a = 125 + i * 3;
  const v8 = out ? 0 : r1(1.5 + (i % 5) * 0.6);
  ICE_SLOTS.push({ n: i + 1, short, id: lid(short), out, last: v8 });
  C(short, 'Iceman', out ? 'final' : 'run', { run: out ? null : 'FX-ICE-02', slot: i + 1, above: a, last: v8, when: 'Today 10:15', by: 'Arjun' });
}

for (const h of ds.hist) {
  C(h.id, 'LPDN2', h.out === 'pass' ? 'done' : 'scrap', { recipe: h.recipe, above: h.above, last: h.out === 'pass' ? 0 : null, reason: h.reason, rework: h.rework, when: h.date + (h.out === 'pass' ? ' 14:15' : ' 11:30') });
}
for (const h of ds.ice) {
  C(h.id, 'Iceman', h.out === 'pass' ? 'done' : 'scrap', { above: h.above, last: h.out === 'pass' ? 0 : null, reason: h.reason, when: h.date + (h.out === 'pass' ? ' 15:05' : ' 10:40') });
}

export const CHIPS = [...chips.values()];
export const chip = (short) => chips.get(short);

const BADGE = { intake: ['EXPECTED', 'wait'], mount: ['WAITING', 'run'], run: ['IN PROGRESS', 'run'], final: ['FINAL', 'run'], mes: ['CHECK-OUT', 'wait'], done: ['CHECKED OUT', 'pass'], scrap: ['FAIL', 'fail'], rejected: ['REJECTED', 'fail'] };
export function badge(c) {
  if (c.st === 'mount' && c.rework > 0) return ['REWORK ×' + c.rework, 'rework'];
  return BADGE[c.st];
}
export function whereNow(c) {
  switch (c.st) {
    case 'intake': return 'On the expected list';
    case 'mount': return c.rework ? 'Rework · waiting to mount' : 'Waiting to mount';
    case 'run': return `${c.run} · slot ${c.slot}`;
    case 'final': return 'Stand By · final inspection';
    case 'mes': return 'Passed · log in MES';
    case 'done': return 'Checked out';
    case 'scrap': return 'Fail · ' + c.reason;
    case 'rejected': return 'Rejected · ' + c.reason;
  }
}

// ---------- route counts (Home, rail) ----------
/** Route counts of a set of chips. The sync mockups count their merged chips with it. */
export function countsOf(chips) {
  const count = (f) => chips.filter(f).length;
  return {
  checkIn: count((c) => c.st === 'intake'),
  mount: count((c) => c.st === 'mount' && !c.rework),
  grind: count((c) => c.st === 'run'),
  final: count((c) => c.st === 'final'),
  checkOut: count((c) => c.st === 'mes'),
  failed: count((c) => c.st === 'mount' && c.rework > 0),
  total: CHIPS.length,
  lpdn2: count((c) => c.type === 'LPDN2'),
  iceman: count((c) => c.type === 'Iceman'),
  };
}
export const COUNTS = countsOf(CHIPS);
export const ZERO_COUNTS = Object.fromEntries(Object.keys(COUNTS).map((k) => [k, 0]));

// ---------- FX-LP-01 passes (interpolated exactly like the phone prototype) ----------
export const LP_START = { 1: 152.4, 2: 128.6, 3: 166.1, 4: 174.3, 5: 141.8, 6: 135.2 };
const LP_WP = { 1: [[0, 152.4], [4, 41.8]], 2: [[0, 128.6], [2, 84.0]], 3: [[0, 166.1], [4, 37.2]], 4: [[0, 174.3], [4, 61.5]], 5: [[0, 141.8], [4, 52.7]], 6: [[0, 135.2], [4, 29.4]] };
export const LP_SLOTS = [1, 2, 3, 4, 5, 6].map((n) => ({ n, short: 'LPDN2-00' + (40 + n), id: lid('LPDN2-00' + (40 + n)) }));
function readingAt(slot, p) {
  const pts = LP_WP[slot];
  if (p > pts[pts.length - 1][0]) return null;
  const j = pts.findIndex((q) => q[0] >= p);
  const [pa, va] = pts[j - 1];
  const [pb, vb] = pts[j];
  return r1(va + ((vb - va) * (p - pa)) / (pb - pa));
}
/** passes[p] = { slot: reading } for p = 1..4 */
export const LP_PASSES = {};
for (let p = 1; p <= 4; p++) {
  LP_PASSES[p] = {};
  for (const s of [1, 2, 3, 4, 5, 6]) {
    const v = readingAt(s, p);
    if (v != null) LP_PASSES[p][s] = v;
  }
}
export const prevReading = (slot, p) => (p === 1 ? LP_START[slot] : LP_PASSES[p - 1][slot]);
export const removed = (slot, p, value) => r1(prevReading(slot, p) - value);
export function passAvg(p, vals = LP_PASSES[p]) {
  const rs = Object.entries(vals).filter(([, v]) => v != null).map(([s, v]) => prevReading(Number(s), p) - v);
  return rs.length ? r1(rs.reduce((a, b) => a + b, 0) / rs.length) : null;
}
export const LP_PASS_META = { 1: { t: '3:00', rpm: '300', by: 'Mina', at: '08:20' }, 2: { t: '3:00', rpm: '300', by: 'Mina', at: '08:50' }, 3: { t: '3:00', rpm: '300', by: 'Mina', at: '09:20' }, 4: { t: '3:00', rpm: '300', by: 'Mina', at: '09:50' } };
// Recipe v3 switch rule for 9 µm: a slot is near the switch at <= 40 µm left (30 ± 10 band). A recipe value, not a code constant in the app.
export const NEAR_9 = 40;

// ---------- today's activity (Home) ----------
export const TODAY = [
  ['10:15', 'Arjun', 'DESK-1', 'Pass 8 · FX-ICE-02 · 0.5 µm · slots 4, 11 reached the square → Stand By'],
  ['09:58', 'Mina', 'DESK-2', 'Fixed pass 4 · FX-LP-01 · slot 6 · 24.9 → 29.4 µm'],
  ['09:52', 'Mina', 'DESK-2', 'Removed slot 5 · ' + lid('LPDN2-0045') + ' · REWORK · Skew over tolerance'],
  ['09:50', 'Mina', 'DESK-2', 'Pass 4 · FX-LP-01 · 9 µm · 5 readings'],
  ['09:25', 'Arjun', 'DESK-1', 'Pass 6 · FX-ICE-02 · 3 µm · 16 readings'],
  ['08:55', 'Mina', 'DESK-2', 'Removed slot 2 · ' + lid('LPDN2-0042') + ' · FAIL · Split'],
  ['08:40', 'Arjun', 'DESK-1', 'Pass 4 · FX-ICE-02 · 9 µm · 16 readings'],
  ['08:30', 'Mina', 'DESK-2', 'Check-In · ' + lid('LPDN2-0047') + ' · accepted'],
  ['08:05', 'Mina', 'DESK-2', 'Started run · FX-LP-01 · 6 chips'],
];
export const TODAY_TOTALS = {
  checkedIn: CHIPS.filter((c) => c.when.startsWith('Today') && c.above != null && c.type).length,
  passes: 4 + 8,
  rework: CHIPS.filter((c) => c.when.startsWith('Today') && c.st === 'mount' && c.rework).length,
  fail: CHIPS.filter((c) => c.when.startsWith('Today') && c.st === 'scrap').length,
};

export const STATS = ds.stats;
export const SCATTER_N = ds.scatter.length;
