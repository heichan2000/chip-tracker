import type { ScreenId, ScreenParams, SheetId, SheetParams, TabId } from './screens';

/**
 * Navigation model: one stack of screens per tab, at most one sheet over the top, the screen's own
 * sheets (layers) that Back closes first, and the screens with unsaved input (guards) that Back asks
 * about before leaving. Pure reducer so it is testable and the shell only renders what it says.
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
  /** Sheets a screen opened itself (e.g. Setup's chip-type summary), newest last. Back closes the last. */
  layers: readonly string[];
  /** Entry key → question to ask before leaving it ("Discard this pass?"), while it has unsaved input. */
  guards: Readonly<Record<number, string>>;
  dir: Direction;
  seq: number; // source of unique entry keys
}

export type NavAction =
  | { type: 'push'; entry: EntryInit }
  | { type: 'replace'; entry: EntryInit } // swap the top screen (Back skips the old one)
  | { type: 'reset'; entries: readonly EntryInit[] } // set the current tab's whole stack, e.g. [Home, GrindPolish, FixtureRun]
  | { type: 'back' }
  | { type: 'switchTab'; tab: TabId }
  /** Open a tab at a given stack in one step (the laptop rail: any step from any screen). */
  | { type: 'goto'; tab: TabId; entries: readonly EntryInit[] }
  | { type: 'openSheet'; sheet: { [S in SheetId]: { sheet: S; params: SheetParams[S] } }[SheetId] }
  | { type: 'closeSheet' }
  | { type: 'openLayer'; id: string }
  | { type: 'closeLayer'; id: string }
  /** message = null: the screen has nothing unsaved any more. */
  | { type: 'guard'; key: number; message: string | null }
  /** Do `then` without asking (Discard, or after a save). */
  | { type: 'leave'; then: NavAction };

const make = (init: EntryInit, key: number): Entry => ({ screen: init.screen, params: init.params, key }) as Entry;

export function initialNav(): NavState {
  const stacks = {} as Record<TabId, Entry[]>;
  TABS.forEach((t, i) => {
    stacks[t] = [make({ screen: TAB_ROOT[t] } as EntryInit, i + 1)]; // tab roots take no params
  });
  return { tab: 'home', stacks, sheet: null, layers: [], guards: {}, dir: 'fade', seq: TABS.length + 1 };
}

const withStack = (s: NavState, stack: readonly Entry[], dir: Direction, seq = s.seq): NavState => ({
  ...s,
  stacks: { ...s.stacks, [s.tab]: stack },
  sheet: null,
  layers: [],
  dir,
  seq,
});

/** Asks before an action that would take the top screen away while it has unsaved input. */
function ask(s: NavState, then: NavAction): NavState | null {
  const message = s.guards[topEntry(s).key];
  if (message == null) return null;
  return { ...s, sheet: { sheet: 'LeaveConfirm', params: { message, then }, key: s.seq }, seq: s.seq + 1 };
}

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
      if (s.layers.length) return { ...s, layers: s.layers.slice(0, -1) };
      if (s.sheet) return { ...s, sheet: null };
      if (stack.length > 1 || s.tab !== 'home') {
        const asked = ask(s, a);
        if (asked) return asked;
      }
      if (stack.length > 1) return withStack(s, stack.slice(0, -1), 'back');
      if (s.tab !== 'home') return { ...s, tab: 'home', sheet: null, layers: [], dir: 'fade' };
      return s; // nothing left: the platform handles it (Android leaves the app)
    case 'switchTab': {
      const leaves = a.tab !== s.tab || stack.length > 1;
      const asked = leaves ? ask(s, a) : null;
      if (asked) return asked;
      if (a.tab === s.tab) return stack.length > 1 ? withStack(s, stack.slice(0, 1), 'back') : s.sheet || s.layers.length ? { ...s, sheet: null, layers: [] } : s;
      return { ...s, tab: a.tab, sheet: null, layers: [], dir: 'fade' };
    }
    case 'goto': {
      if (a.entries.length === 0) return s;
      const asked = ask(s, a);
      if (asked) return asked;
      return navReducer({ ...s, tab: a.tab, sheet: null, layers: [] }, { type: 'reset', entries: a.entries });
    }
    case 'openSheet':
      return { ...s, sheet: { ...a.sheet, key: s.seq } as SheetEntry, seq: s.seq + 1 };
    case 'closeSheet':
      return s.sheet ? { ...s, sheet: null } : s;
    case 'openLayer':
      return s.layers.includes(a.id) ? s : { ...s, layers: [...s.layers, a.id] };
    case 'closeLayer':
      return s.layers.includes(a.id) ? { ...s, layers: s.layers.filter((x) => x !== a.id) } : s;
    case 'guard': {
      if ((s.guards[a.key] ?? null) === a.message) return s;
      const { [a.key]: _old, ...rest } = s.guards;
      return { ...s, guards: a.message == null ? rest : { ...rest, [a.key]: a.message } };
    }
    case 'leave': {
      const { [topEntry(s).key]: _dropped, ...guards } = s.guards;
      return navReducer({ ...s, sheet: null, guards }, a.then);
    }
  }
}

export const topEntry = (s: NavState): Entry => {
  const stack = s.stacks[s.tab];
  return stack[stack.length - 1]!;
};

/** How many times Back does something before the app would exit. Kept equal to the browser history depth. */
export const backDepth = (s: NavState): number =>
  s.stacks[s.tab].length - 1 + (s.sheet ? 1 : 0) + s.layers.length + (s.tab === 'home' ? 0 : 1);
