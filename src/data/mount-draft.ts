import { fail } from './errors';
import type { ChipId, FixtureId } from './types';

/**
 * Mount screen state before Start run. Pure: the UI keeps it, the adapter writes it once
 * with `startRun({ fixtureId, slots })`. Mount never loses a chip: a swapped-out chip is returned.
 */
export interface MountDraft {
  fixtureId: FixtureId;
  /** Index 0 = slot 1. */
  slots: (ChipId | null)[];
  /** Selected slot index, -1 when every slot is full. */
  target: number;
}

export function newMountDraft(fixture: { id: FixtureId; slots: number }): MountDraft {
  return { fixtureId: fixture.id, slots: Array<ChipId | null>(fixture.slots).fill(null), target: 0 };
}

export function selectSlot(d: MountDraft, index: number): MountDraft {
  if (index < 0 || index >= d.slots.length) fail('invalid_input', 'no such slot');
  return { ...d, target: index };
}

/** Places a chip in the selected slot. If the slot was full, the old chip is returned to waiting. */
export function placeChip(d: MountDraft, chipId: ChipId): { draft: MountDraft; slot: number; returned: ChipId | null } {
  if (d.target < 0) fail('invalid_input', 'All slots are full. Tap a slot to swap a chip.');
  const slots = d.slots.map((x) => (x === chipId ? null : x));
  const returned = slots[d.target] ?? null;
  slots[d.target] = chipId;
  return { draft: { ...d, slots, target: slots.findIndex((x) => x === null) }, slot: d.target + 1, returned };
}

/** "Back to waiting": empties the selected slot. */
export function clearSlot(d: MountDraft): { draft: MountDraft; returned: ChipId | null } {
  if (d.target < 0) return { draft: d, returned: null };
  const slots = d.slots.slice();
  const returned = slots[d.target] ?? null;
  slots[d.target] = null;
  return { draft: { ...d, slots }, returned };
}

/** The waiting list minus chips already placed in the draft. */
export function waitingNotPlaced<T extends ChipId | { chipId: ChipId }>(waiting: T[], d: MountDraft): T[] {
  const placed = new Set(d.slots.filter((x): x is ChipId => x !== null));
  return waiting.filter((w) => !placed.has(typeof w === 'string' ? w : (w as { chipId: ChipId }).chipId));
}
