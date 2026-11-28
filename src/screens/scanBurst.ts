/**
 * Laptop scanner rule 3 (design/2026-11-24-laptop-v1/README.md): inside a reading field, a burst of
 * keys faster than a person types, ending in Enter or Tab, is a scan. The field gets back the value
 * it had before the burst, and the code goes to the scan handler. A scan never lands in a reading.
 *
 * A USB scanner sends a key every few milliseconds. A person may roll two keys closer than 50 ms, never four in a row.
 */
export const BURST_GAP_MS = 50;
export const BURST_MIN_CHARS = 4;

export interface BurstTracker {
  /** A printable key, with the field's value before it lands. */
  key(char: string, at: number, valueBefore: string): void;
  /** Enter or Tab: the scanned code and the value to restore, or null when a person typed. */
  end(at: number): { code: string; restore: string } | null;
}

export function burstTracker(gapMs = BURST_GAP_MS, minChars = BURST_MIN_CHARS): BurstTracker {
  let code = '';
  let restore = '';
  let last = -Infinity;
  return {
    key(char, at, valueBefore) {
      if (at - last > gapMs) {
        code = '';
        restore = valueBefore;
      }
      code += char;
      last = at;
    },
    end(at) {
      const scan = code.length >= minChars && at - last <= gapMs ? { code, restore } : null;
      code = '';
      last = -Infinity;
      return scan;
    },
  };
}
