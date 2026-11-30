import { describe, expect, it } from 'vitest';
import type { PhaseKey, PhaseView, RecipeRef, RecipeId } from '../data';
import { parseDuration, switchHint } from './runText';

const phase = (p: Partial<PhaseView>): PhaseView => ({ key: 'p9' as PhaseKey, label: '9 µm', position: 1, oneAtATime: false, used: true, switchAt: 40, switchNote: '30 ± 10 µm', isPolish: false, ...p });
const recipe: RecipeRef = { id: 'r' as RecipeId, version: 3, label: 'v3' };

describe('parseDuration', () => {
  it('reads m:ss and number-pad digits as minutes and seconds', () => {
    expect(parseDuration('3:00')).toBe(180);
    expect(parseDuration('300')).toBe(180);
    expect(parseDuration('1230')).toBe(750);
    expect(parseDuration('45')).toBe(45);
  });
  it('keeps blanks blank and refuses impossible seconds', () => {
    expect(parseDuration('')).toBeNull();
    expect(parseDuration('3:75')).toBeNull();
    expect(parseDuration('375')).toBeNull();
    expect(parseDuration('abc')).toBeNull();
  });
});

describe('switchHint', () => {
  const p3 = phase({ key: 'p3' as PhaseKey, label: '3 µm', switchAt: 10, switchNote: '~10 µm', position: 3 });
  it('names the near slots, the band and the next film from the recipe', () => {
    expect(switchHint(phase({}), [3, 6], p3, recipe)).toBe('Slot 3, 6 within 30 ± 10 µm of the square. Recipe v3: switch to 3 µm.');
  });
  it('says to stay when nothing is near', () => {
    expect(switchHint(p3, [], null, recipe)).toBe('No slot near the switch point yet. Stay on 3 µm.');
  });
  it('follows the setup for polish: one at a time or batch', () => {
    expect(switchHint(phase({ isPolish: true, oneAtATime: true, switchAt: null }), [], null, recipe)).toMatch(/one chip at a time/);
    expect(switchHint(phase({ isPolish: true, switchAt: null }), [], null, recipe)).toMatch(/Batch polish/);
  });
});
