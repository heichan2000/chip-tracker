import { describe, expect, it } from 'vitest';
import { freshAdapter } from '../data/test-helpers';
import { needsConfirm } from './operatorDay';
import { gateWrites } from './writes';

// Local wall times, so the tests hold in any time zone.
const local = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m);
const mina = { id: 'm', name: 'Mina', hidden: false, lastAt: null } as never;

describe('needsConfirm: the first write of each local day asks "Still <name>?"', () => {
  const at = (d: Date) => ({ current: mina, confirmedAt: d.toISOString() });

  it('does not ask again the same day', () => {
    expect(needsConfirm(at(local(27, 7)), local(27, 16, 30))).toBe(false);
  });
  it('asks on the next day', () => {
    expect(needsConfirm(at(local(27, 7)), local(28, 7))).toBe(true);
  });
  it('asks once the clock crosses midnight, not a minute before', () => {
    const view = at(local(27, 22));
    expect(needsConfirm(view, local(27, 23, 59))).toBe(false);
    expect(needsConfirm(view, local(28, 0, 0))).toBe(true);
  });
  it('asks for a pick never confirmed (picked before this check existed)', () => {
    expect(needsConfirm({ current: mina, confirmedAt: null }, local(27, 7))).toBe(true);
  });
  it('never asks with no pick: the picker is already on show', () => {
    expect(needsConfirm({ current: null, confirmedAt: null }, local(27, 7))).toBe(false);
  });
});

describe('the device records when its pick was confirmed', () => {
  it('a pick, a switch or a re-pick of the same name stamps the adapter clock; nothing else does', async () => {
    const { adapter, setNow } = await freshAdapter(local(27, 7).toISOString());
    expect((await adapter.operators()).confirmedAt).toBe(local(27, 7).toISOString());

    setNow(local(28, 8).toISOString());
    expect(needsConfirm(await adapter.operators(), local(28, 8))).toBe(true);
    await adapter.createChipTypeFromTemplate('lpdn2');
    expect(needsConfirm(await adapter.operators(), local(28, 8))).toBe(true);

    // "Yes, it's me" picks the same name again.
    const me = (await adapter.operators()).current!;
    await adapter.setOperator(me.id);
    expect(needsConfirm(await adapter.operators(), local(28, 8))).toBe(false);

    // Switch: the new name counts as confirmed today.
    setNow(local(29, 8).toISOString());
    const arjun = await adapter.addOperator('Arjun');
    await adapter.setOperator(arjun);
    const v = await adapter.operators();
    expect(v.current?.name).toBe('Arjun');
    expect(needsConfirm(v, local(29, 9))).toBe(false);
  });
});

describe('gateWrites', () => {
  it('holds every stamped write until the check passes; reads and the pick itself go straight through', async () => {
    const { adapter: raw } = await freshAdapter();
    let open: (() => void) | null = null;
    let asked = 0;
    const a = gateWrites(raw, () => {
      asked++;
      return new Promise<void>((r) => (open = r));
    });

    await a.home();
    await a.setOperator((await a.operators()).current!.id);
    expect(asked).toBe(0);

    let done = false;
    const write = a.createChipTypeFromTemplate('lpdn2').then(() => (done = true));
    await Promise.resolve();
    expect(asked).toBe(1);
    expect(done).toBe(false);
    expect((await raw.listChipTypes()).length).toBe(0);

    open!();
    await write;
    expect((await raw.listChipTypes()).length).toBe(1);
  });
});
