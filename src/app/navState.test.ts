import { describe, expect, it } from 'vitest';
import { backDepth, initialNav, navReducer, topEntry, type NavAction, type NavState } from './navState';

const run = (...actions: NavAction[]): NavState => actions.reduce(navReducer, initialNav());
const top = (s: NavState) => topEntry(s).screen;
const names = (s: NavState) => s.stacks[s.tab].map((e) => e.screen);

describe('nav reducer', () => {
  it('goto opens a tab at the given stack (the laptop rail), asking first when the top screen has unsaved input', () => {
    const s = run({ type: 'push', entry: { screen: 'CheckIn' } }, { type: 'goto', tab: 'home', entries: [{ screen: 'Home' }, { screen: 'GrindPolish' }] });
    expect(names(s)).toEqual(['Home', 'GrindPolish']);
    const chips = run({ type: 'goto', tab: 'chips', entries: [{ screen: 'Chips' }] });
    expect(chips.tab).toBe('chips');
    expect(names(chips)).toEqual(['Chips']);
    const guarded = run({ type: 'push', entry: { screen: 'CheckIn' } });
    const asked = navReducer(navReducer(guarded, { type: 'guard', key: topEntry(guarded).key, message: 'Discard this check-in?' }), { type: 'goto', tab: 'chips', entries: [{ screen: 'Chips' }] });
    expect(asked.sheet?.sheet).toBe('LeaveConfirm');
    expect(top(asked)).toBe('CheckIn');
    const discarded = navReducer(asked, { type: 'leave', then: { type: 'goto', tab: 'chips', entries: [{ screen: 'Chips' }] } });
    expect(discarded.tab).toBe('chips');
  });

  it('starts on Home with every tab at its root', () => {
    const s = initialNav();
    expect(s.tab).toBe('home');
    expect(top(s)).toBe('Home');
    expect(s.stacks.chips.map((e) => e.screen)).toEqual(['Chips']);
    expect(backDepth(s)).toBe(0);
  });

  it('push adds a screen with params and slides from the right', () => {
    const s = run({ type: 'push', entry: { screen: 'GrindPolish' } }, { type: 'push', entry: { screen: 'FixtureRun', params: { runId: 'r1' } } });
    expect(names(s)).toEqual(['Home', 'GrindPolish', 'FixtureRun']);
    expect(topEntry(s).params).toEqual({ runId: 'r1' });
    expect(s.dir).toBe('push');
  });

  it('gives every entry a unique key, even for the same screen', () => {
    const s = run({ type: 'push', entry: { screen: 'CheckIn' } }, { type: 'back' }, { type: 'push', entry: { screen: 'CheckIn' } });
    const keys = Object.values(s.stacks).flat().map((e) => e.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('back pops and slides from the left', () => {
    const s = run({ type: 'push', entry: { screen: 'CheckIn' } }, { type: 'back' });
    expect(top(s)).toBe('Home');
    expect(s.dir).toBe('back');
  });

  it('keeps a separate stack per tab', () => {
    const s = run(
      { type: 'push', entry: { screen: 'GrindPolish' } },
      { type: 'switchTab', tab: 'chips' },
      { type: 'push', entry: { screen: 'ChipDetail', params: { chipId: 'C-1' } } },
      { type: 'switchTab', tab: 'home' },
    );
    expect(top(s)).toBe('GrindPolish');
    expect(s.stacks.chips.map((e) => e.screen)).toEqual(['Chips', 'ChipDetail']);
    expect(s.dir).toBe('fade');
  });

  it('tapping the current tab pops it to its root', () => {
    const s = run({ type: 'push', entry: { screen: 'GrindPolish' } }, { type: 'push', entry: { screen: 'FixtureRun', params: { runId: 'r' } } }, { type: 'switchTab', tab: 'home' });
    expect(names(s)).toEqual(['Home']);
  });

  it('back at the root of another tab returns to Home, then has nothing left', () => {
    const s = run({ type: 'switchTab', tab: 'setup' }, { type: 'back' });
    expect(s.tab).toBe('home');
    expect(navReducer(s, { type: 'back' })).toBe(s);
  });

  it('replace swaps the top screen so Back skips it', () => {
    const s = run({ type: 'push', entry: { screen: 'Scan' } }, { type: 'replace', entry: { screen: 'ChipDetail', params: { chipId: 'C-9' } } }, { type: 'back' });
    expect(top(s)).toBe('Home');
  });

  it('reset after Start run: Back from the new run goes to Grind & Polish, not Mount', () => {
    const s = run(
      { type: 'push', entry: { screen: 'Mount' } },
      { type: 'reset', entries: [{ screen: 'Home' }, { screen: 'GrindPolish' }, { screen: 'FixtureRun', params: { runId: 'FX-LP-02' } }] },
    );
    expect(top(s)).toBe('FixtureRun');
    expect(top(navReducer(s, { type: 'back' }))).toBe('GrindPolish');
  });

  it('a sheet sits over the screen; back closes it first', () => {
    const s = run({ type: 'push', entry: { screen: 'FixtureRun', params: { runId: 'r' } } }, { type: 'openSheet', sheet: { sheet: 'RemoveChip', params: { runId: 'r', slot: 4 } } });
    expect(s.sheet?.sheet).toBe('RemoveChip');
    expect(backDepth(s)).toBe(2);
    const closed = navReducer(s, { type: 'back' });
    expect(closed.sheet).toBeNull();
    expect(top(closed)).toBe('FixtureRun');
  });

  it('navigating away closes an open sheet', () => {
    const s = run({ type: 'openSheet', sheet: { sheet: 'RemoveChip', params: { runId: 'r', slot: 1 } } }, { type: 'push', entry: { screen: 'Photo' } });
    expect(s.sheet).toBeNull();
  });

  it('Back with a screen-local sheet open on a tab root closes only that sheet', () => {
    const s = run({ type: 'switchTab', tab: 'setup' }, { type: 'openLayer', id: 'summary' });
    expect(backDepth(s)).toBe(2);
    const after = navReducer(s, { type: 'back' });
    expect(after.tab).toBe('setup');
    expect(after.layers).toEqual([]);
    expect(top(after)).toBe('Setup');
    expect(backDepth(after)).toBe(1);
  });

  it('a local sheet that closes itself leaves the screen where it was', () => {
    const s = run({ type: 'switchTab', tab: 'setup' }, { type: 'openLayer', id: 'a' }, { type: 'closeLayer', id: 'a' });
    expect(s.layers).toEqual([]);
    expect(top(s)).toBe('Setup');
  });

  describe('unsaved changes', () => {
    const passEntry = () => run({ type: 'push', entry: { screen: 'FixtureRun', params: { runId: 'r' } } }, { type: 'push', entry: { screen: 'PassEntry', params: { runId: 'r' } } });
    const guarded = () => {
      const s = passEntry();
      return navReducer(s, { type: 'guard', key: topEntry(s).key, message: 'Discard this pass?' });
    };

    it('Back on a screen with unsaved input asks first and keeps the screen', () => {
      const s = navReducer(guarded(), { type: 'back' });
      expect(top(s)).toBe('PassEntry');
      expect(s.sheet).toMatchObject({ sheet: 'LeaveConfirm', params: { message: 'Discard this pass?' } });
      expect(backDepth(s)).toBe(backDepth(guarded()) + 1);
    });

    it('Keep editing (or Back again) closes the question and keeps the input', () => {
      const asked = navReducer(guarded(), { type: 'back' });
      for (const a of [{ type: 'closeSheet' }, { type: 'back' }] as NavAction[]) {
        const s = navReducer(asked, a);
        expect(top(s)).toBe('PassEntry');
        expect(s.sheet).toBeNull();
        expect(s.guards[topEntry(s).key]).toBe('Discard this pass?');
      }
    });

    it('Discard leaves the screen', () => {
      const asked = navReducer(guarded(), { type: 'back' });
      const s = navReducer(asked, { type: 'leave', then: (asked.sheet as unknown as { params: { then: NavAction } }).params.then });
      expect(top(s)).toBe('FixtureRun');
      expect(s.sheet).toBeNull();
      expect(Object.keys(s.guards)).toEqual([]);
    });

    it('leaving a tab with a guarded screen asks too', () => {
      const s = navReducer(guarded(), { type: 'switchTab', tab: 'chips' });
      expect(s.tab).toBe('home');
      expect(s.sheet?.sheet).toBe('LeaveConfirm');
      expect(navReducer(s, { type: 'leave', then: { type: 'switchTab', tab: 'chips' } }).tab).toBe('chips');
    });

    it('a clean screen (guard cleared) goes back at once; a guard on a lower screen does not block', () => {
      const g = guarded();
      const clean = navReducer(g, { type: 'guard', key: topEntry(g).key, message: null });
      expect(top(navReducer(clean, { type: 'back' }))).toBe('FixtureRun');
      const lower = navReducer(passEntry(), { type: 'guard', key: passEntry().stacks.home[1]!.key, message: 'x' });
      expect(top(navReducer(lower, { type: 'back' }))).toBe('FixtureRun');
    });

    it('a sheet over the guarded screen closes first', () => {
      const s = navReducer(guarded(), { type: 'openSheet', sheet: { sheet: 'RemoveChip', params: { runId: 'r', slot: 1 } } });
      const after = navReducer(s, { type: 'back' });
      expect(after.sheet).toBeNull();
      expect(top(after)).toBe('PassEntry');
    });
  });

  it('backDepth counts every Back step before the app would exit', () => {
    let s = run({ type: 'switchTab', tab: 'chips' }, { type: 'push', entry: { screen: 'ChipDetail', params: { chipId: 'x' } } }, { type: 'openSheet', sheet: { sheet: 'RemoveChip', params: { runId: 'r', slot: 1 } } });
    let steps = 0;
    while (backDepth(s) > 0) {
      const next = navReducer(s, { type: 'back' });
      expect(backDepth(next)).toBe(backDepth(s) - 1);
      s = next;
      steps++;
    }
    expect(steps).toBe(3);
  });
});
