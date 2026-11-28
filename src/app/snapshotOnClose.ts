import { useEffect, useRef } from 'react';
import { useApp } from './AppContext';

/** At most one close snapshot per 30 minutes (any snapshot counts), so leaving the app often stays cheap. */
export const CLOSE_SNAPSHOT_EVERY_MS = 30 * 60_000;

/** A close snapshot is due when there is none yet or the newest is at least 30 minutes old. */
export const closeSnapshotDue = (lastAt: number | null, now: number): boolean => lastAt == null || now - lastAt >= CLOSE_SNAPSHOT_EVERY_MS;

/**
 * Settings › Snapshot on close: when the app goes to the background or closes, copy the database
 * (VACUUM INTO, in a Rust async command, so the UI never waits). Phone only; the browser has no snapshots.
 */
export function useSnapshotOnClose(): void {
  const { native, settings } = useApp();
  const enabled = useRef(settings.snapshotOnClose);
  enabled.current = settings.snapshotOnClose;

  useEffect(() => {
    if (native.kind !== 'tauri') return;
    let last: number | null | undefined; // undefined until the newest snapshot time is known
    let busy = false;
    native.listSnapshots().then(
      (list) => {
        const times = list.map((s) => Date.parse(s.createdAt)).filter(Number.isFinite);
        last = times.length ? Math.max(...times) : null;
      },
      () => {
        last = null;
      },
    );
    const take = () => {
      const now = Date.now();
      if (!enabled.current || busy || last === undefined || !closeSnapshotDue(last, now)) return;
      busy = true;
      last = now;
      native
        .snapshot('on-close')
        .catch(() => {}) // best effort: a failed snapshot must never get in the way
        .finally(() => {
          busy = false;
        });
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') take();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', take);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', take);
    };
  }, [native]);
}
