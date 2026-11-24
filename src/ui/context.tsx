import { createContext, useContext, type ReactNode } from 'react';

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
/** False when the OS asks for reduced motion or the app Motion setting is off. */
export const useMotion = () => useContext(UiEnvContext).motion;
/** 12ms buzz when the Vibrate setting is on. Call on save and scan. */
export const useHaptic = () => useContext(UiEnvContext).haptic;
export const useToast = () => useContext(UiEnvContext).toast;
export const useScreenChrome = () => useContext(ChromeContext);
