import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { OperatorsView } from '../data';
import { StillYou } from '../screens/StillYou';
import { WhoIsLogging } from '../screens/WhoIsLogging';
import { AdapterOverride, useApp } from './AppContext';
import { useIsLaptop } from './layout';
import { needsConfirm } from './operatorDay';
import { gateWrites } from './writes';

export interface OperatorServices {
  view: OperatorsView | null;
  /** Opens Who's logging? to switch. */
  switchOperator: () => void;
}

const OperatorContext = createContext<OperatorServices | null>(null);

/**
 * Who's logging? shows at first start, whenever no operator is picked (every command would fail
 * with operator_required), and on Switch. The pick is the device's, remembered until switched.
 *
 * On the laptop the team shares one login, so the pick is the only record of who logged. The first
 * write of each local day waits for "Still <name>?" (sync-and-operators design, assumption 6). The
 * write is held, not refused, so what the screen holds stays typed. The phone is Jin's and never asks.
 */
export function OperatorProvider({ children }: { children: ReactNode }) {
  const { adapter, native, dataVersion } = useApp();
  const laptopLayout = useIsLaptop();
  const laptop = native.device === 'laptop' || (native.device === 'browser' && laptopLayout);
  const [view, setView] = useState<OperatorsView | null>(null);
  const [switching, setSwitching] = useState(false);
  const [asking, setAsking] = useState(false);
  const held = useRef<(() => void)[]>([]);
  useEffect(() => {
    let live = true;
    adapter.operators().then((v) => live && setView(v), () => {});
    return () => {
      live = false;
    };
  }, [adapter, dataVersion]);

  const gated = useMemo(() => {
    if (!laptop) return adapter;
    return gateWrites(adapter, async () => {
      if (!needsConfirm(await adapter.operators(), new Date())) return;
      await new Promise<void>((resolve) => {
        held.current.push(resolve);
        setAsking(true);
      });
    });
  }, [adapter, laptop]);

  /** Lets the held writes go once today's pick is confirmed; a picker closed without a pick asks again. */
  const settle = useCallback(async () => {
    if (needsConfirm(await adapter.operators(), new Date())) return;
    setAsking(false);
    for (const go of held.current.splice(0)) go();
  }, [adapter]);

  const switchOperator = useCallback(() => setSwitching(true), []);
  const value = useMemo(() => ({ view, switchOperator }), [view, switchOperator]);
  const picking = !!view && (switching || !view.current);
  return (
    <OperatorContext.Provider value={value}>
      <AdapterOverride adapter={gated}>{children}</AdapterOverride>
      {picking && (
        <WhoIsLogging
          view={view}
          onDone={() => {
            setSwitching(false);
            if (asking) void settle();
          }}
        />
      )}
      {asking && !picking && view?.current && (
        <StillYou
          name={view.current.name}
          onYes={async () => {
            await adapter.setOperator(view.current!.id);
            await settle();
          }}
          onSwitch={switchOperator}
        />
      )}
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
