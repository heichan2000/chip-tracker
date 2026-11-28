import { describe, expect, it } from 'vitest';
import { localDay } from './lookupParts';

describe('export file date', () => {
  it('uses the local calendar day, also just after local midnight', () => {
    expect(localDay(new Date(2026, 10, 25, 0, 30))).toBe('2026-11-25');
    expect(localDay(new Date(2026, 10, 24, 23, 59))).toBe('2026-11-24');
    expect(localDay(new Date(2027, 0, 5, 7, 0))).toBe('2027-01-05');
  });
});
