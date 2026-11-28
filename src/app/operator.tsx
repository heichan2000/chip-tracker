import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { OperatorsView } from '../data';
import { WhoIsLogging } from '../screens/WhoIsLogging';
import { useApp } from './AppContext';

export interface OperatorServices {
  view: OperatorsView | null;
  /** Opens Who's logging? to switch. */
  switchOperator: () => void;
}

const OperatorContext = createContext<OperatorServices | null>(null);

/**
 * Who's logging? shows at first start, whenever no operator is picked (every command would fail
 * with operator_required), and on Switch. The pick is the device's, remembered until switched.
 */
export function OperatorProvider({ children }: { children: ReactNode }) {
  const { adapter, dataVersion } = useApp();
  const [view, setView] = useState<OperatorsView | null>(null);
  const [switching, setSwitching] = useState(false);
  useEffect(() => {
    let live = true;
    adapter.operators().then((v) => live && setView(v), () => {});
    return () => {
      live = false;
    };
  }, [adapter, dataVersion]);
  const switchOperator = useCallback(() => setSwitching(true), []);
  const value = useMemo(() => ({ view, switchOperator }), [view, switchOperator]);
  const open = !!view && (switching || !view.current);
  return (
    <OperatorContext.Provider value={value}>
      {children}
      {open && <WhoIsLogging view={view} onDone={() => setSwitching(false)} />}
    </OperatorContext.Provider>
  );
}

export function useOperator(): OperatorServices {
  const v = useContext(OperatorContext);
  if (!v) throw new Error('useOperator() outside <OperatorProvider>');
  return v;
}

/** "MI" for Mina, "AL" for Ana Lu: the badge on the operator card and in the top bar. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/);
  const letters = words.length > 1 ? words.map((w) => [...w][0]) : [...(words[0] ?? '')];
  return letters.slice(0, 2).join('').toUpperCase();
}
