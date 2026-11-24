import type { ScreenId, ScreenParams, SheetId, SheetParams, TabId } from './screens';

/**
 * Navigation model: one stack of screens per tab, plus at most one sheet over the top.
 * Pure reducer so it is testable and the shell only renders what it says.
 */
export type Entry = { [S in ScreenId]: { screen: S; params: ScreenParams[S]; key: number } }[ScreenId];
export type SheetEntry = { [S in SheetId]: { sheet: S; params: SheetParams[S]; key: number } }[SheetId];
/** A screen to open: params are required unless the screen's params allow undefined. */
export type EntryInit = { [S in ScreenId]: undefined extends ScreenParams[S] ? { screen: S; params?: ScreenParams[S] } : { screen: S; params: ScreenParams[S] } }[ScreenId];

/** How the top screen arrived: slide from the right, from the left, or fade (tab switch). */
export type Direction = 'push' | 'back' | 'fade';

export const TABS: readonly TabId[] = ['home', 'chips', 'analyze', 'setup'];
export const TAB_ROOT: Record<TabId, ScreenId> = { home: 'Home', chips: 'Chips', analyze: 'Analyze', setup: 'Setup' };

export interface NavState {
  tab: TabId;
  stacks: Record<TabId, readonly Entry[]>; // never empty; [0] is the tab's root
  sheet: SheetEntry | null;
  dir: Direction;
  seq: number; // source of unique entry keys
}

export type NavAction =
  | { type: 'push'; entry: EntryInit }
  | { type: 'replace'; entry: EntryInit } // swap the top screen (Back skips the old one)
  | { type: 'reset'; entries: readonly EntryInit[] } // set the current tab's whole stack, e.g. [Home, GrindPolish, FixtureRun]
  | { type: 'back' }
  | { type: 'switchTab'; tab: TabId }
  | { type: 'openSheet'; sheet: { [S in SheetId]: { sheet: S; params: SheetParams[S] } }[SheetId] }
  | { type: 'closeSheet' };

const make = (init: EntryInit, key: number): Entry => ({ screen: init.screen, params: init.params, key }) as Entry;

export function initialNav(): NavState {
  const stacks = {} as Record<TabId, Entry[]>;
  TABS.forEach((t, i) => {
    stacks[t] = [make({ screen: TAB_ROOT[t] } as EntryInit, i + 1)]; // tab roots take no params
  });
  return { tab: 'home', stacks, sheet: null, dir: 'fade', seq: TABS.length + 1 };
}

const withStack = (s: NavState, stack: readonly Entry[], dir: Direction, seq = s.seq): NavState => ({
  ...s,
  stacks: { ...s.stacks, [s.tab]: stack },
  sheet: null,
  dir,
  seq,
});

export function navReducer(s: NavState, a: NavAction): NavState {
  const stack = s.stacks[s.tab];
  switch (a.type) {
    case 'push':
      return withStack(s, [...stack, make(a.entry, s.seq)], 'push', s.seq + 1);
    case 'replace':
      return withStack(s, [...stack.slice(0, -1), make(a.entry, s.seq)], 'push', s.seq + 1);
    case 'reset': {
      if (a.entries.length === 0) return s;
      const entries = a.entries.map((e, i) => make(e, s.seq + i));
      return withStack(s, entries, 'push', s.seq + entries.length);
    }
    case 'back':
      if (s.sheet) return { ...s, sheet: null };
      if (stack.length > 1) return withStack(s, stack.slice(0, -1), 'back');
      if (s.tab !== 'home') return { ...s, tab: 'home', sheet: null, dir: 'fade' };
      return s; // nothing left: the platform handles it (Android leaves the app)
    case 'switchTab':
      if (a.tab === s.tab) return stack.length > 1 ? withStack(s, stack.slice(0, 1), 'back') : s.sheet ? { ...s, sheet: null } : s;
      return { ...s, tab: a.tab, sheet: null, dir: 'fade' };
    case 'openSheet':
      return { ...s, sheet: { ...a.sheet, key: s.seq } as SheetEntry, seq: s.seq + 1 };
    case 'closeSheet':
      return s.sheet ? { ...s, sheet: null } : s;
  }
}

export const topEntry = (s: NavState): Entry => {
  const stack = s.stacks[s.tab];
  return stack[stack.length - 1]!;
};

/** How many times Back does something before the app would exit. Kept equal to the browser history depth. */
export const backDepth = (s: NavState): number =>
  s.stacks[s.tab].length - 1 + (s.sheet ? 1 : 0) + (s.tab === 'home' ? 0 : 1);
