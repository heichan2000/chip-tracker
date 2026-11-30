import type { ReactNode } from 'react';
import { BLANK, keypadInput, type KeypadKey } from './format';

const KEYS: readonly KeypadKey[] = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'];

/**
 * Numeric keypad for microscope readings (52px keys). Edits `value` as text with
 * keypadInput: one decimal point, `decimals` places (1 for µm), 6 characters max.
 */
export function Keypad({ value, onChange, decimals = 1 }: { value: string; onChange: (next: string) => void; decimals?: number }) {
  return (
    <div className="keypad">
      {KEYS.map((k) => (
        <button
          key={k}
          type="button"
          className={k === 'del' || k === '.' ? 'key alt' : 'key'}
          aria-label={k === 'del' ? 'Delete' : k === '.' ? 'Decimal point' : k}
          onClick={() => onChange(keypadInput(value, k, { decimals }))}
        >
          {k === 'del' ? '⌫' : k}
        </button>
      ))}
    </div>
  );
}

/** Large readout above the keypad: the entry text, then unit and caption. Empty shows "—". */
export function Readout({ value, children }: { value: string; children?: ReactNode }) {
  return (
    <div className="readout" aria-live="polite">
      <span className={value ? 'big' : 'big empty'}>{value || BLANK}</span>
      {children != null && <span className="u">{children}</span>}
    </div>
  );
}
