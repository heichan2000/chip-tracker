import { describe, expect, it } from 'vitest';
import { clearSlot, newMountDraft, placeChip, selectSlot, waitingNotPlaced } from './mount-draft';
import type { ChipId, FixtureId } from './types';

const fx = { id: 'fx1' as FixtureId, slots: 3 };
const a = 'a' as ChipId;
const b = 'b' as ChipId;
const c = 'c' as ChipId;

describe('mount draft', () => {
  it('fills slots in order and moves the target to the next empty slot', () => {
    let d = newMountDraft(fx);
    expect(d.target).toBe(0);
    d = placeChip(d, a).draft;
    d = placeChip(d, b).draft;
    expect(d.slots).toEqual([a, b, null]);
    expect(d.target).toBe(2);
    d = placeChip(d, c).draft;
    expect(d.target).toBe(-1);
    expect(() => placeChip(d, 'x' as ChipId)).toThrow(/full/);
  });

  it('swapping into a full slot returns the old chip to waiting', () => {
    let d = placeChip(placeChip(newMountDraft(fx), a).draft, b).draft;
    d = selectSlot(d, 1);
    const r = placeChip(d, c);
    expect(r.returned).toBe(b);
    expect(r.draft.slots).toEqual([a, c, null]);
    expect(waitingNotPlaced([a, b, c], r.draft)).toEqual([b]);
  });

  it('back to waiting empties the selected slot', () => {
    let d = placeChip(newMountDraft(fx), a).draft;
    d = selectSlot(d, 0);
    const r = clearSlot(d);
    expect(r.returned).toBe(a);
    expect(r.draft.slots).toEqual([null, null, null]);
  });

  it('a chip already placed moves instead of being duplicated', () => {
    let d = placeChip(newMountDraft(fx), a).draft;
    d = selectSlot(d, 2);
    d = placeChip(d, a).draft;
    expect(d.slots).toEqual([null, null, a]);
  });
});
