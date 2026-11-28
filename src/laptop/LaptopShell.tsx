import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { useApp } from '../app/AppContext';
import { useNav, type Nav } from '../app/nav';
import { topEntry, type Entry, type EntryInit } from '../app/navState';
import { initials, useOperator } from '../app/operator';
import { SCREENS, SHEETS, type ScreenId, type TabId } from '../app/screens';
import { AppFrame, useMotionSetting } from '../app/Shell';
import { useSnapshotOnClose } from '../app/snapshotOnClose';
import type { HomeView, ScanResult, StepRole } from '../data';
import { deviceNoun } from '../platform/native';
import { BackLayerProvider, Button, Icon, ScreenChromeProvider, Toast, type IconName } from '../ui';
import { ChipBadge } from '../screens/lookupParts';
import { screenTakesScans } from '../screens/useScannerKeys';
import { DRAWER_SCREENS, LAPTOP_SCREENS } from './screens';
import './laptop.css';

const TABS: { tab: TabId; label: string; icon: IconName; root: ScreenId }[] = [
  { tab: 'home', label: 'Home', icon: 'home', root: 'Home' },
  { tab: 'chips', label: 'Chips', icon: 'chip', root: 'Chips' },
  { tab: 'analyze', label: 'Analyze', icon: 'analyze', root: 'Analyze' },
  { tab: 'setup', label: 'Setup', icon: 'setup', root: 'Setup' },
];

/** Where each route step opens (Check-Out lives on the Final inspection screen, as on the phone). */
const STEP_SCREEN: Record<StepRole, ScreenId> = { check_in: 'CheckIn', mount: 'Mount', run: 'GrindPolish', final: 'FinalInspection', check_out: 'FinalInspection' };
/** Which rail step stays lit for the screen on show. */
const STEP_OF: Partial<Record<ScreenId, StepRole>> = { CheckIn: 'check_in', Mount: 'mount', GrindPolish: 'run', FixtureRun: 'run', PassEntry: 'run', PassView: 'run', PolishOne: 'run', FinalInspection: 'final' };

const NOT_TEXT = new Set(['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit']);
export const isTextEntry = (el: EventTarget | null): boolean =>
  el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el instanceof HTMLInputElement && !NOT_TEXT.has(el.type)) || (el instanceof HTMLElement && el.isContentEditable);
const dialogOpen = () => !!document.querySelector('[role="dialog"]');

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

/** The laptop frame: brand, top bar (scan box, status, operator), left rail, content, side panels. design: laptop-v1 board 01. */
export function LaptopShell() {
  const nav = useNav();
  const { settings, native } = useApp();
  const motion = useMotionSetting();
  const haptic = useCallback(() => {
    if (settings.vibrate) native.vibrate(12);
  }, [settings.vibrate, native]);
  const scanBox = useRef<HTMLInputElement>(null);
  useSnapshotOnClose();

  const stack = nav.state.stacks[nav.state.tab];
  const top = topEntry(nav.state);
  const drawer = DRAWER_SCREENS.has(top.screen) && stack.length > 1 ? top : null;
  const base = drawer ? stack[stack.length - 2]! : top;
  const sheet = nav.state.sheet;
  const SheetView = sheet ? (SHEETS[sheet.sheet] as ComponentType<{ params: unknown }>) : null;
  const chrome = useMemo(() => ({ back: nav.back, tabsVisible: false, fabVisible: false }), [nav.back]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.altKey && !e.metaKey && /^[1-4]$/.test(e.key)) {
        e.preventDefault();
        const t = TABS[Number(e.key) - 1]!;
        nav.goto(t.tab, [{ screen: t.root } as EntryInit]);
      } else if (e.key === 'F2') {
        e.preventDefault();
        scanBox.current?.focus();
        scanBox.current?.select();
      } else if (e.key === 'Escape' && !e.defaultPrevented && !dialogOpen() && !isTextEntry(e.target)) {
        nav.back();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [nav]);

  return (
    <AppFrame motion={motion} haptic={haptic} className="lt" overlay={(t) => t && <Toast message={t} low />}>
      <div className="lt-frame">
        <div className="lt-brand">
          <b>Chip Tracker</b>
          <small>{native.device === 'browser' ? 'Browser preview' : native.device}</small>
        </div>
        <header className="lt-top">
          <ScanBox inputRef={scanBox} />
          <span className="spacer" />
          <span className={native.device === 'browser' ? 'lt-status off' : 'lt-status'}>
            <i aria-hidden="true" />
            {native.device === 'browser' ? 'Data in memory · lost on reload' : `Saved on ${deviceNoun(native.device)}`}
          </span>
          <Operator />
        </header>
        <Rail />
        <main className="lt-main">
          <ScreenSlot entry={base} chrome={chrome} />
          {drawer && (
            <>
              <button type="button" className="lt-drawer-scrim" aria-label="Close the side panel" onClick={nav.back} />
              <ScreenSlot entry={drawer} chrome={chrome} drawer />
            </>
          )}
        </main>
      </div>
      {sheet && SheetView && <SheetView key={sheet.key} params={sheet.params} />}
    </AppFrame>
  );
}

function ScreenSlot({ entry, chrome, drawer }: { entry: Entry; chrome: { back: () => void; tabsVisible: boolean; fabVisible: boolean }; drawer?: boolean }) {
  const nav = useNav();
  const laptop = LAPTOP_SCREENS[entry.screen];
  const Screen = (laptop ?? SCREENS[entry.screen].component) as ComponentType<{ params: unknown }>;
  const cls = ['scr', drawer ? 'lt-drawer in-r' : 'in-f', laptop || drawer ? '' : 'phone'].join(' ').trim();
  return (
    <div key={entry.key} className={cls} data-screen={entry.screen}>
      <ScreenChromeProvider value={chrome}>
        <BackLayerProvider value={nav.registerLayer}>
          <Screen params={entry.params} />
        </BackLayerProvider>
      </ScreenChromeProvider>
    </div>
  );
}

function Operator() {
  const { view, switchOperator } = useOperator();
  const name = view?.current?.name;
  return (
    <div className="lt-who">
      {name && (
        <span className="lt-avatar" aria-hidden="true">
          {initials(name)}
        </span>
      )}
      <span>
        <span className="wl">Logging as</span>
        <span className="wn" data-operator>
          {name ?? '—'}
        </span>
      </span>
      <Button variant="secondary" onClick={switchOperator}>
        SWITCH
      </Button>
    </div>
  );
}

/** Rule 2 of the scanner: keys with no field focused land here, unless the screen on show takes scans itself. */
function ScanBox({ inputRef }: { inputRef: React.RefObject<HTMLInputElement | null> }) {
  const nav = useNav();
  const { adapter } = useApp();
  const [code, setCode] = useState('');
  const [result, setResult] = useState<ScanResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
      if (isTextEntry(e.target) || dialogOpen() || screenTakesScans()) return;
      e.preventDefault();
      setResult(null);
      setCode((c) => (document.activeElement === inputRef.current ? c : '') + e.key);
      inputRef.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [inputRef]);

  const lookup = async () => {
    const c = code.trim();
    if (!c) return;
    try {
      setResult(await adapter.scanLookup(c));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const open = (r: ScanResult) => {
    setResult(null);
    setCode('');
    inputRef.current?.blur();
    openScanned(nav, r);
  };

  return (
    <div className="gscan">
      <Icon name="scan" />
      <input
        ref={inputRef}
        aria-label="Scan or type a chip ID"
        placeholder="Scan or type a chip ID"
        autoComplete="off"
        spellCheck={false}
        value={code}
        onChange={(e) => {
          setCode(e.target.value);
          setResult(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey && code.trim())) {
            e.preventDefault();
            const shown = result ? (result.found ? result.chipCode : result.code) : null;
            if (result && shown?.toLowerCase() === code.trim().toLowerCase()) open(result);
            else void lookup();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            setResult(null);
            setCode('');
            e.currentTarget.blur();
          }
        }}
      />
      <kbd>F2</kbd>
      {(result || error) && (
        <div className="res-pop" role="status">
          {error ? (
            <div className="rh">
              <small>{error}</small>
            </div>
          ) : result!.found ? (
            <>
              <div className="rh">
                <span>
                  <b>{result!.chipCode}</b>
                  <small>{result!.now}</small>
                </span>
                <ChipBadge badge={result!.badge} />
              </div>
              <div className="ra">
                <Button onClick={() => open(result!)}>
                  {result!.nextAction && result!.nextAction.kind !== 'history' ? result!.nextAction.label : 'OPEN'} <kbd>ENTER</kbd>
                </Button>
                <span className="cap">A chip waiting at a step opens that step.</span>
              </div>
            </>
          ) : (
            <>
              <div className="rh">
                <span>
                  <b>{result!.code}</b>
                  <small>Not in the app yet</small>
                </span>
              </div>
              <div className="ra">
                <Button onClick={() => open(result!)}>
                  CHECK IN <kbd>ENTER</kbd>
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Rail() {
  const nav = useNav();
  const { adapter, dataVersion } = useApp();
  const [home, setHome] = useState<HomeView | null>(null);
  useEffect(() => {
    let live = true;
    adapter.home().then((h) => live && setHome(h), () => {});
    return () => {
      live = false;
    };
  }, [adapter, dataVersion]);

  const tab = nav.state.tab;
  const homeTop = topEntry({ ...nav.state, tab: 'home' }).screen;
  const lit = tab === 'home' ? STEP_OF[homeTop] : undefined;
  const go = (t: TabId, entries: EntryInit[]) => nav.goto(t, entries);
  const step = (role: StepRole) => go('home', [{ screen: 'Home' }, { screen: STEP_SCREEN[role] } as EntryInit]);

  return (
    <nav className="lt-rail" aria-label="Main">
      {TABS.map((t, i) => (
        <div key={t.tab}>
          <button type="button" className={tab === t.tab && !(t.tab === 'home' && lit) ? 'lt-nav on' : 'lt-nav'} onClick={() => go(t.tab, [{ screen: t.root } as EntryInit])}>
            <Icon name={t.icon} />
            {t.label}
            <span className="k">CTRL+{i + 1}</span>
          </button>
          {t.tab === 'home' && home && home.chipTypes > 0 && (
            <div>
              {home.steps.map((s) => (
                <button key={s.role} type="button" className={['lt-rs', s.count === 0 ? 'zero' : '', lit === s.role ? 'on' : ''].join(' ').trim()} onClick={() => step(s.role)} data-step={s.role}>
                  {s.label}
                  <span className="c">{s.count}</span>
                </button>
              ))}
              {home.failedForRework > 0 && (
                <>
                  <div className="lt-rs-div">Off the route</div>
                  <button type="button" className="lt-rs" onClick={() => step('mount')}>
                    Failed chips
                    <span className="c">{home.failedForRework}</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      ))}
      <span className="grow" />
      <div className="lt-keys">
        <span className="kt">Keys</span>
        <kbd>F2</kbd>
        <span>Scan or find a chip</span>
        <kbd>Esc</kbd>
        <span>Back · close panel</span>
        <kbd>Ctrl+1–4</kbd>
        <span>Home, Chips, Analyze, Setup</span>
      </div>
    </nav>
  );
}
