import { useEffect, useId, useState, type ReactNode } from 'react';
import { parseNum } from './format';
import { MuText } from './Mu';

/** Toggle chip. `on` = cyan (or fail colour with `ng`), `off` = faded/unavailable. */
export function Chip({ on, off, ng, onClick, children, label }: { on?: boolean; off?: boolean; ng?: boolean; onClick?: () => void; children: ReactNode; label?: string }) {
  const cls = ['chip', on ? 'on' : '', off ? 'off' : '', ng ? 'ng' : ''].join(' ').trim();
  return (
    <button type="button" className={cls} aria-pressed={!!on} aria-label={label} onClick={onClick}>
      {children}
    </button>
  );
}

export interface Option<V extends string> {
  value: V;
  label: ReactNode;
  /** Selected colour: cyan (default) or fail (NG, Fail). */
  tone?: 'fail';
  disabled?: boolean;
}

interface ChoiceProps<V extends string> {
  options: readonly Option<V>[];
  value: V | null;
  onChange: (v: V) => void;
  label?: string;
}

function Choices<V extends string>({ className, options, value, onChange, label }: ChoiceProps<V> & { className: string }) {
  return (
    <div className={className} role="radiogroup" aria-label={label}>
      {options.map((o) => {
        const on = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            className={['chip', on ? 'on' : '', on && o.tone === 'fail' ? 'ng' : '', o.disabled ? 'off' : ''].join(' ').trim()}
            onClick={() => !o.disabled && onChange(o.value)}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Row of equal chips, one selected. 2-5 options; more → <ChipGroup> or <Select>. */
export const Segmented = <V extends string>(p: ChoiceProps<V>) => <Choices className="seg" {...p} />;

/** Wrapping chips, one selected (reasons, tools). */
export const ChipGroup = <V extends string>(p: ChoiceProps<V>) => <Choices className="chips" {...p} />;

export type PassFailValue = 'ok' | 'ng';
const PF: readonly Option<PassFailValue>[] = [
  { value: 'ok', label: 'OK' },
  { value: 'ng', label: 'NG', tone: 'fail' },
];
/** OK / NG pair. NG selected shows the fail colour. null = not checked yet. */
export function PassFail({ value, onChange, label }: { value: PassFailValue | null; onChange: (v: PassFailValue) => void; label?: string }) {
  return <Segmented options={PF} value={value} onChange={onChange} label={label} />;
}

/** Switch row: label on the left, knob on the right. */
export function ToggleRow({ on, onChange, children, sub }: { on: boolean; onChange: (on: boolean) => void; children: ReactNode; sub?: ReactNode }) {
  return (
    <button type="button" role="switch" aria-checked={on} className={on ? 'toggle on' : 'toggle'} onClick={() => onChange(!on)}>
      <span>
        {children}
        {sub != null && <span className="s">{sub}</span>}
      </span>
      <span className="knob" aria-hidden="true" />
    </button>
  );
}

/** Uppercase muted label + control. Pass the control as a render function to get its id. */
export function Field({ label, unit, error, children }: { label: ReactNode; unit?: string; error?: ReactNode; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="field">
      <label className="lb" htmlFor={id}>
        {typeof label === 'string' ? <MuText>{label}</MuText> : label}
        {unit ? (
          <>
            {' ('}
            <MuText>{unit}</MuText>
            {')'}
          </>
        ) : null}
      </label>
      {children(id)}
      {error != null && <span className="err">{error}</span>}
    </div>
  );
}

/** 48px text input. Keeps what the user types; reports every change. */
export function TextInput({ id, value, onChange, placeholder, readOnly }: { id?: string; value: string; onChange?: (v: string) => void; placeholder?: string; readOnly?: boolean }) {
  return <input id={id} className="in" value={value} placeholder={placeholder} readOnly={readOnly} onChange={(e) => onChange?.(e.target.value)} />;
}

/**
 * 48px number input with the decimal keyboard. Keeps the typed text (e.g. "12.") while
 * reporting the parsed number (or null when blank). Out-of-range values are flagged, not clamped.
 */
export function NumberInput({ id, value, onChange, unit, min, max, placeholder }: { id?: string; value: number | null; onChange: (v: number | null) => void; unit?: string; min?: number; max?: number; placeholder?: string }) {
  const [text, setText] = useState(value == null ? '' : String(value));
  useEffect(() => {
    // Follow outside changes, but never fight the user's in-progress text.
    setText((t) => (parseNum(t) === value ? t : value == null ? '' : String(value)));
  }, [value]);
  const n = parseNum(text);
  const invalid = (text.trim() !== '' && n == null) || (n != null && ((min != null && n < min) || (max != null && n > max)));
  const input = (
    <input
      id={id}
      className="in"
      inputMode="decimal"
      value={text}
      placeholder={placeholder}
      aria-invalid={invalid || undefined}
      onChange={(e) => {
        setText(e.target.value);
        onChange(parseNum(e.target.value));
      }}
    />
  );
  return unit ? (
    <div className="unitwrap">
      {input}
      <span className="u mu">{unit}</span>
    </div>
  ) : (
    input
  );
}

/** Native select styled as a 48px input (long choice lists). */
export function Select<V extends string>({ id, options, value, onChange, placeholder }: { id?: string; options: readonly { value: V; label: string; disabled?: boolean }[]; value: V | null; onChange: (v: V) => void; placeholder?: string }) {
  return (
    <select id={id} className="in" value={value ?? ''} onChange={(e) => onChange(e.target.value as V)}>
      {value == null && <option value="">{placeholder ?? '—'}</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value} disabled={o.disabled}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
