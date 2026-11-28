import { useEffect, useState } from 'react';

/**
 * The laptop layout (design/2026-11-24-laptop-v1) from the --laptop-min-w token up; narrower stays the
 * phone layout. Chosen by viewport, not platform, so one app and one adapter serve both and a plain
 * browser shows either (rule 7). The Windows window opens wider than the token.
 */
function laptopQuery(): string {
  const w = typeof document === 'undefined' ? '' : getComputedStyle(document.documentElement).getPropertyValue('--laptop-min-w').trim();
  return `(min-width: ${w || '1024px'})`;
}

export function useIsLaptop(): boolean {
  const [on, setOn] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(laptopQuery()).matches);
  useEffect(() => {
    const m = matchMedia(laptopQuery());
    const sync = () => setOn(m.matches);
    sync();
    m.addEventListener('change', sync);
    return () => m.removeEventListener('change', sync);
  }, []);
  return on;
}
