import { useEffect, useRef } from 'react';

/**
 * The USB-C scanner types like a keyboard and ends with Enter. When no text field has focus
 * (after tapping a chip or a slot), collect those keys and hand over the code on Enter.
 */
export function useScannerKeys(onCode: (code: string) => void): void {
  const cb = useRef(onCode);
  cb.current = onCode;
  useEffect(() => {
    let buf = '';
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Enter') {
        if (!buf) return;
        e.preventDefault(); // don't also press the focused button
        const code = buf.trim();
        buf = '';
        if (code) cb.current(code);
      } else if (e.key === 'Escape') {
        buf = '';
      } else if (e.key.length === 1) {
        buf += e.key;
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
}
