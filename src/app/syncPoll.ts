/** Front: the window has focus. Behind: another window does (design section 4). */
export const POLL_FRONT_MS = 30_000;
export const POLL_BEHIND_MS = 120_000;

/**
 * Runs `sync` (publish, then read the folder) on a timer: every 30 s while the window is in front, every
 * 2 min behind other windows. A failed run is shown by Sync status, not here; the next one still comes.
 */
export function startSyncPoll(sync: () => Promise<unknown>, front: () => boolean): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    if (!stopped) timer = setTimeout(tick, front() ? POLL_FRONT_MS : POLL_BEHIND_MS);
  };
  const tick = () => {
    sync().catch(() => undefined).finally(schedule);
  };
  schedule();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
