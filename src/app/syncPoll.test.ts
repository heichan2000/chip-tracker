import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { world } from '../data/sync/world';
import { startSyncPoll } from './syncPoll';

describe('the sync poll (design section 4: every 30 s in front, every 2 min behind other windows)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('syncs every 30 s while the window is in front and every 2 min behind; stop ends it', async () => {
    let calls = 0;
    let front = true;
    const stop = startSyncPoll(async () => void calls++, () => front);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(calls).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toBe(1);
    front = false;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls).toBe(2); // the wait after this run is 2 min
    await vi.advanceTimersByTimeAsync(119_999);
    expect(calls).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toBe(3);
    stop();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(calls).toBe(3);
  });

  it('a failed sync does not stop the poll', async () => {
    let calls = 0;
    const stop = startSyncPoll(async () => {
      calls++;
      throw new Error('Box is slow');
    }, () => true);
    await vi.advanceTimersByTimeAsync(90_000);
    expect(calls).toBe(3);
    stop();
  });

  it("drives a laptop's Sync now: its rows reach the picked folder without anyone pressing it", async () => {
    vi.useRealTimers();
    const w = world();
    const A = await w.device('DESK-1');
    await A.a.createChipTypeFromTemplate('lpdn2');
    expect(w.folder.files.size).toBe(0);
    vi.useFakeTimers();
    const stop = startSyncPoll(() => A.a.syncNow(), () => true);
    await vi.advanceTimersByTimeAsync(30_000);
    stop();
    vi.useRealTimers();
    for (let i = 0; i < 100 && !w.folder.files.size; i++) await new Promise((r) => setTimeout(r, 10));
    expect([...w.folder.files.keys()].some((p) => p.startsWith(`devices/${A.id}/`))).toBe(true);
  });
});
