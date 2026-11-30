// The two folds (design §6): a chip's events form a tree through base_event_id; a register is the set of
// its writes, linked by base ids. Both are pure functions of the facts present, so order never matters.
import { REWORK_EVENTS, TRANSITIONS, type TransitionName } from '../lifecycle';
import type { ChipStatus } from '../types';

export interface Stamped {
  id: string;
  hlc: number;
  device: string;
}
export const byStamp = (a: Stamped, b: Stamped) => a.hlc - b.hlc || (a.device < b.device ? -1 : a.device > b.device ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// ---------------------------------------------------------------- registers

export interface Write extends Stamped {
  value: unknown;
  /** The heads this write saw. A write that names a head supersedes it. */
  base: string[];
}

export interface RegisterState {
  value: unknown;
  heads: string[];
  /** Two or more heads with values that are not the same: a card. */
  conflict: boolean;
}

/** Heads are the writes no present write names as a base. The value is the latest head. */
export function register(writes: Write[], same: (a: unknown, b: unknown) => boolean = (a, b) => a === b): RegisterState | null {
  const named = new Set(writes.flatMap((w) => w.base));
  const heads = writes.filter((w) => !named.has(w.id)).sort(byStamp);
  if (!heads.length) return null;
  const distinct = heads.filter((h, i) => heads.findIndex((x) => same(x.value, h.value)) === i);
  return { value: heads.at(-1)!.value, heads: heads.map((h) => h.id), conflict: distinct.length > 1 };
}

// ---------------------------------------------------------------- chip events

export interface Ev extends Stamped {
  type: TransitionName;
  reason: string | null;
  run: string | null;
  slot: number | null;
  /** The chip's head event on the writing device when it logged this one. Null for a first event. */
  base: string | null;
  chipType: string;
  version: string;
}

export type Verdict = 'applied' | 'duplicate' | 'conflict' | 'waiting' | 'invalid';

export interface Fork {
  /** The applied event the groups fork from (null: the chip's first events). Names the card on every device. */
  from: string | null;
  /** Competing duplicate groups, each a list of event ids, earliest group first. */
  groups: string[][];
  chosen: string;
  how: 'provisional' | 'picked' | 'picks disagree';
}

export interface ChipFold {
  state: ChipStatus | null;
  placement: { run: string | null; slot: number | null };
  head: string | null;
  rework: number;
  verdict: Record<string, Verdict>;
  conflicts: number;
  forks: Fork[];
  applied: string[];
  /** Chip type and setup version of the first applied event, else of the earliest expect. */
  chipType: string | null;
  version: string | null;
}

const valid = (t: TransitionName, s: ChipStatus | null) => (TRANSITIONS[t].from as readonly (ChipStatus | null)[]).includes(s);
const LEAVES: TransitionName[] = ['stand_by', 'unmount', 'remove_rework', 'remove_fail'];
const sameAction = (a: Ev, b: Ev) => a.type === b.type && a.run === b.run && a.slot === b.slot && a.reason === b.reason && a.chipType === b.chipType;

/**
 * Walks the event tree from the root. Children of a node are grouped into duplicates (same action).
 * One group: it applies. Several: a fork. A pick write naming one of its events chooses that group;
 * without one, the earliest group stands until someone picks. Expect events never fork a story.
 */
export function foldChip(events: Ev[], picks: Write[] = []): ChipFold {
  const byId = new Map(events.map((e) => [e.id, e]));
  const verdict: Record<string, Verdict> = {};
  const expects = events.filter((e) => e.type === 'expect').sort(byStamp);
  expects.forEach((e, i) => (verdict[e.id] = i === 0 ? 'applied' : 'duplicate'));

  const ROOT = '';
  const kids = new Map<string, Ev[]>();
  const parentOf = (e: Ev): string | undefined => {
    let b = e.base;
    for (;;) {
      if (b === null) return ROOT;
      const p = byId.get(b);
      if (!p) return undefined; // its base has not arrived yet
      if (p.type !== 'expect') return b;
      b = p.base;
    }
  };
  for (const e of events) {
    if (e.type === 'expect') continue;
    const p = parentOf(e);
    if (p === undefined) verdict[e.id] = 'waiting';
    else kids.set(p, [...(kids.get(p) ?? []), e]);
  }
  const markTree = (e: Ev, v: Verdict) => {
    verdict[e.id] = v;
    for (const k of kids.get(e.id) ?? []) markTree(k, v);
  };

  let state: ChipStatus | null = expects.length ? 'expected' : null;
  let placement: ChipFold['placement'] = { run: null, slot: null };
  let head: string | null = null;
  const applied: Ev[] = [];
  const forks: Fork[] = [];
  let frontier = [ROOT];
  for (;;) {
    const children = frontier.flatMap((p) => kids.get(p) ?? []).sort(byStamp);
    if (!children.length) break;
    const groups: Ev[][] = [];
    for (const c of children) {
      const g = groups.find((x) => sameAction(x[0]!, c));
      if (g) g.push(c);
      else groups.push([c]);
    }
    let chosen = groups[0]!;
    if (groups.length > 1) {
      const members = new Map(groups.flatMap((g) => g.map((e) => [e.id, g] as const)));
      const relevant = picks.filter((p) => members.has(p.value as string));
      const r = register(relevant);
      let how: Fork['how'] = 'provisional';
      if (r) {
        chosen = members.get(r.value as string)!;
        const named = new Set(r.heads.map((h) => members.get(relevant.find((p) => p.id === h)!.value as string)));
        how = named.size > 1 ? 'picks disagree' : 'picked';
      }
      forks.push({ from: head, groups: groups.map((g) => g.map((e) => e.id)), chosen: chosen[0]!.id, how });
      for (const g of groups) if (g !== chosen) for (const e of g) markTree(e, 'conflict');
    }
    const [canon, ...dups] = chosen;
    const leaveMismatch = LEAVES.includes(canon!.type) && (canon!.run !== placement.run || canon!.slot !== placement.slot);
    if (!valid(canon!.type, state) || leaveMismatch) {
      for (const e of chosen) markTree(e, 'invalid');
      break;
    }
    verdict[canon!.id] = 'applied';
    for (const d of dups) verdict[d.id] = 'duplicate';
    applied.push(canon!);
    state = TRANSITIONS[canon!.type].to;
    placement = canon!.type === 'mount' ? { run: canon!.run, slot: canon!.slot } : state === 'on_fixture' ? placement : { run: null, slot: null };
    head = canon!.id;
    frontier = chosen.map((e) => e.id);
  }
  for (const e of events) verdict[e.id] ??= 'waiting'; // below an event that is still waiting
  const first = applied[0] ?? expects[0];
  return {
    state,
    placement,
    head,
    rework: applied.filter((e) => REWORK_EVENTS.includes(e.type)).length,
    verdict,
    conflicts: Object.values(verdict).filter((v) => v === 'conflict').length,
    forks,
    applied: applied.map((e) => e.id),
    chipType: first?.chipType ?? null,
    version: first?.version ?? null,
  };
}
