import { describe, expect, it } from 'vitest';
import { freshAdapter } from '../data/test-helpers';
import { watchWrites } from './writes';

describe('watchWrites', () => {
  it('signals after each command that wrote, never after a read or a refused command', async () => {
    const { adapter: raw } = await freshAdapter();
    let writes = 0;
    const a = watchWrites(raw, () => writes++);
    await a.home();
    await a.listChipTypes();
    expect(writes).toBe(0);
    const lp = await a.createChipTypeFromTemplate('lpdn2');
    expect(writes).toBe(1);
    await expect(a.createChipTypeFromTemplate('lpdn2')).rejects.toMatchObject({ code: 'duplicate' });
    expect(writes).toBe(1);
    await a.checkIn({ chipTypeId: lp, chipCode: 'W-1', result: 'accept', values: [] });
    expect(writes).toBe(2);
  });
});
