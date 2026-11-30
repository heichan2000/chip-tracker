/** Shown for any value that was never entered. Never substitute a default. */
export const BLANK = '—';

export function formatNum(value: number | null | undefined, decimals: number): string {
  if (value == null || !Number.isFinite(value)) return BLANK;
  const s = value.toFixed(decimals);
  return /^-0(\.0+)?$/.test(s) ? s.slice(1) : s;
}

/** µm readings always show one decimal. */
export const formatUm = (value: number | null | undefined): string => formatNum(value, 1);

/** Material removed in µm: a removal shows as −26.0, a gain (the reading went up) as +244.3. */
export function formatRemoval(value: number | null | undefined): string {
  const s = formatUm(value == null ? value : Math.abs(value));
  if (value == null || s === BLANK || s === formatUm(0)) return s;
  return (value > 0 ? '−' : '+') + s;
}

/** Text from an input or keypad to a number; blank or junk is null. Accepts a decimal comma. */
export function parseNum(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (t === '' || !/^-?\d*\.?\d*$/.test(t) || t === '.' || t === '-') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export type KeypadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '.' | 'del';

/** Applies one keypad press to the entry text. Pure, so screens can keep the entry as a string. */
export function keypadInput(entry: string, key: KeypadKey, opts: { decimals?: number; maxLength?: number } = {}): string {
  const decimals = opts.decimals ?? 1;
  const maxLength = opts.maxLength ?? 6;
  if (key === 'del') return entry.slice(0, -1);
  if (entry.length >= maxLength) return entry;
  const dot = entry.indexOf('.');
  if (key === '.') {
    if (dot >= 0 || decimals === 0) return entry;
    return entry === '' ? '0.' : entry + '.';
  }
  if (dot >= 0 && entry.length - dot - 1 >= decimals) return entry;
  if (entry === '0') return key;
  return entry + key;
}
