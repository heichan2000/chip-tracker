// Synthetic sync state for the mockups. It is shaped like what the engine stores (sync_applied ranges,
// the outbox, card heads and fork groups), and every number a board shows is computed here from it.
// Chips, operators and readings come from the laptop mockups' data, which comes from the phone sample data.
import { CHIPS, LP_PASSES, OPERATORS, chip, countsOf, f1, lid, passAvg, prevReading, removed } from '../../2026-11-24-laptop-v1/src/data.mjs';

export { OPERATORS, chip, f1, lid, passAvg, prevReading, removed, LP_PASSES };

// "Today" for the sync boards: after the laptops started (week of Nov 30) and sync shipped.
export const TODAY = '2026-12-07';
export const TODAY_LABEL = 'Mon Dec 7';
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** '2026-12-07 10:40' → 'Today 10:40', '2026-11-30 07:20' → 'Nov 30 07:20'. */
export function when(at, { time = true } = {}) {
  const [d, t] = at.split(' ');
  const day = d === TODAY ? 'Today' : `${MON[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
  return time && t ? `${day} ${t}` : day;
}
export const timeOf = (at) => at.split(' ')[1];

// ---------- devices ----------
// The device id is the engine's (app_meta.device_id). The label has no home in the engine yet: gap G1.
export const DEVICES = [
  { id: '3f9a2c41-7d0e-4b6a-9c15-2a8e6d40b7f3', label: 'DESK-1', kind: 'laptop' },
  { id: 'a1b27c90-55e3-4f12-8d6b-0c9e41f2a6d8', label: 'DESK-2', kind: 'laptop', me: true },
  { id: 'c84e0b6d-2a91-4e77-b3f0-9d16a5c2e04b', label: 'DESK-3', kind: 'laptop' },
  { id: '7c41e9a2-0b38-4d5f-a6e1-52f9c8b3d710', label: "Jin's phone", kind: 'phone' },
];
export const dev = (label) => DEVICES.find((d) => d.label === label);
export const ME = DEVICES.find((d) => d.me);
export const short = (id) => id.slice(0, 8);

// ---------- what this laptop (DESK-2) has applied: sync_applied rows, file ranges are (from, to] ----------
const APPLIED = [
  { dev: 'DESK-1', from: 0, to: 1240, at: '2026-12-07 10:01' },
  { dev: 'DESK-1', from: 1240, to: 1300, at: '2026-12-07 10:15' },
  { dev: 'DESK-3', from: 0, to: 640, at: '2026-12-07 09:40' },
  { dev: "Jin's phone", from: 0, to: 300, at: '2026-12-02 18:02', relay: 'DESK-2' },
  // the phone's 300 to 412 file was on a lost USB drive
  { dev: "Jin's phone", from: 412, to: 498, at: '2026-12-07 07:20', relay: 'DESK-2' },
];
/** Rows a stream is known to be missing, exactly as engine.gaps() computes them. */
export function gapsOf(applied) {
  const out = [];
  for (const d of [...new Set(applied.map((a) => a.dev))]) {
    let upTo = 0;
    for (const a of applied.filter((x) => x.dev === d).sort((x, y) => x.from - y.from)) {
      if (a.from > upTo) out.push({ dev: d, from: upTo + 1, to: a.from });
      upTo = Math.max(upTo, a.to);
    }
  }
  return out;
}
const latest = (xs) => xs.reduce((m, x) => (x > m ? x : m), '');

// DESK-2's own stream: outbox rows and how far publishing took them.
const OUTBOX = 1288;
const PUBLISHED_TO = 1285;
const LAST_PUBLISH = '2026-12-07 10:16';

// Files the last poll could not use. Paths follow the engine's names: <from>-<to>-<12 hex of the body hash>.
const filePath = (label, from, to, hash) => `devices/${dev(label).id}/2026-12/${String(from).padStart(10, '0')}-${String(to).padStart(10, '0')}-${hash}.ctsync`;
const WAITING = [filePath('DESK-1', 1300, 1310, '9b04e1c27a3f')];
const HELD = [filePath('DESK-3', 640, 702, '4d2f8e0a61bc')];
const DAMAGED = [];
const IGNORED = ['0000001240-0000001300-6e1d0c9f4a27 (1).ctsync', '.partial-5c1b'];
const PARKED = 4;
const FILES_AHEAD_MIN = 7;

/** A path's stream and range, read from the file name. */
export function fileOf(path) {
  const [, id, from, to] = path.match(/^devices\/([^/]+)\/.*?(\d{10})-(\d{10})-[0-9a-f]{12}\.ctsync$/);
  return { dev: DEVICES.find((d) => d.id === id).label, from: Number(from) + 1, to: Number(to) };
}

// ---------- cards (sync_cards rows, with ids already resolved to labels: gap G5) ----------
// Register and value cards: heads, the latest head shows until someone picks. Fork cards: groups of
// duplicate events, the earliest group stands until someone picks (design section 6).
export const CARDS = [
  {
    key: 'fork␟ice-0136␟stand-by', kind: 'fork', chip: 'ICE-0136', how: 'provisional', after: 'Stand By (pass 8, FX-ICE-02 slot 4)',
    groups: [
      [{ type: 'final_pass', label: 'Final inspection · PASS', dev: 'DESK-1', by: 'Arjun', at: '2026-12-07 10:40' }],
      [{ type: 'final_rework', label: 'Final inspection · REWORK', reason: 'Edge chipping', dev: 'DESK-3', by: 'Sofia', at: '2026-12-07 10:42' }],
    ],
    then: [['Check-Out list · waiting to tick'], ['Failed chips · waiting to remount']],
  },
  {
    key: 'fork␟lpdn2-0045␟pass-4', kind: 'fork', chip: 'LPDN2-0045', how: 'picks disagree', after: 'pass 4 (FX-LP-01 slot 5)',
    groups: [
      [{ type: 'remove_rework', label: 'Removed after pass 4 · REWORK', reason: 'Skew over tolerance', dev: 'DESK-2', by: 'Mina', at: '2026-12-07 09:52' }],
      [{ type: 'remove_fail', label: 'Removed after pass 4 · FAIL', reason: 'Skew over tolerance', dev: 'DESK-1', by: 'Arjun', at: '2026-12-07 09:53' }],
    ],
    // pick writes on the fork that did not see each other (gap G6: the card does not carry them yet)
    picks: [{ group: 1, dev: 'DESK-1', by: 'Arjun', at: '2026-12-07 11:04' }, { group: 0, dev: 'DESK-2', by: 'Jin', at: '2026-12-07 11:05' }],
  },
  {
    key: 'value␟fx-lp-01-p4-s6', kind: 'value', what: 'FX-LP-01 · pass 4 · slot 6', field: 'µm left to square', unit: 'µm', chip: 'LPDN2-0046', pass: 4, slot: 6, old: 24.9,
    heads: [{ value: 29.4, dev: 'DESK-2', by: 'Mina', at: '2026-12-07 09:58' }, { value: 29.1, dev: 'DESK-1', by: 'Arjun', at: '2026-12-07 09:59' }],
  },
  {
    key: 'register␟fixtures␟fx-lp-02␟slots', kind: 'register', what: 'FX-LP-02', field: 'Slots', chipType: 'LPDN2',
    heads: [{ value: 4, show: '4 slots', dev: 'DESK-1', by: 'Jin', at: '2026-11-30 07:30' }, { value: 6, show: '6 slots', dev: "Jin's phone", by: 'Jin', at: '2026-12-04 08:10' }],
    runs: 0,
  },
  {
    key: 'register␟chip_types␟lpdn2␟current_setup_version_id', kind: 'register', what: 'LPDN2', field: 'Current setup version', setup: true,
    heads: [
      { value: 'phone-v3', show: 'v3 · made on Jin\'s phone', dev: "Jin's phone", by: 'Jin', at: '2026-11-20 16:30' },
      { value: 'template-v1', show: 'v1 · from the LPDN2 template', dev: 'DESK-1', by: 'Jin', at: '2026-11-30 07:20' },
      { value: 'template-v1', show: 'v1 · from the LPDN2 template', dev: 'DESK-2', by: 'Jin', at: '2026-11-30 07:24' },
      { value: 'template-v1', show: 'v1 · from the LPDN2 template', dev: 'DESK-3', by: 'Jin', at: '2026-11-30 07:31' },
    ],
  },
  {
    key: 'deleted␟ice-0127', kind: 'deleted', chip: 'ICE-0127',
    del: { dev: 'DESK-2', by: 'Jin', at: '2026-12-07 08:10', headWas: 'Final inspection · PASS' },
    since: { label: 'Checked out · logged in MES', dev: 'DESK-1', by: 'Arjun', at: '2026-12-07 08:12' },
  },
];

export const KIND = {
  fork: { tag: 'Two outcomes', filter: 'Two outcomes' },
  value: { tag: 'Fixed two ways', filter: 'Fixes' },
  register: { tag: 'Two values', filter: 'Values' },
  deleted: { tag: 'Deleted, then logged', filter: 'Deleted' },
};

/** The time a card is sorted by: its latest side. */
export function cardAt(c) {
  if (c.kind === 'fork') return latest([...c.groups.flat().map((e) => e.at), ...(c.picks ?? []).map((p) => p.at)]);
  if (c.kind === 'deleted') return latest([c.del.at, c.since.at]);
  return latest(c.heads.map((h) => h.at));
}
export const CARDS_SORTED = [...CARDS].sort((a, b) => cardAt(b).localeCompare(cardAt(a)));

/** Heads grouped by value, earliest first; the latest head's value shows until a pick. */
export function headGroups(c) {
  const groups = [];
  for (const h of [...c.heads].sort((a, b) => a.at.localeCompare(b.at))) {
    const g = groups.find((x) => x.value === h.value);
    if (g) g.heads.push(h);
    else groups.push({ value: h.value, show: h.show ?? f1(h.value), heads: [h] });
  }
  const shows = [...c.heads].sort((a, b) => a.at.localeCompare(b.at)).at(-1).value;
  for (const g of groups) g.shows = g.value === shows;
  return groups;
}
/** The fork group that stands: with picks, the latest pick; without, the earliest group. */
export function standing(c) {
  if (!c.picks?.length) return 0;
  return [...c.picks].sort((a, b) => a.at.localeCompare(b.at)).at(-1).group;
}

// ---------- the merged chips: the laptop chips with this state folded in ----------
const merged = CHIPS.filter((c) => c.short !== 'ICE-0127') // deleted on DESK-2: the delete stands until someone restores
  .map((c) => (c.short === 'ICE-0136' ? { ...c, st: 'mes', when: 'Today 10:40', by: 'Arjun' } : c)); // the provisional Pass
export const SYNC_CHIPS = merged;
export const COUNTS = countsOf(merged);

/** Chips logged with each LPDN2 setup in the merged data: before the laptops on the phone versions, after on template v1. */
export const SETUP_CHIPS = {
  'phone-v3': merged.filter((c) => c.type === 'LPDN2' && !c.when.startsWith('Today')).length,
  'template-v1': merged.filter((c) => c.type === 'LPDN2' && c.when.startsWith('Today')).length,
};
export const SETUP_HISTORY = [
  { v: 'v1', from: "Jin's phone", at: '2026-11-11 08:00' },
  { v: 'v2', from: "Jin's phone", at: '2026-11-16 08:00' },
  { v: 'v3', from: "Jin's phone", at: '2026-11-20 16:30', key: 'phone-v3' },
  { v: 'v1', from: 'LPDN2 template · DESK-1, DESK-2, DESK-3', at: '2026-11-30 07:20', key: 'template-v1' },
];

// ---------- Sync status, as engine.status() returns it plus the gaps' fields ----------
export const STATUS = {
  folder: 'ok',
  path: String.raw`C:\Users\lab\Box\Chip Tracker`, // gap G2; the app keeps its files in chip-tracker-sync inside it
  outbox: OUTBOX,
  publishedTo: PUBLISHED_TO,
  waitingForBox: OUTBOX - PUBLISHED_TO,
  lastPublish: LAST_PUBLISH, // gap G3
  lastMerge: latest(APPLIED.map((a) => a.at)), // gap G3: in sync_applied.at, not in SyncStatus
  parked: PARKED,
  cards: CARDS.length,
  waiting: WAITING.map(fileOf),
  held: HELD.map(fileOf),
  damaged: DAMAGED.map(fileOf),
  ignored: IGNORED.length,
  gaps: gapsOf(APPLIED),
  filesAheadMin: FILES_AHEAD_MIN,
};

/** Devices this laptop has read, with the last file applied from each: gap G4 (the rows are in sync_applied). */
export const SEEN = DEVICES.map((d) => {
  if (d.me) return { ...d, last: LAST_PUBLISH, rows: OUTBOX };
  const a = APPLIED.filter((x) => x.dev === d.label);
  return { ...d, last: latest(a.map((x) => x.at)), rows: Math.max(...a.map((x) => x.to)), relay: [...new Set(a.map((x) => x.relay).filter(Boolean))].join(', ') };
});

/** The top bar's one line: the most urgent state first. */
export function topLine(s = STATUS) {
  const parts = [];
  if (s.cards) parts.push(`${s.cards} sync card${s.cards === 1 ? '' : 's'}`);
  if (s.held.length) parts.push('update needed');
  else if (s.waiting.length) parts.push(`${s.waiting.length} file waiting`);
  return { cls: parts.length ? 'warn' : '', text: parts.length ? parts.join(' · ') : `Synced ${timeOf(s.lastMerge)} · ${SEEN.filter((d) => d.kind === 'laptop').length} laptops` };
}

// ---------- the phone file imported on board 22 (the 412 to 498 file) ----------
const imported = APPLIED.find((a) => a.dev === "Jin's phone" && a.from === 412);
export const IMPORT = {
  name: `chip-tracker-${short(dev("Jin's phone").id)}-${imported.from}-${imported.to}.ctsync`,
  dev: imported.dev,
  from: imported.from + 1,
  to: imported.to,
  rows: imported.to - imported.from,
  at: imported.at,
  inserted: imported.to - imported.from, // every row was new here
  parkedBefore: 0,
  parkedAfter: 0,
  cardsBefore: CARDS.length - 1,
  cardsAfter: CARDS.length, // the FX-LP-02 slots card came with this file
  relay: `devices/${ME.id}/relay/${dev("Jin's phone").id}/`,
};

// ---------- the phone (board 23): its own outbox and export marks ----------
const PHONE_OUTBOX = 561;
const PHONE_EXPORTED_TO = 498;
// What the next export holds, by kind. The engine has the rows, not this split yet: gap G10.
const PHONE_NEXT = [['Chip events', 9], ['Records and first values', 42], ['Fixes', 1], ['Names, labels and settings', 11]];
export const PHONE = {
  outbox: PHONE_OUTBOX,
  exportedTo: PHONE_EXPORTED_TO,
  since: PHONE_OUTBOX - PHONE_EXPORTED_TO,
  lastExport: '2026-12-07 07:15', // gap G3
  next: PHONE_NEXT,
  nextSum: PHONE_NEXT.reduce((a, [, n]) => a + n, 0),
  file: `chip-tracker-${short(dev("Jin's phone").id)}-${PHONE_EXPORTED_TO}-${PHONE_OUTBOX}.ctsync`,
  fileAll: `chip-tracker-${short(dev("Jin's phone").id)}-0-${PHONE_OUTBOX}.ctsync`,
};
if (PHONE.nextSum !== PHONE.since) throw new Error('phone export split does not add up to the rows since the last export');
