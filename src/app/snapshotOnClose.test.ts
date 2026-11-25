import { describe, expect, it } from 'vitest';
import { closeSnapshotDue } from './snapshotOnClose';

describe('snapshot on close', () => {
  const t0 = Date.parse('2026-11-25T08:00:00Z');
  const min = 60_000;

  it('is due with no snapshot yet', () => {
    expect(closeSnapshotDue(null, t0)).toBe(true);
  });

  it('waits 30 minutes after the newest snapshot', () => {
    expect(closeSnapshotDue(t0, t0 + 29 * min)).toBe(false);
    expect(closeSnapshotDue(t0, t0 + 30 * min)).toBe(true);
    expect(closeSnapshotDue(t0, t0 + 3 * 60 * min)).toBe(true);
  });
});
