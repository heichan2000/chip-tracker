import { describe, expect, it } from 'vitest';
import { burstTracker } from './scanBurst';

const typeAt = (t: ReturnType<typeof burstTracker>, text: string, start: number, gap: number, before = '') => {
  let value = before;
  [...text].forEach((c, i) => {
    t.key(c, start + i * gap, value);
    value += c;
  });
  return start + text.length * gap;
};

describe('scan burst in a reading field', () => {
  it('treats a fast burst ending in Enter as a scan and restores the field', () => {
    const t = burstTracker();
    const endAt = typeAt(t, 'LPDN2-0041', 1000, 5, '41.8');
    expect(t.end(endAt)).toEqual({ code: 'LPDN2-0041', restore: '41.8' });
  });

  it('leaves a reading a person typed alone', () => {
    const t = burstTracker();
    const endAt = typeAt(t, '41.8', 1000, 80);
    expect(t.end(endAt)).toBeNull();
  });

  it('does not count a pause before Enter as part of the burst', () => {
    const t = burstTracker();
    const endAt = typeAt(t, '1234', 1000, 5);
    expect(t.end(endAt + 500)).toBeNull();
  });

  it('starts a new burst after a pause, keeping what the person typed before it', () => {
    const t = burstTracker();
    const mid = typeAt(t, '52', 1000, 120);
    const endAt = typeAt(t, 'ICE-0136', mid + 400, 4, '52');
    expect(t.end(endAt)).toEqual({ code: 'ICE-0136', restore: '52' });
  });

  it('ignores a short fast flick of two or three keys', () => {
    const t = burstTracker();
    const endAt = typeAt(t, '12', 1000, 5);
    expect(t.end(endAt)).toBeNull();
  });
});
