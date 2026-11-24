import { useCallback, useEffect, useState } from 'react';
import type { DataAdapter } from '../data';
import { useApp } from './AppContext';

export type ViewState<T> =
  | { status: 'loading'; data: undefined; error: undefined; reload: () => void }
  | { status: 'ready'; data: T; error: undefined; reload: () => void }
  | { status: 'error'; data: undefined; error: Error; reload: () => void };

/**
 * Loads a view model from the adapter. Screens remount on navigation, so data is fresh on every
 * visit; call `reload()` after a command on the same screen. `deps` are the query's inputs.
 */
export function useView<T>(query: (adapter: DataAdapter) => Promise<T>, deps: readonly unknown[]): ViewState<T> {
  const { adapter } = useApp();
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<{ data?: T; error?: Error; status: 'loading' | 'ready' | 'error' }>({ status: 'loading' });
  const reload = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    let live = true;
    query(adapter).then(
      (data) => live && setState({ status: 'ready', data }),
      (e: unknown) => live && setState({ status: 'error', error: e instanceof Error ? e : new Error(String(e)) }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adapter, tick, ...deps]);
  return { ...state, reload } as ViewState<T>;
}
