import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';
import { useNav } from '../app/nav';
import type { ChoiceListId, ChoiceOption, DataAdapter } from '../data';
import { IconButton, MuText } from '../ui';

const NOT_TEXT = new Set(['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit']);
/** A key pressed here types text, so screen shortcuts leave it alone. */
export const isTextEntry = (el: EventTarget | null): boolean =>
  el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el instanceof HTMLInputElement && !NOT_TEXT.has(el.type)) || (el instanceof HTMLElement && el.isContentEditable);

const text = (n: ReactNode) => (typeof n === 'string' ? <MuText>{n}</MuText> : n);

/** Laptop screen title bar: breadcrumb, back, title, subtitle, actions on the right. */
export function LaptopBar({ crumb, title, sub, back, actions }: { crumb?: string[]; title: ReactNode; sub?: ReactNode; back?: boolean; actions?: ReactNode }) {
  const nav = useNav();
  return (
    <header className="lt-bar">
      {back && <IconButton icon="back" label="Back" onClick={nav.back} />}
      <div className="tt">
        {crumb && crumb.length > 0 && (
          <div className="crumb">
            {crumb.map((c, i) => (
              <span key={i}>
                {i > 0 && ' › '}
                {i === crumb.length - 1 ? <b>{c}</b> : c}
              </span>
            ))}
          </div>
        )}
        <h1>{text(title)}</h1>
        {sub != null && <div className="sub">{text(sub)}</div>}
      </div>
      {actions != null && <div className="acts">{actions}</div>}
    </header>
  );
}

/**
 * The reason box (Jin, 2026-11-28): type to filter the reasons used before, or keep new words as typed.
 * Saving turns the text into an item of the list with addChoiceItem, so the same words count together.
 */
export function ReasonBox({ label, value, onChange, options, inputRef, onEnter, autoFocus, placeholder = 'Type or pick a reason' }: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: readonly ChoiceOption[];
  inputRef?: RefObject<HTMLInputElement | null>;
  onEnter?: () => void;
  /** Takes the cursor as it appears, so a key typed right after picking Reject or Fail is not lost. */
  autoFocus?: boolean;
  placeholder?: string;
}) {
  const id = useId();
  return (
    <div className="pop">
      <label className="lb" htmlFor={id}>
        {label} · type or pick
      </label>
      <input
        id={id}
        ref={inputRef}
        autoFocus={autoFocus}
        className="in"
        list={`${id}-used`}
        autoComplete="off"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.ctrlKey && onEnter) {
            e.preventDefault();
            onEnter();
          }
        }}
      />
      <datalist id={`${id}-used`}>
        {options.map((r) => (
          <option key={r.key} value={r.label} />
        ))}
      </datalist>
    </div>
  );
}

/** Ctrl+Enter anywhere on the screen presses the save button in the `data-save` wrapper inside `scope`, sweep and all, as a click would. */
export function useCtrlEnterSaves(scope: RefObject<HTMLElement | null>): void {
  const latest = useRef(scope);
  latest.current = scope;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = latest.current.current;
      if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || !el || document.querySelector('[data-picker]')) return;
      // Only the topmost layer saves: a sheet or side panel over this screen takes Ctrl+Enter itself.
      const over = document.querySelector('.sheet') ?? document.querySelector('.lt-drawer');
      if (over && !over.contains(el)) return;
      const button = el.querySelector<HTMLButtonElement>('[data-save] button');
      if (!button || button.disabled) return;
      e.preventDefault();
      button.click();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
}

/** Resolves a typed reason to a list item key, adding it to the list when it is new. */
export async function reasonKeyFor(adapter: Pick<DataAdapter, 'addChoiceItem'>, listId: ChoiceListId | null, typed: string, what: string): Promise<string> {
  const words = typed.trim();
  if (!words) throw new Error(`Type the ${what} reason.`);
  if (!listId) throw new Error(`This setup has no ${what} reason list. Add one in Setup.`);
  return adapter.addChoiceItem(listId, words);
}
