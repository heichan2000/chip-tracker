import { useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { useHaptic, useMotion, useToast } from './context';

type Variant = 'primary' | 'ghost' | 'secondary';
const CLASS: Record<Variant, string> = { primary: 'btn', ghost: 'ghost', secondary: 'sec' };

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** primary = amber parallelogram (one per screen); ghost = dashed amber (add/create); secondary = outlined (neutral). */
  variant?: Variant;
  /** Full-width 56px primary. */
  full?: boolean;
  /** Greyed primary for a not-ready action that still explains itself on tap. */
  dim?: boolean;
}

export function Button({ variant = 'primary', full, dim, className, children, type = 'button', ...rest }: ButtonProps) {
  const cls = [CLASS[variant], full ? 'full' : '', dim ? 'dim' : '', className ?? ''].join(' ').trim();
  return (
    <button type={type} className={cls} {...rest}>
      {variant === 'primary' ? <span>{children}</span> : children}
    </button>
  );
}

/** Reads a duration token (e.g. --dur-save: 550ms) so JS timing follows tokens.json. */
export function tokenMs(name: string, fallback: number): number {
  if (typeof document === 'undefined') return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const n = parseFloat(v);
  return Number.isFinite(n) ? (v.endsWith('s') && !v.endsWith('ms') ? n * 1000 : n) : fallback;
}

export interface SaveButtonProps {
  children: ReactNode;
  /** The write. Runs at tap time, alongside the 550ms cyan sweep. Throw to cancel. */
  onSave?: () => unknown | Promise<unknown>;
  /** Runs after both the write and the sweep finish: navigate, advance, update. */
  onDone?: () => void;
  /** Default: shows the error in a toast. */
  onError?: (err: unknown) => void;
  disabled?: boolean;
  /** Full width (default) or inline. */
  full?: boolean;
}

/** Primary save: cyan fill sweeps across, then onDone. Ignores taps while saving (no double writes). */
export function SaveButton({ children, onSave, onDone, onError, disabled, full = true }: SaveButtonProps) {
  const motion = useMotion();
  const haptic = useHaptic();
  const toast = useToast();
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);

  const click = async () => {
    if (busy.current || disabled) return;
    busy.current = true;
    setSaving(true);
    const sweep = new Promise((r) => setTimeout(r, motion ? tokenMs('--dur-save', 550) : 0));
    try {
      await Promise.all([onSave?.(), sweep]);
      haptic();
      onDone?.();
    } catch (err) {
      (onError ?? ((e: unknown) => toast(e instanceof Error ? e.message : String(e))))(err);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  const cls = ['btn', full ? 'full' : '', saving ? 'saved' : '', disabled ? 'dim' : ''].join(' ').trim();
  return (
    <button type="button" className={cls} onClick={click} aria-disabled={disabled || undefined} aria-busy={saving || undefined}>
      <span className="fill" aria-hidden="true" />
      <span>{children}</span>
    </button>
  );
}
