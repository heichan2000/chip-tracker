import { describe, expect, it } from 'vitest';
import { slotChars, slotCode, slotColumns } from './slots';

describe('chip IDs in slot cells', () => {
  it('uses 3 columns up to 6 slots and 4 above, with a character budget per column count', () => {
    expect(slotColumns(6)).toBe(3);
    expect(slotColumns(16)).toBe(4);
    expect(slotChars(3)).toBe(10);
    expect(slotChars(4)).toBe(6);
  });

  it('turns the chip type prefix into # and keeps short IDs whole', () => {
    expect(slotCode('LPDN2-0041', 10, 'LPDN2')).toBe('#0041');
    expect(slotCode('lpdn2-0041', 10, 'LPDN2')).toBe('#0041');
    expect(slotCode('ICE-23-07', 10, 'LPDN2')).toBe('ICE-23-07');
    expect(slotCode('LPDN2-', 10, 'LPDN2')).toBe('LPDN2-');
  });

  it('keeps the end of a long ID behind a leading …, never longer than the budget', () => {
    const id = 'LPDN2-W24A-118-0047-R';
    expect(slotCode(id, 10, 'LPDN2')).toBe('…18-0047-R');
    expect(slotCode(id, 6, 'LPDN2')).toBe('…047-R');
    expect(slotCode(id, 10)).toBe('…18-0047-R');
    for (const chars of [6, 10]) expect(slotCode(id, chars, 'LPDN2').length).toBeLessThanOrEqual(chars);
    expect(slotCode('AB-1234567', 10)).toBe('AB-1234567');
    expect(slotCode('AB-12345678', 10)).toBe('…-12345678');
  });
});
