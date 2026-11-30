import { useEffect, useRef } from 'react';

/** Keys a USB scanner sends after the code. Most end with Enter; some are set to Tab. */
export const isScanEnd = (e: { key: string; shiftKey: boolean }) => e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey);

let screensListening = 0;
/** A screen on show takes scans that arrive with no field focused. Otherwise the laptop scan box takes them. */
export const screenTakesScans = (): boolean => screensListening > 0;

/**
 * The USB-C scanner types like a keyboard and ends with Enter (or Tab). When no text field has
 * focus (the WebView often has none until the first tap), collect those keys, show them as they
 * arrive through `onType`, and hand over the code at the end key.
 */
export function useScannerKeys(onCode: (code: string) => void, onType?: (partial: string) => void): void {
  const cb = useRef({ onCode, onType });
  cb.current = { onCode, onType };
  useEffect(() => {
    let buf = '';
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isScanEnd(e)) {
        if (!buf) return;
        e.preventDefault(); // don't also press the focused button or move focus
        const code = buf.trim();
        buf = '';
        if (code) cb.current.onCode(code);
      } else if (e.key === 'Escape') {
        buf = '';
      } else if (e.key.length === 1) {
        buf += e.key;
        e.preventDefault(); // a space would also press the focused button
        cb.current.onType?.(buf);
      }
    };
    document.addEventListener('keydown', onKey);
    screensListening++;
    return () => {
      document.removeEventListener('keydown', onKey);
      screensListening--;
    };
  }, []);
}
