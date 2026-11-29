// Ported from docs/sync-proto/devices.test.ts and identity.test.ts: adversary A's A1-A3 (worktree
// agent-a08f35d2fa90ee0b0) and adversary B's F1, F2, F3a, F5 (agent-a3fca6a10aaee8907) through the real
// adapter's commands, so every base link comes from what each device had merged. Plus the rows of the
// design's conflict table that the findings touch. Every scenario ends with the devices converged.
import { describe, expect, it } from 'vitest';
import { createDataAdapter } from '../adapter';
import { ids } from '../identity';
import { migrate } from '../migrations';
import { slugKey } from '../setup';
import { testNative } from '../test-helpers';
import type { ChipId } from '../types';
import { loadFixture } from './fixtures/load';
import { chip, checkIn, dump, exchange, failReason, firstDiff, fixture, lastEvent, leave, linesOf, lp, mount, placement, rework, verdict, views, world, type Dev } from './world';

async function team(n = 2, offsets: number[] = []) {
  const w = world();
  const ds: Dev[] = [];
  for (let i = 0; i < n; i++) ds.push(await w.device(`LAPTOP-${i + 1}`, { offsetMin: offsets[i] ?? 0 }));
  await ds[0]!.a.createChipTypeFromTemplate('lpdn2');
  await ds[0]!.a.addFixture(lp, 'FX-1', 1);
  await ds[0]!.a.addFixture(lp, 'FX-2', 3);
  await exchange(ds);
  return { ...w, ds };
}

async function converged(ds: Dev[]) {
  const d0 = await dump(ds[0]!);
  const v0 = await views(ds[0]!);
  for (const d of ds.slice(1)) {
    expect(firstDiff(await dump(d), d0), `${d.name} facts and caches`).toBe(null);
    expect(firstDiff(await views(d), v0), `${d.name} views`).toBe(null);
  }
  expect(d0['sync_parked']).toEqual([]);
}

const cards = async (d: Dev, kind?: string) => (await d.a.syncCards()).filter((c) => !kind || c.kind === kind);
const conflicts = async (d: Dev, code: string) => Number((await d.t.query("SELECT COUNT(*) AS n FROM chip_events WHERE chip_id = ? AND merge_state = 'conflict'", [chip(code)]))[0]!['n']);

describe('A1-A3 through devices', () => {
  it('A1 one rework logged on A and late on B is a duplicate; the chip stays on its new fixture', async () => {
    const { ds: [A, B], clock } = await team();
    await checkIn(A!, 'C-1');
    const r1 = await mount(A!, 'FX-1', ['C-1']);
    await exchange([A!, B!]); // B sees the chip on R1 slot 1
    clock.tick();
    await leave(A!, 'C-1', 'rework');
    const r2 = await mount(A!, 'FX-2', [null, null, 'C-1']);
    clock.tick();
    await leave(B!, 'C-1', 'rework'); // B has not merged A's rework
    const bRework = await lastEvent(B!, 'C-1');
    await exchange([A!, B!]);
    expect({ state: (await placement(A!, 'C-1')).status, rework: await rework(A!, 'C-1'), bVerdict: await verdict(A!, bRework) }).toEqual({ state: 'on_fixture', rework: 1, bVerdict: 'duplicate' });
    expect(await placement(A!, 'C-1')).toMatchObject({ run: r2, slot: 3 });
    expect(r1).not.toBe(r2);
    await converged([A!, B!]);
  });

  it('A2 a cycle-1 Pass on B forks with the cycle-1 Rework on A; cycle 2 stays at Final', async () => {
    const { ds: [A, B], clock } = await team();
    await checkIn(A!, 'C-2');
    await A!.a.unmountRun(await mount(A!, 'FX-1', ['C-2']));
    await exchange([A!, B!]); // both see the chip at Final
    clock.tick();
    await A!.a.finalInspection({ chipId: chip('C-2'), result: 'rework', reasonKey: await failReason(A!), values: [] });
    await A!.a.unmountRun(await mount(A!, 'FX-2', ['C-2']));
    clock.tick();
    await B!.a.finalInspection({ chipId: chip('C-2'), result: 'pass', values: [] });
    const bPass = await lastEvent(B!, 'C-2');
    await exchange([A!, B!]);
    expect({ state: (await placement(A!, 'C-2')).status, conflicts: await conflicts(A!, 'C-2'), bVerdict: await verdict(A!, bPass) }).toEqual({ state: 'final', conflicts: 1, bVerdict: 'conflict' });
    await converged([A!, B!]);
  });

  it('A3 two opposite resolutions: the card stays on every device; a pick that saw both closes it', async () => {
    const { ds, clock } = await team(4);
    const [A, B, C, D] = ds as [Dev, Dev, Dev, Dev];
    await checkIn(A, 'C-3');
    const r1 = await mount(A, 'FX-1', ['C-3']);
    await exchange(ds);
    clock.tick();
    await leave(A, 'C-3', 'rework');
    const reworkEv = await lastEvent(A, 'C-3');
    await B.a.unmountRun(r1);
    const unmountEv = await lastEvent(B, 'C-3');
    await B.a.finalInspection({ chipId: chip('C-3'), result: 'pass', values: [] });
    await exchange(ds);
    const fork = (await cards(C, 'fork'))[0]!;
    await C.a.resolveCard(fork.key, unmountEv); // Jin keeps B's side on C
    await D.a.resolveCard(fork.key, reworkEv); // Mei keeps A's side on D, before C's pick arrives
    await exchange(ds);
    const forks = await cards(A, 'fork');
    expect(forks).toHaveLength(1);
    expect(forks[0]!.detail['how']).toBe('picks disagree');
    expect(['waiting_mount', 'check_out']).toContain((await placement(A, 'C-3')).status);
    await converged(ds);
    await A.a.resolveCard(forks[0]!.key, unmountEv);
    await exchange(ds);
    expect((await cards(A, 'fork'))[0]!.detail['how']).toBe('picked');
    expect((await placement(D, 'C-3')).status).toBe('check_out');
    expect(await rework(D, 'C-3')).toBe(0);
    await converged(ds);
  });
});

describe('conflict table rows', () => {
  it('accepted on A, rejected on B: one card, earliest stands', async () => {
    const { ds: [A, B], clock } = await team();
    await checkIn(A!, 'K-1');
    clock.tick();
    const list = (await B!.a.getSetup(lp)).choiceLists.find((l) => l.purpose === 'reject_reason')!;
    await checkIn(B!, 'K-1', 'reject', await B!.a.addChoiceItem(list.id, 'Crack'));
    await exchange([A!, B!]);
    expect((await placement(A!, 'K-1')).status).toBe('waiting_mount');
    expect(await cards(A!, 'fork')).toHaveLength(1);
    await converged([A!, B!]);
  });

  it('the same chip checked in on two laptops with one result: one chip, two visits, no card', async () => {
    const { ds: [A, B], clock } = await team();
    await checkIn(A!, 'K-9');
    clock.tick();
    await checkIn(B!, 'k-9');
    await exchange([A!, B!]);
    expect(await cards(A!)).toEqual([]);
    expect((await A!.a.chips()).rows.filter((r) => r.chipId === chip('K-9'))).toHaveLength(1);
    expect(Number((await A!.t.query("SELECT COUNT(*) AS n FROM records WHERE chip_id = ? AND kind = 'step'", [chip('K-9')]))[0]!['n'])).toBe(2);
    await converged([A!, B!]);
  });

  it('a reading corrected on two laptops from the same base is a card; one on top closes it; a later one is not', async () => {
    const { ds: [A, B] } = await team();
    const setup = await A!.a.getSetup(lp);
    const above = setup.fields.find((f) => f.stableKey === 'above_square')!;
    const { stepRecordId: visit } = await A!.a.checkIn({ chipTypeId: lp, chipCode: 'K-2', result: 'accept', values: [{ fieldDefId: above.id, value: 41 }] });
    await exchange([A!, B!]);
    const fix = (d: Dev, v: number) => d.a.correctValues([{ recordId: visit, fieldDefId: above.id, value: v }]);
    await fix(A!, 41.2);
    await fix(B!, 41.5);
    await exchange([A!, B!]);
    expect((await cards(A!)).map((c) => [c.kind, c.rowId, c.col])).toEqual([['value', visit, above.id]]);
    await fix(A!, 41.3);
    await exchange([A!, B!]);
    expect(await cards(A!)).toEqual([]);
    await fix(B!, 41.4); // B corrects after reading A's: no card
    await exchange([A!, B!]);
    expect(await cards(A!)).toEqual([]);
    expect((await A!.t.query('SELECT value_num FROM field_values WHERE record_id = ? AND field_def_id = ?', [visit, above.id]))[0]!['value_num']).toBe(41.4);
    await converged([A!, B!]);
  });

  it('chip deleted on A while B logs on it: deleted stands, every fact kept, a card', async () => {
    const { ds: [A, B] } = await team();
    await checkIn(A!, 'K-3');
    await exchange([A!, B!]);
    await A!.a.deleteChip(chip('K-3'));
    await mount(B!, 'FX-1', ['K-3']);
    await exchange([A!, B!]);
    expect((await A!.t.query('SELECT deleted FROM records WHERE id = ?', [chip('K-3')]))[0]!['deleted']).toBe(1);
    expect(await cards(A!, 'deleted')).toHaveLength(1);
    await converged([A!, B!]);
    await A!.a.resolveCard((await cards(A!, 'deleted'))[0]!.key, 'restore');
    await exchange([A!, B!]);
    expect(await cards(B!)).toEqual([]);
    expect((await B!.a.chips()).rows.map((r) => r.chipCode)).toContain('K-3');
    await converged([A!, B!]);
  });

  it('B runs 2 h slow: it mounts the chip it read from A, and nothing conflicts', async () => {
    const { ds: [A, B] } = await team(2, [0, -120]);
    await checkIn(A!, 'K-4');
    await exchange([A!, B!]);
    await mount(B!, 'FX-1', ['K-4']);
    await exchange([A!, B!]);
    expect((await placement(A!, 'K-4')).status).toBe('on_fixture');
    expect(await cards(A!)).toEqual([]);
    await converged([A!, B!]);
  });

  it('setup saved on two laptops from the same version: both kept with their numbers, a card, chips keep theirs', async () => {
    const { ds: [A, B] } = await team();
    await A!.a.saveSetup(lp, [{ kind: 'add_field', field: { label: 'Bow', type: 'number', scope: 'chip' } }]);
    await B!.a.saveSetup(lp, [{ kind: 'add_field', field: { label: 'Warp', type: 'number', scope: 'chip' } }]);
    await checkIn(A!, 'K-5');
    await checkIn(B!, 'K-6');
    await exchange([A!, B!]);
    expect((await cards(A!, 'register')).map((c) => c.col)).toEqual(['chip_types.current_setup_version_id']);
    const version = async (d: Dev, code: string) => (await d.a.chipDetail(chip(code))).setupVersion;
    expect([await version(A!, 'K-5'), await version(A!, 'K-6')]).toEqual([2, 2]);
    expect(await A!.t.query('SELECT version FROM setup_versions WHERE chip_type_id = ? ORDER BY version', [lp])).toEqual([{ version: 1 }, { version: 2 }, { version: 2 }]);
    await A!.a.saveSetup(lp, [{ kind: 'add_field', field: { label: 'Warp', type: 'number', scope: 'chip' } }]); // Make v3 with both
    await exchange([A!, B!]);
    expect(await cards(A!)).toEqual([]);
    expect((await B!.a.getSetup(lp)).version).toBe(3);
    expect(await version(B!, 'K-6')).toBe(2);
    await converged([A!, B!]);
  });
});

describe('adversary B F1: identity rows converge', () => {
  it('fixture slots, chip-code case, chip setup version and deleted flag end up equal on A and B', async () => {
    const w = world();
    const A = await w.device('LAPTOP-1');
    const B = await w.device('LAPTOP-2');
    expect(await B.a.createChipTypeFromTemplate('lpdn2')).toBe(await A.a.createChipTypeFromTemplate('lpdn2')); // one chip type and v1
    await A.a.addFixture(lp, 'FX-9', 4);
    w.clock.tick(5);
    await B.a.addFixture(lp, 'fx-9', 6);
    await B.a.saveSetup(lp, [{ kind: 'add_field', field: { label: 'Bow', type: 'number', scope: 'chip' } }]); // B is on v2 when it checks the chip in
    await checkIn(A, 'A123-07');
    w.clock.tick();
    await checkIn(B, 'a123-07');
    await checkIn(A, 'Z-1');
    await A.a.deleteChip(chip('Z-1'));
    w.clock.tick();
    await checkIn(B, 'Z-1');
    await exchange([A, B]);
    const view = async (d: Dev) => ({
      fixture: (await d.t.query('SELECT label, slots, deleted FROM fixtures WHERE id = ?', [fixture('FX-9')]))[0],
      chipCode: (await d.a.chipDetail(chip('A123-07'))).chipCode,
      chipSetupVersion: (await d.a.chipDetail(chip('A123-07'))).setupVersion,
      z1Deleted: (await d.t.query('SELECT deleted FROM records WHERE id = ?', [chip('Z-1')]))[0]!['deleted'],
      z1InChipsList: (await d.a.chips()).rows.some((r) => r.chipCode === 'Z-1'),
    });
    console.log('F1 after exchange A', JSON.stringify(await view(A)));
    expect(await view(B)).toEqual(await view(A));
    // A same-result double check-in is no card; the slot count is one (the only real disagreement).
    const all = await cards(A);
    expect(all.filter((c) => c.rowId === chip('A123-07'))).toEqual([]);
    expect(all.filter((c) => c.col === 'fixtures.slots')).toHaveLength(1);
    await converged([A, B]);
  });
});

describe('adversary B F2: choice item identity never merges different labels', () => {
  it('"Chip >5µm" and "Chip <5µm" (and two Korean labels) are two items; B\'s reason keeps B\'s label', async () => {
    const w = world();
    const A = await w.device('LAPTOP-1');
    const B = await w.device('LAPTOP-2');
    await A.a.createChipTypeFromTemplate('lpdn2');
    await B.a.createChipTypeFromTemplate('lpdn2');
    const list = (await A.a.getSetup(lp)).choiceLists.find((l) => l.purpose === 'reject_reason')!.id;
    const kA = await A.a.addChoiceItem(list, 'Chip >5µm');
    const kB = await B.a.addChoiceItem(list, 'Chip <5µm');
    const kA2 = await A.a.addChoiceItem(list, '스크래치');
    const kB2 = await B.a.addChoiceItem(list, '크랙');
    await checkIn(B, 'R-1', 'reject', kB);
    await exchange([A, B]);
    expect(kA).not.toBe(kB);
    expect(kA2).not.toBe(kB2);
    for (const d of [A, B]) expect(JSON.stringify(await d.a.chipDetail(chip('R-1')))).toContain('Chip <5µm');
    expect((await A.a.getSetup(lp)).choiceLists.find((l) => l.id === list)!.items).toHaveLength(4);
    await converged([A, B]);
  });

  it('the same words typed on two laptops are one item and no card', async () => {
    const w = world();
    const A = await w.device('LAPTOP-1');
    const B = await w.device('LAPTOP-2');
    await A.a.createChipTypeFromTemplate('lpdn2');
    await B.a.createChipTypeFromTemplate('lpdn2');
    const list = (await A.a.getSetup(lp)).choiceLists.find((l) => l.purpose === 'reject_reason')!.id;
    expect(await A.a.addChoiceItem(list, '  Edge chip near pad ')).toBe(await B.a.addChoiceItem(list, 'edge chip  near pad'));
    await exchange([A, B]);
    expect((await A.a.getSetup(lp)).choiceLists.find((l) => l.id === list)!.items).toHaveLength(1);
    expect(await cards(A)).toEqual([]);
    await converged([A, B]);
  });

  it("a phone item's old slug key still resolves on a laptop through its alias", async () => {
    const phoneDb = await loadFixture('v2-typed-reasons');
    await migrate(phoneDb, testNative());
    const phone = await createDataAdapter({ transport: phoneDb, native: testNative(), deviceId: 'phone-1' });
    void phone;
    const w = world();
    const L = await w.device('LAPTOP-1');
    await L.i.merge((await phoneDb.query('SELECT line FROM sync_outbox ORDER BY seq')).map((r) => JSON.parse(String(r['line']))), 'phone-1');
    expect(await L.t.query('SELECT COUNT(*) AS n FROM sync_parked')).toEqual([{ n: 0 }]);
    const detail = JSON.stringify(await L.a.chipDetail(chip('R-1')));
    expect(detail).toContain('Chip <5µm');
    expect(detail).not.toContain('Chip >5µm');
  });

  it('slugKey keeps µ apart from other letters (field stable keys only)', () => {
    expect(slugKey('Chip >5µm', new Set())).toBe('chip_5um');
    expect(slugKey('Chip >5μm', new Set())).toBe('chip_5um');
  });
});

describe('adversary B F3a and A E1: expected list identity is the file, not the device state', () => {
  const cells = (codes: string[]) => [['Chip ID'], ...codes.map((c) => [c])];
  it('the same file imported on A and on B (which already had L-1, L-2): one list, no doubled expected chips', async () => {
    const { ds: [A, B] } = await team();
    const file = ['L-1', 'L-2', 'L-3', 'L-4'];
    await A!.a.importExpectedList(lp, cells(file), 'Lot 12');
    for (const c of ['L-1', 'L-2']) await checkIn(B!, c);
    await B!.a.importExpectedList(lp, cells(file), 'Lot 12');
    const list = ids.expectedList(lp, file);
    const rows = async (d: Dev) => (await d.t.query('SELECT e.position, c.chip_code FROM expected_chips e JOIN chips c ON c.record_id = e.chip_id WHERE e.list_id = ? ORDER BY e.position', [list])).map((r) => [r['position'], r['chip_code']]);
    expect(await rows(B!)).toEqual(await rows(A!));
    await exchange([A!, B!]);
    expect(await A!.t.query('SELECT id FROM expected_lists')).toEqual([{ id: list }]);
    expect(await rows(A!)).toHaveLength(4);
    await converged([A!, B!]);
  });

  it('E1 a chip scanned before the list arrived: same codes and positions on both devices', async () => {
    const { ds: [A, B] } = await team();
    const file = ['LPDN2-9001', 'LPDN2-9002', 'LPDN2-9003'];
    await A!.a.importExpectedList(lp, cells(file), 'Nov 25 list');
    await checkIn(B!, 'LPDN2-9001');
    await B!.a.importExpectedList(lp, cells(file), 'Nov 25 list');
    const pos = async (d: Dev) => Object.fromEntries((await d.t.query('SELECT e.position, c.chip_code FROM expected_chips e JOIN chips c ON c.record_id = e.chip_id ORDER BY e.position')).map((r) => [r['chip_code'], r['position']]));
    console.log('E1 A', JSON.stringify(await pos(A!)), 'B', JSON.stringify(await pos(B!)));
    expect(await pos(B!)).toEqual(await pos(A!));
    await exchange([A!, B!]);
    await converged([A!, B!]);
  });
});

describe('adversary B F5 and question 2: version labels never change once shown or exported', () => {
  it("a laptop chip logged on v1 stays v1 when the phone's v2 arrives; two current versions are one card; a save on top closes it", async () => {
    const w = world('2026-11-20T08:00:00Z');
    const P = await w.device('Phone');
    await P.a.createChipTypeFromTemplate('lpdn2');
    await P.a.saveSetup(lp, [{ kind: 'add_field', field: { label: 'Thickness', type: 'number', scope: 'chip' } }]); // the phone's v2
    w.clock.tick(60 * 24 * 11);
    const L = await w.device('LAPTOP-1');
    await L.a.createChipTypeFromTemplate('lpdn2'); // the laptops' template v1: the same v1 as the phone's
    await checkIn(L, 'Q-1');
    const label = async () => (await L.a.chipDetail(chip('Q-1'))).setupVersion;
    const before = await label();
    await L.i.merge(await linesOf(P), P.id);
    console.log('F5', JSON.stringify({ before, after: await label(), versions: await L.t.query('SELECT version FROM setup_versions ORDER BY version') }));
    expect(await label()).toBe(before);
    expect((await cards(L, 'register')).map((c) => c.col)).toEqual(['chip_types.current_setup_version_id']);
    await L.a.saveSetup(lp, [{ kind: 'add_field', field: { label: 'Bow', type: 'number', scope: 'chip' } }]);
    expect(await cards(L)).toEqual([]);
    expect((await L.a.getSetup(lp)).version).toBe(3);
    expect(await label()).toBe(before);
    void (null as unknown as ChipId);
  });
});
