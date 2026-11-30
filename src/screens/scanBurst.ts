/**
 * Laptop scanner rule 3 (design/2026-11-24-laptop-v1/README.md): inside a reading field, a burst of
 * keys faster than a person types, ending in Enter or Tab, is a scan. The field gets back the value
 * it had before the burst, and the code goes to the scan handler. A scan never lands in a reading.
 *
 * A USB scanner sends a key every few milliseconds and the end key right after. A person leaves 80 ms
 * or more between keys. The burst is the run of fast keys before the end key. A busy machine may stall
 * the scanner, so a slower gap stays inside the burst when fast keys or a letter come before it.
 */
export const BURST_GAP_MS = 50;
export const BURST_PAUSE_MS = 150;
export const BURST_MIN_CHARS = 4;

export interface BurstTracker {
  /** A printable key, with the field's value before it lands. */
  key(char: string, at: number, valueBefore: string): void;
  /** Enter or Tab: the scanned code and the value to restore, or null when a person typed. */
  end(at: number): { code: string; restore: string } | null;
}

interface Key {
  char: string;
  at: number;
  before: string;
}

/** Index of the first key of the fast run that ends the list. */
function burstStart(keys: readonly Key[]): number {
  const gap = (i: number) => keys[i]!.at - keys[i - 1]!.at;
  const fast = (i: number) => i > 0 && gap(i) <= BURST_GAP_MS;
  // Nobody types a letter into a µm reading, so a letter just before the run was sent by the scanner too.
  const scannerChar = (i: number) => !/[0-9.,\-]/.test(keys[i]!.char);
  let i = keys.length - 1;
  while (i > 0) {
    if (fast(i)) i--;
    else if (gap(i) <= BURST_PAUSE_MS && (scannerChar(i - 1) || (fast(i - 1) && fast(i - 2)))) i--; // a stall inside the scan
    else break;
  }
  return i;
}

export function burstTracker(): BurstTracker {
  let keys: Key[] = [];
  return {
    key(char, at, before) {
      const prev = keys[keys.length - 1];
      if (prev && at - prev.at > BURST_PAUSE_MS) keys = [];
      keys.push({ char, at, before });
    },
    end(at) {
      const last = keys[keys.length - 1];
      const run = last && at - last.at <= BURST_PAUSE_MS ? keys.slice(burstStart(keys)) : [];
      keys = [];
      return run.length >= BURST_MIN_CHARS ? { code: run.map((k) => k.char).join(''), restore: run[0]!.before } : null;
    },
  };
}
