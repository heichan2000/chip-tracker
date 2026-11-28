import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';

/**
 * What components need from the app without importing it: whether motion is on,
 * how to buzz, where sheets mount, and the current screen's chrome (Back, tab bar).
 * The shell provides it; the gallery provides a static one.
 */
export interface UiEnv {
  motion: boolean;
  haptic: () => void;
  toast: (message: string) => void;
  /** Element sheets portal into (the .app frame). */
  portal: HTMLElement | null;
}
export interface ScreenChrome {
  back: () => void;
  /** The tab bar shows under this screen, so scroll areas need room for it. */
  tabsVisible: boolean;
  /** The scan FAB shows over this screen, so the last control must scroll clear of it. */
  fabVisible?: boolean;
}

const noop = () => {};
const UiEnvContext = createContext<UiEnv>({ motion: true, haptic: noop, toast: noop, portal: null });
const ChromeContext = createContext<ScreenChrome>({ back: noop, tabsVisible: true });

export const UiEnvProvider = ({ value, children }: { value: UiEnv; children: ReactNode }) => (
  <UiEnvContext.Provider value={value}>{children}</UiEnvContext.Provider>
);
export const ScreenChromeProvider = ({ value, children }: { value: ScreenChrome; children: ReactNode }) => (
  <ChromeContext.Provider value={value}>{children}</ChromeContext.Provider>
);

export const useUiEnv = () => useContext(UiEnvContext);

/** Registers an open sheet so Back closes it first; returns the unregister function. */
export type BackLayer = (close: () => void) => () => void;
const BackLayerContext = createContext<BackLayer | null>(null);
/** The shell provides nav's registerLayer; null where Back already knows the sheet (nav sheets) or there is no nav. */
export const BackLayerProvider = ({ value, children }: { value: BackLayer | null; children: ReactNode }) => (
  <BackLayerContext.Provider value={value}>{children}</BackLayerContext.Provider>
);
/** While mounted, Back (Android, browser) calls `close` instead of leaving the screen. */
export function useBackLayer(close: () => void): void {
  const register = useContext(BackLayerContext);
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => (register ? register(() => latest.current()) : undefined), [register]);
}
/** False when the OS asks for reduced motion or the app Motion setting is off. */
export const useMotion = () => useContext(UiEnvContext).motion;
/** 12ms buzz when the Vibrate setting is on. Call on save and scan. */
export const useHaptic = () => useContext(UiEnvContext).haptic;
export const useToast = () => useContext(UiEnvContext).toast;
export const useScreenChrome = () => useContext(ChromeContext);
