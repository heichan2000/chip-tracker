import { describe, expect, it } from 'vitest';
import type { FieldDef } from '../data';
import { freshAdapter } from '../data/test-helpers';
import { fromUiValue, toFieldDefLike, toInputs, toUiValue } from './fieldDef';
import { fitWithin } from './photo';

async function lpdn2Fields(): Promise<FieldDef[]> {
  const { adapter } = await freshAdapter();
  return (await adapter.getSetup(await adapter.createChipTypeFromTemplate('lpdn2'))).fields;
}
const by = (fields: FieldDef[], key: string) => fields.find((f) => f.stableKey === key)!;

describe('setup fields → UI field registry', () => {
  it('shows stored pass/fail as OK / NG and stores the UI choice back', async () => {
    const f = by(await lpdn2Fields(), 'fi_surface');
    expect(toFieldDefLike(f)).toMatchObject({ type: 'passfail', label: 'Surface finish' });
    expect([toUiValue(f, 'pass'), toUiValue(f, 'fail'), toUiValue(f, null)]).toEqual(['ok', 'ng', null]);
    expect([fromUiValue(f, 'ok'), fromUiValue(f, 'ng'), fromUiValue(f, null)]).toEqual(['pass', 'fail', null]);
  });

  it('keeps units and choice lists from the setup', async () => {
    const fields = await lpdn2Fields();
    expect(toFieldDefLike(by(fields, 'final_thickness'))).toMatchObject({ type: 'number', unit: 'µm' });
    expect(toFieldDefLike(by(fields, 'machine_setting'))).toMatchObject({ type: 'choice', choices: [{ label: 'Setting A' }, { label: 'Setting B' }, { label: 'Setting C' }] });
  });

  it('leaves blanks out of the inputs: not entered is not a value', async () => {
    const fields = await lpdn2Fields();
    const a = by(fields, 'fi_surface');
    const b = by(fields, 'final_thickness');
    expect(toInputs([a, b], { [a.id]: 'pass', [b.id]: null })).toEqual([{ fieldDefId: a.id, value: 'pass' }]);
  });
});

describe('photo downscale', () => {
  it('fits the longest edge and never scales up', () => {
    expect(fitWithin(4000, 3000, 2000)).toEqual({ width: 2000, height: 1500 });
    expect(fitWithin(3000, 4000, 2000)).toEqual({ width: 1500, height: 2000 });
    expect(fitWithin(1200, 900, 2000)).toEqual({ width: 1200, height: 900 });
  });
});
