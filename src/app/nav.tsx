import { createContext, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { backDepth, initialNav, navReducer, topEntry, type EntryInit, type NavAction, type NavState } from './navState';
import type { ScreenId, ScreenParams, SheetId, SheetParams, TabId } from './screens';

type ParamArg<P> = undefined extends P ? [params?: P] : [params: P];

export interface Nav {
  state: NavState;
  /** Open a screen on the current tab's stack (slides in from the right). */
  push: <S extends ScreenId>(screen: S, ...params: ParamArg<ScreenParams[S]>) => void;
  /** Swap the top screen; Back then skips the old one (e.g. Scan → Chip detail). */
  replace: <S extends ScreenId>(screen: S, ...params: ParamArg<ScreenParams[S]>) => void;
  /** Set the current tab's whole stack, e.g. after Start run: [Home, GrindPolish, FixtureRun]. */
  reset: (entries: readonly EntryInit[]) => void;
  /** Close the screen's own sheet, else the sheet, else pop, else return to Home. Same as Android Back.
   *  A screen with unsaved input (useLeaveGuard) asks first. */
  back: () => void;
  /** Back (or `then`) without asking: Discard, or leaving after a save. */
  leave: (then?: NavAction) => void;
  /** A screen's own sheet registers here so Back closes it first. Returns the unregister function. */
  registerLayer: (close: () => void) => () => void;
  /** Marks a stack entry as having unsaved input (message) or not (null). Use useLeaveGuard. */
  guard: (key: number, message: string | null) => void;
  switchTab: (tab: TabId) => void;
  /** Open `tab` with exactly `entries` as its stack. */
  goto: (tab: TabId, entries: readonly EntryInit[]) => void;
  openSheet: <S extends SheetId>(sheet: S, params: SheetParams[S]) => void;
  closeSheet: () => void;
}

const NavContext = createContext<Nav | null>(null);

/**
 * Owns the nav state and keeps browser history as deep as the in-app Back stack,
 * so the Android back button / gesture (WebView history) and browser Back both call back().
 */
export function NavProvider({ children, initial }: { children: ReactNode; initial?: NavState }) {
  const [state, dispatch] = useReducer(navReducer, initial ?? initialNav());
  const depth = useRef(0); // history entries we have pushed
  const ignorePops = useRef(0); // pops we caused ourselves
  const closers = useRef(new Map<string, { close: () => void; seen: boolean }>()); // layer id → its sheet
  const layerSeq = useRef(0);

  // Back took a layer off: close the sheet that registered it.
  useEffect(() => {
    for (const [id, l] of closers.current) {
      if (state.layers.includes(id)) l.seen = true;
      else if (l.seen) {
        closers.current.delete(id);
        l.close();
      }
    }
  }, [state.layers]);

  useEffect(() => {
    const onPop = () => {
      if (ignorePops.current > 0) {
        ignorePops.current--;
        return;
      }
      depth.current = Math.max(0, depth.current - 1);
      dispatch({ type: 'back' });
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    const want = backDepth(state);
    while (depth.current < want) {
      depth.current++;
      history.pushState({ nav: depth.current }, '');
    }
    if (depth.current > want) {
      ignorePops.current++;
      history.go(want - depth.current);
      depth.current = want;
    }
  }, [state]);

  // Actions are stable across renders, so screens can list them as effect dependencies.
  const actions = useMemo<Omit<Nav, 'state'>>(
    () => ({
      push: (screen, ...p) => dispatch({ type: 'push', entry: { screen, params: p[0] } as EntryInit }),
      replace: (screen, ...p) => dispatch({ type: 'replace', entry: { screen, params: p[0] } as EntryInit }),
      reset: (entries) => dispatch({ type: 'reset', entries }),
      back: () => dispatch({ type: 'back' }),
      leave: (then = { type: 'back' }) => dispatch({ type: 'leave', then }),
      registerLayer: (close) => {
        const id = `layer-${++layerSeq.current}`;
        closers.current.set(id, { close, seen: false });
        dispatch({ type: 'openLayer', id });
        return () => {
          closers.current.delete(id);
          dispatch({ type: 'closeLayer', id });
        };
      },
      guard: (key, message) => dispatch({ type: 'guard', key, message }),
      switchTab: (tab) => dispatch({ type: 'switchTab', tab }),
      goto: (tab, entries) => dispatch({ type: 'goto', tab, entries }),
      openSheet: (sheet, params) => dispatch({ type: 'openSheet', sheet: { sheet, params } as never }),
      closeSheet: () => dispatch({ type: 'closeSheet' }),
    }),
    [],
  );
  const nav = useMemo<Nav>(() => ({ ...actions, state }), [actions, state]);
  return <NavContext.Provider value={nav}>{children}</NavContext.Provider>;
}

export function useNav(): Nav {
  const v = useContext(NavContext);
  if (!v) throw new Error('useNav() outside <NavProvider>');
  return v;
}

/**
 * While `dirty`, Back (Android, browser or the title bar) and leaving the tab ask `message`
 * ("Discard this pass?") in a sheet instead of throwing the input away. After a save, leave with nav.leave().
 */
export function useLeaveGuard(dirty: boolean, message: string): void {
  const nav = useNav();
  const [key] = useState(() => topEntry(nav.state).key); // the screen is on top when it mounts
  const { guard } = nav;
  useEffect(() => guard(key, dirty ? message : null), [guard, key, dirty, message]);
  useEffect(() => () => guard(key, null), [guard, key]);
}
