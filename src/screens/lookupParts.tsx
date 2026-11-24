import { forwardRef } from 'react';
import type { Nav } from '../app/nav';
import type { ChipId, NextAction, StatusBadge } from '../data';
import './lookup.css';

/** A chip status badge as the data layer labels and tones it (EXPECTED · … · REWORK ×n · FAIL · REJECTED). */
export function ChipBadge({ badge }: { badge: StatusBadge }) {
  return <span className={`res ${badge.tone}`}>{badge.label}</span>;
}

/** The `?demo=1` sample dataset is loaded (shows the SAMPLE DATA tag, as in the design). */
export const isDemo = () => typeof location !== 'undefined' && new URLSearchParams(location.search).has('demo');

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const pad = (n: number) => String(n).padStart(2, '0');
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

/** "TODAY 07:48", "YESTERDAY 16:02", "NOV 21 08:05" (year added when it isn't this year). Local time. */
export function formatWhen(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (dayKey(d) === dayKey(now)) return `TODAY ${hm}`;
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (dayKey(d) === dayKey(y)) return `YESTERDAY ${hm}`;
  const year = d.getFullYear() === now.getFullYear() ? '' : ` ${d.getFullYear()}`;
  return `${MONTHS[d.getMonth()]} ${d.getDate()}${year} ${hm}`;
}

/**
 * Opens the screen for a chip's next step. `how` = 'replace' from Scan, so Back skips the scanner.
 * Check-out is a write, not a screen: callers run it inline with adapter.checkOut.
 */
export function openNext(nav: Nav, how: 'push' | 'replace', a: NextAction, chip: { chipId: ChipId; chipCode: string }): void {
  const go = nav[how];
  switch (a.kind) {
    case 'check_in':
      return go('CheckIn', { code: chip.chipCode });
    case 'mount':
      return go('Mount', { chipId: chip.chipId });
    case 'open_run':
      return go('FixtureRun', { runId: a.runId, slot: a.slot });
    case 'final':
    case 'check_out':
      return go('FinalInspection', { chipId: chip.chipId });
    case 'history':
      return go('ChipDetail', { chipId: chip.chipId });
  }
}

/**
 * 48px barcode field. A USB-C scanner types like a keyboard and ends with Enter, so Enter submits.
 * No autocorrect or capitalisation, so scanned codes arrive exactly as printed.
 */
export const BarcodeInput = forwardRef<HTMLInputElement, {
  id?: string;
  value: string;
  onChange: (v: string) => void;
  onEnter: (v: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  label?: string;
}>(function BarcodeInput({ id, value, onChange, onEnter, placeholder, autoFocus, label }, ref) {
  return (
    <input
      ref={ref}
      id={id}
      className="in"
      value={value}
      placeholder={placeholder}
      aria-label={label}
      autoFocus={autoFocus}
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="off"
      spellCheck={false}
      enterKeyHint="search"
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          onEnter(e.currentTarget.value);
        }
      }}
    />
  );
});
