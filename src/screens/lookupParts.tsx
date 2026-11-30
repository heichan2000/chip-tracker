import { forwardRef } from 'react';
import { useApp } from '../app/AppContext';
import type { Nav } from '../app/nav';
import type { ChipId, NextAction, StatusBadge } from '../data';
import { Field, IconButton, useToast } from '../ui';
import { isScanEnd } from './useScannerKeys';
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

/** The local calendar day as yyyy-mm-dd (an export made at 00:30 is named for that day, not UTC's). */
export const localDay = (d = new Date()): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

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
 * 48px barcode field. A USB-C scanner types like a keyboard and ends with Enter (or Tab), so both submit.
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
  /** Select the text on focus, so the next scan replaces it. */
  selectOnFocus?: boolean;
}>(function BarcodeInput({ id, value, onChange, onEnter, placeholder, autoFocus, label, selectOnFocus }, ref) {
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
      onFocus={selectOnFocus ? (e) => e.currentTarget.select() : undefined}
      onKeyDown={(e) => {
        if (isScanEnd(e) && (e.key === 'Enter' || e.currentTarget.value.trim())) {
          e.preventDefault();
          onEnter(e.currentTarget.value);
        }
      }}
    />
  );
});

/** Opens the camera scanner; a code goes to `onCode`, a failure (or no camera) to a toast. */
export function useCameraScan(onCode: (code: string) => void): () => Promise<void> {
  const { native } = useApp();
  const toast = useToast();
  return async () => {
    try {
      const code = (await native.scanBarcode())?.trim();
      if (code) onCode(code);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };
}

/**
 * "Chip barcode" field with the camera scan button beside it. A camera scan fills the field and
 * submits, exactly like a USB scan ending in Enter.
 */
export const ChipCodeField = forwardRef<HTMLInputElement, { value: string; onChange: (v: string) => void; onEnter: (v: string) => void; autoFocus?: boolean }>(function ChipCodeField(
  { value, onChange, onEnter, autoFocus },
  ref,
) {
  const camera = useCameraScan((code) => {
    onChange(code);
    onEnter(code);
  });
  return (
    <Field label="Chip barcode">
      {(id) => (
        <div className="withbtn">
          <BarcodeInput ref={ref} id={id} value={value} onChange={onChange} onEnter={onEnter} placeholder="Scan or type chip ID" autoFocus={autoFocus} selectOnFocus />
          <IconButton icon="scan" label="Scan chip with camera" large onClick={() => void camera()} />
        </div>
      )}
    </Field>
  );
});
