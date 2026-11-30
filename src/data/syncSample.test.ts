import { describe, expect, it } from 'vitest';
import { createDataAdapter } from './adapter';
import { createSqlJsTransport } from './sqljs-transport';
import { FakeFolder } from './sync/folder';
import { seedSyncSample } from './syncSample';
import { testNative } from './test-helpers';

describe('?demo=sync', () => {
  it('a team that disagrees in every way a card shows, a phone file with a gap, a held file and a conflict copy', async () => {
    const folder = new FakeFolder();
    const device = async () => createDataAdapter({ transport: await createSqlJsTransport(), native: testNative(), openSyncFolder: () => folder });
    const main = await device();
    await seedSyncSample(main, device, folder);
    const cards = await main.syncCardsView();
    expect(cards.map((c) => (c.kind === 'fork' ? `fork: ${c.how}` : c.kind)).sort()).toEqual(['deleted', 'fork: picks disagree', 'fork: provisional', 'register', 'register', 'register', 'value']);
    const s = await main.syncStatus();
    expect(s.devices.map((d) => [d.label, d.via])).toEqual([
      ['DESK-1', 'folder'],
      ['DESK-2', 'self'],
      ['DESK-3', 'folder'],
      ["Jin's phone", 'file'],
    ]);
    expect(s.held.map((f) => [f.device, f.from, f.to])).toEqual([['DESK-3', 641, 702]]);
    expect(s.ignored).toBe(1);
    expect(s.gaps.map((g) => g.label)).toEqual(["Jin's phone"]);
    expect(s.cards).toBe(7);
    // The phone's LPDN2 meets the laptops' template one once (Jin's answer 2): its v3 against the template v1.
    const setup = cards.find((c) => c.kind === 'register' && c.field === 'current setup version');
    expect(setup?.kind === 'register' && setup.sides.map((x) => [x.value, x.origin]).sort()).toEqual([
      ['v1', 'From the LPDN2 template'],
      ['v3', "Made on Jin's phone"],
    ]);
  }, 120_000);
});
