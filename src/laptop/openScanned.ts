import type { Nav } from '../app/nav';
import type { EntryInit } from '../app/navState';
import type { ScanResult } from '../data';

/** Opens a looked-up chip where it waits; the laptop rail makes every step one stack deep under Home. */
export function openScanned(nav: Nav, r: ScanResult): void {
  if (!r.found) return nav.goto('home', [{ screen: 'Home' }, { screen: 'CheckIn', params: { code: r.code } }]);
  const a = r.nextAction;
  const home = (e: EntryInit[]) => nav.goto('home', [{ screen: 'Home' }, ...e]);
  switch (a?.kind) {
    case 'check_in':
      return home([{ screen: 'CheckIn', params: { code: r.chipCode } }]);
    case 'mount':
      return home([{ screen: 'Mount', params: { chipId: r.chipId } }]);
    case 'open_run':
      return home([{ screen: 'GrindPolish' }, { screen: 'FixtureRun', params: { runId: a.runId, slot: a.slot } }]);
    case 'final':
    case 'check_out':
      return home([{ screen: 'FinalInspection', params: { chipId: r.chipId } }]);
    default:
      return nav.goto('chips', [{ screen: 'Chips' }, { screen: 'ChipDetail', params: { chipId: r.chipId } }]);
  }
}
