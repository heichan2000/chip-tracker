import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { BackLayerProvider, Fab, ScreenChromeProvider, TabBar, Toast, UiEnvProvider, type TabItem, type UiEnv } from '../ui';
import { useApp } from './AppContext';
import { useNav } from './nav';
import { topEntry, type Direction } from './navState';
import { SCREENS, SHEETS, type TabId } from './screens';
import { useSnapshotOnClose } from './snapshotOnClose';

const TAB_ITEMS: readonly TabItem<TabId>[] = [
  { id: 'home', label: 'HOME', icon: 'home' },
  { id: 'chips', label: 'CHIPS', icon: 'chip' },
  { id: 'analyze', label: 'ANALYZE', icon: 'analyze' },
  { id: 'setup', label: 'SETUP', icon: 'setup' },
];
const ENTER: Record<Direction, string> = { push: 'in-r', back: 'in-l', fade: 'in-f' };
const TOAST_MS = 2400;

function usePrefersReducedMotion(): boolean {
  const query = '(prefers-reduced-motion: reduce)';
  const [reduced, setReduced] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query);
    const on = () => setReduced(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return reduced;
}

/**
 * The app frame: hazard stripe, one screen at a time, tab bar, scan FAB, sheet, toast.
 * Also provides the UI environment (motion, haptics, toast, sheet portal) to every component.
 */
export function AppFrame({ motion, haptic, children, overlay, className }: { motion: boolean; haptic: () => void; children: ReactNode; overlay?: (toast: string | null) => ReactNode; className?: string }) {
  const [portal, setPortal] = useState<HTMLElement | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const showToast = useCallback((message: string) => {
    setToast(message);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), TOAST_MS);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  const env = useMemo<UiEnv>(() => ({ motion, haptic, toast: showToast, portal }), [motion, haptic, showToast, portal]);
  return (
    <UiEnvProvider value={env}>
      <div className={['app', motion ? '' : 'nomotion', className ?? ''].join(' ').replace(/\s+/g, ' ').trim()} ref={setPortal}>
        <div className="hz" aria-hidden="true" />
        {children}
        {overlay?.(toast)}
      </div>
    </UiEnvProvider>
  );
}

const NOT_TEXT = new Set(['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit']);
const isTextEntry = (el: Element | null) =>
  el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el instanceof HTMLInputElement && !NOT_TEXT.has(el.type));

/** A text or number field has focus (the keyboard is up): the scan FAB would sit on the fields. */
function useTextEntryFocus(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const check = () => setOn(isTextEntry(document.activeElement));
    document.addEventListener('focusin', check);
    document.addEventListener('focusout', check);
    check();
    return () => {
      document.removeEventListener('focusin', check);
      document.removeEventListener('focusout', check);
    };
  }, []);
  return on;
}

/** Motion is on only when the app setting says so and the OS doesn't ask for reduced motion. */
export function useMotionSetting(): boolean {
  const { settings } = useApp();
  const reduced = usePrefersReducedMotion();
  return settings.motion && !reduced;
}

export function Shell() {
  const nav = useNav();
  const { settings, native } = useApp();
  const motion = useMotionSetting();
  const haptic = useCallback(() => {
    if (settings.vibrate) native.vibrate(12);
  }, [settings.vibrate, native]);

  const top = topEntry(nav.state);
  const def = SCREENS[top.screen];
  const Screen = def.component as ComponentType<{ params: unknown }>;
  const sheet = nav.state.sheet;
  const SheetView = sheet ? (SHEETS[sheet.sheet] as ComponentType<{ params: unknown }>) : null;
  const fab = def.fab && !def.fullScreen;
  const chrome = useMemo(() => ({ back: nav.back, tabsVisible: !def.fullScreen, fabVisible: fab }), [nav.back, def.fullScreen, fab]);
  const typing = useTextEntryFocus();
  useSnapshotOnClose();

  return (
    <AppFrame motion={motion} haptic={haptic} overlay={(t) => t && <Toast message={t} low={def.fullScreen} />}>
      <div key={`${nav.state.tab}:${top.key}`} className={`scr ${ENTER[nav.state.dir]}`} data-screen={top.screen}>
        <ScreenChromeProvider value={chrome}>
          <BackLayerProvider value={nav.registerLayer}>
            <Screen params={top.params} />
          </BackLayerProvider>
        </ScreenChromeProvider>
      </div>
      {fab && !sheet && !typing && <Fab onClick={() => nav.push('Scan')} />}
      {!def.fullScreen && <TabBar tabs={TAB_ITEMS} active={def.tab} onSelect={nav.switchTab} />}
      {sheet && SheetView && <SheetView key={sheet.key} params={sheet.params} />}
    </AppFrame>
  );
}
