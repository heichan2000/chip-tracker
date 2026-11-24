import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { DataAdapter, Settings } from '../data';
import type { Native } from '../platform/native';

export type { Settings };
export const DEFAULT_SETTINGS: Settings = {
  motion: true,
  vibrate: true,
  checkOutNowDefault: false,
  snapshotOnClose: true,
  cameraFallback: true,
};

export interface AppServices {
  adapter: DataAdapter;
  /** Phone services (camera scan, photos, snapshots, vibrate). */
  native: Native;
  settings: Settings;
  setSettings: (patch: Partial<Settings>) => void;
}

const AppContext = createContext<AppServices | null>(null);

export function AppProvider({ adapter, native, initialSettings = DEFAULT_SETTINGS, onSettingsChange, children }: {
  adapter: DataAdapter;
  native: Native;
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
