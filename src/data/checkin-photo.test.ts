import { describe, expect, it } from 'vitest';
import { field, freshAdapter, values } from './test-helpers';

describe('Check-In photo', () => {
  it('a photo taken during Check-In fills the Check-In photo field of that visit', async () => {
    const { adapter } = await freshAdapter();
    const lp = await adapter.createChipTypeFromTemplate('lpdn2');
    const setup = await adapter.getSetup(lp);
    const r = await adapter.checkIn({ chipTypeId: lp, chipCode: 'P-1', result: 'accept', values: values(setup, { above_square: 150 }) });

    await adapter.addPhoto({ chipId: r.chipId, jpeg: new Uint8Array([0xff, 0xd8, 0xff]), recordId: r.stepRecordId, fieldDefId: field(setup, 'ci_photo').id });

    const detail = await adapter.chipDetail(r.chipId);
    expect(detail.photos).toHaveLength(1);
    const checkIn = detail.steps.find((s) => s.role === 'check_in');
    const photo = checkIn?.values.find((v) => v.field.stableKey === 'ci_photo');
    expect(photo?.value).toBe(detail.photos[0]!.photoId);
    expect(checkIn?.values.find((v) => v.field.stableKey === 'above_square')?.value).toBe(150);
  });
});
