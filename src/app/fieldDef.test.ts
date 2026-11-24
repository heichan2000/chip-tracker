import { describe, expect, it } from 'vitest';
import type { FieldDef } from '../data';
import { toDataValue, toFieldDefLike, toUiValue } from './fieldDef';

const def = (patch: Partial<FieldDef>): FieldDef =>
  ({ id: 'f1', label: 'Cracks', type: 'passfail', unit: null, min: null, max: null, options: [], ...patch }) as FieldDef;

describe('field definition bridge', () => {
  it('shows stored pass/fail as OK/NG and stores OK/NG back as pass/fail', () => {
    const pf = def({});
    expect(['pass', 'fail', null].map((v) => toUiValue(pf, v))).toEqual(['ok', 'ng', null]);
    expect(['ok', 'ng', null].map((v) => toDataValue(pf, v))).toEqual(['pass', 'fail', null]);
  });

  it('passes other values through untouched', () => {
    const n = def({ type: 'number', unit: 'µm' });
    expect(toUiValue(n, 12.5)).toBe(12.5);
    expect(toDataValue(n, null)).toBeNull();
  });

  it('offers only visible choice options, keyed by option key', () => {
    const c = def({ type: 'choice', options: [{ key: 'a', label: 'Setting A', hidden: false }, { key: 'b', label: 'Setting B', hidden: true }] });
    expect(toFieldDefLike(c)).toMatchObject({ type: 'choice', choices: [{ value: 'a', label: 'Setting A' }] });
  });
});
