import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { freshAdapter } from '../data/test-helpers';
import { startExcelAuto } from './excelAuto';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => {
  vi.useRealTimers();
});

/** An app with a clock the test moves, and a workbook writer that counts its saves. */
async function app() {
  const { adapter, native, setNow } = await freshAdapter();
  let saves = 0;
  let now = new Date();
  native.saveWorkbook = async () => {
    saves++;
  };
  const clock = (local: string) => {
    now = new Date(`2026-12-${local}:00`);
    setNow(now.toISOString());
  };
  clock('01T09:00');
  await adapter.setExcelSave({ auto: true });
  return {
    clock,
    saves: () => saves,
    start: () => startExcelAuto(adapter, () => now),
    /** One minute of timer time, then whatever it started. */
    minute: async () => {
      await vi.advanceTimersByTimeAsync(60_000);
      await adapter.excelSave();
      await vi.advanceTimersByTimeAsync(0);
    },
  };
}

it('saves once when the set time passes while the app is open, and again the next day', async () => {
  const L = await app();
  const stop = L.start();
  L.clock('01T16:50');
  await L.minute();
  expect(L.saves()).toBe(0);
  L.clock('01T17:00');
  await L.minute();
  await L.minute();
  expect(L.saves()).toBe(1);
  L.clock('02T17:30'); // asleep through 5:00 PM
  await L.minute();
  await L.minute();
  expect(L.saves()).toBe(2);
  stop();
  L.clock('03T18:00');
  await L.minute();
  await L.minute();
  expect(L.saves()).toBe(2);
});

it('checks as soon as the app opens, so a missed save runs then', async () => {
  const L = await app();
  L.clock('02T08:00');
  const stop = L.start();
  for (let i = 0; i < 100 && !L.saves(); i++) await vi.advanceTimersByTimeAsync(1);
  expect(L.saves()).toBe(1);
  stop();
});
