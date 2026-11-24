import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Native } from '../platform/native';

/** Display settings the shell reads. The integration step persists these through the adapter. */
export interface Settings {
  /** App Motion setting. Off = no animation anywhere (also off when the OS asks for reduced motion). */
  motion: boolean;
  /** 12ms vibration on save and scan. */
  vibrate: boolean;
}
export const DEFAULT_SETTINGS: Settings = { motion: true, vibrate: true };

export interface AppServices {
  /** The DataAdapter. Typed at the integration step. */
  adapter: unknown;
  /** Phone services (camera scan, photos, snapshots, vibrate). null until wired. */
  native: Native | null;
  settings: Settings;
  setSettings: (patch: Partial<Settings>) => void;
}

const AppContext = createContext<AppServices | null>(null);

export function AppProvider({ adapter = null, native = null, initialSettings = DEFAULT_SETTINGS, onSettingsChange, children }: {
  adapter?: unknown;
  native?: Native | null;
  initialSettings?: Settings;
  onSettingsChange?: (next: Settings) => void;
  children: ReactNode;
}) {
  const [settings, setAll] = useState(initialSettings);
  const setSettings = useCallback((patch: Partial<Settings>) => setAll((s) => ({ ...s, ...patch })), []);
  const saved = useRef(settings);
  useEffect(() => {
    if (saved.current === settings) return;
    saved.current = settings;
    onSettingsChange?.(settings);
  }, [settings, onSettingsChange]);
  const value = useMemo(() => ({ adapter, native, settings, setSettings }), [adapter, native, settings, setSettings]);
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppServices {
  const v = useContext(AppContext);
  if (!v) throw new Error('useApp() outside <AppProvider>');
  return v;
}
