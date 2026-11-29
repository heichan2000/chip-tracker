// THROWAWAY PROTOTYPE tests. The design's property test (§12): three laptops and Jin's phone run random
// commands on a pool of four chip codes. Between commands a device publishes (sometimes crashing before
// or after the rename), applies a random subset of the folder's files in random order (with repeats and
// Box conflict copies), or a laptop imports a phone export (sometimes crashing at each import step, and
// sometimes the USB drive is lost). After a final exchange every laptop has the same facts and views,
// nothing is parked, and a fresh device that replays every file in a shuffled order equals them.
import { ids } from './ids';
import { Crash, decodeFile, Device, FakeFolder } from './model';

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CODES = ['P-1', 'P-2', 'P-3', 'P-4'];
const LABELS = ['Edge chip', 'edge chip', 'Crack', 'Chip >5µm', 'Chip <5µm'];
const LISTS = [['P-1', 'P-3'], ['P-2', 'P-4', 'P-1']];
const stats = { commands: 0, refused: 0, publishCrashes: 0, importCrashes: 0, lostExports: 0, conflictCopies: 0, maxParked: 0, forks: 0 };

function runSeed(seed: number) {
  const r = rng(seed);
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)]!;
  let T = Date.parse('2026-12-01T08:00:00Z');
  const now = () => T;
  const folder = new FakeFolder();
  folder.now = now;
  const hex = (i: number) => `0000000${i}-0000-4000-8000-00000000000${i}`.slice(-36);
  const laptops = [0, 1, 2].map((i) => new Device(folder, hex(i + 1), `LAPTOP-${i + 1}`, now, [0, -7_200_000, 90_000][i]));
  const phone = new Device(null, hex(9), 'Phone', now, -4_000);
  const all = [...laptops, phone];
  const exports: Uint8Array[] = [];
  for (const d of all) d.createChipType('LPDN2'); // every device from the same template: one chip type, one v1
  const lp = ids.chipType('LPDN2');
  const list = ids.choiceList(lp, 'reject_reasons');
  for (const d of all) d.addFixture(lp, 'FX-1', 2);
  laptops[0]!.addFixture(lp, 'FX-2', 2);
  const fixtures = [ids.fixture(lp, 'FX-1'), ids.fixture(lp, 'FX-2')];

  const command = (d: Device) => {
    const code = pick(CODES);
    const chip = d.view().chips[ids.chip(code)] as { status: string; placement: { run: string | null } } | undefined;
    const items = Object.keys(d.view().items);
    switch (Math.floor(r() * 12)) {
      case 0:
      case 1:
        return d.checkIn(code, lp, r() < 0.8 ? 'accept' : 'reject', { reason: items.length ? pick(items) : undefined, values: { above_square: Math.round(r() * 100) } });
      case 2:
        return d.startRun(pick(fixtures.filter((f) => d.facts.has(f))), [code]);
      case 3:
        return d.leave(code, pick(['stand_by', 'remove_rework', 'remove_fail'] as const), pick(['edge', 'skew']));
      case 4:
        return chip?.placement.run ? d.unmount(chip.placement.run) : null;
      case 5:
        return d.final(code, pick(['final_pass', 'final_rework', 'final_fail', 'final_pass_check_out'] as const));
      case 6:
        return d.addChoiceItem(list, pick(LABELS));
      case 7: {
        const visits = [...d.facts.values()].filter((f) => f.t === 'visit');
        return visits.length ? d.correct(pick(visits).id, 'above_square', Math.round(r() * 100)) : null;
      }
      case 8:
        return r() < 0.5 ? d.deleteChip(code) : d.importList(lp, `List ${seed}`, pick(LISTS));
      case 9: {
        const forks = d.foldOf(ids.chip(code)).forks;
        return forks.length ? d.resolveFork(code, pick(pick(pick(forks).groups))) : d.saveSetup(lp, ['above_square', `f${Math.floor(r() * 3)}`]);
      }
      case 10:
        return d.setRegister('fixtures', pick(fixtures.filter((f) => d.facts.has(f))), 'slots', 1 + Math.floor(r() * 4));
      default:
        return d.setRegister('chips', ids.chip(code), 'name', pick(['a', 'b'])) ;
    }
  };

  const applySome = (d: Device) => {
    const paths = [...folder.files.keys()].filter(() => r() < 0.6).sort(() => r() - 0.5);
    for (const p of [...paths, ...paths.filter(() => r() < 0.3)]) {
      try {
        d.applyFile(decodeFile(folder.files.get(p)!.bytes), p);
      } catch {
        /* a .partial or a conflict copy: not a sync file */
      }
    }
  };

  for (let step = 0; step < 45; step++) {
    T += Math.floor(r() * 120_000);
    const d = pick(all);
    try {
      command(d);
      stats.commands++;
    } catch (e) {
      if (!(e instanceof Error) || e instanceof Crash) throw e; // a refused command: the planner said no
      stats.refused++;
    }
    const action = r();
    if (action < 0.3) {
      const l = pick(laptops);
      try {
        l.publish(r() < 0.15 ? { crash: pick(['beforeRename', 'afterRename'] as const) } : {});
      } catch (e) {
        if (!(e instanceof Crash)) throw e;
        stats.publishCrashes++;
        if (l.adoptOrClone() === 'clone') throw new Error('a crash was taken for a clone');
      }
    } else if (action < 0.6) {
      const l = pick(laptops);
      applySome(l);
      stats.maxParked = Math.max(stats.maxParked, l.parked.size);
    }
    else if (action < 0.7) {
      const p = [...folder.files.keys()].find((x) => x.endsWith('.ctsync'));
      if (p) folder.files.set(p.replace('.ctsync', ' (1).ctsync'), folder.files.get(p)!); // a Box conflict copy
      stats.conflictCopies++;
    } else if (action < 0.85) {
      const file = phone.exportChanges();
      if (r() < 0.15) {
        stats.lostExports++; // the USB drive is lost
        continue;
      }
      exports.push(file);
      const l = pick(laptops);
      try {
        l.importFile(file, r() < 0.3 ? { crash: pick(['beforeRelay', 'afterRelay', 'afterCommit'] as const) } : {});
      } catch (e) {
        if (!(e instanceof Crash)) throw e;
        stats.importCrashes++;
        l.read(); // the next poll picks up a relay copy written before the crash
      }
    } else pick(laptops).read();
  }

  // Final exchange: Jin exports everything once; every laptop starts, checks itself, publishes and reads.
  const everything = phone.exportEverything();
  exports.push(everything);
  laptops[0]!.importFile(everything);
  for (let i = 0; i < 3; i++) for (const l of laptops) {
    l.adoptOrClone();
    l.selfCheck();
    l.publish();
    l.read();
  }
  const replay = new Device(null, hex(7), 'REPLAY', now);
  const files = [...[...folder.files.values()].map((f) => f.bytes), ...exports].flatMap((b) => {
    try {
      return [decodeFile(b)];
    } catch {
      return [];
    }
  });
  for (const f of files.sort(() => r() - 0.5)) replay.applyFile(f);
  return { laptops, replay, phone };
}

it('200 seeds: every laptop converges, nothing parked, and a replay of the files equals them', () => {
  let facts = 0;
  let cards = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const { laptops, replay, phone } = runSeed(seed);
    const v0 = laptops[0]!.view();
    for (const l of [...laptops.slice(1), replay]) {
      expect(l.view(), `seed ${seed} ${l.label}`).toEqual(v0);
      expect(l.factsDump(), `seed ${seed} ${l.label}`).toEqual(laptops[0]!.factsDump());
    }
    expect(v0.parked, `seed ${seed}`).toBe(0);
    for (const id of phone.facts.keys()) expect(laptops[0]!.facts.has(id), `seed ${seed}: a phone fact is missing`).toBe(true);
    facts += laptops[0]!.facts.size;
    cards += v0.cards.length;
    stats.forks += v0.cards.filter((c) => c.startsWith('fork')).length;
  }
  console.log(`converged on 200 seeds: ${facts} facts, ${cards} cards in total`, JSON.stringify(stats));
}, 120_000);
