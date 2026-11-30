import { Dialog } from '@base-ui/react/dialog';
import { useRef, useState } from 'react';
import { useApp } from '../app/AppContext';
import { initials } from '../app/operator';
import type { Operator, OperatorsView } from '../data';
import { whenText } from './runText';
import './who.css';

const KEYED = 9;
const key = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

/** Who's logging? Pick a name, or type one. design: laptop-v1 board 02. No badges yet, so no badge scan. */
export function WhoIsLogging({ view, onDone }: { view: OperatorsView; onDone: () => void }) {
  const { adapter } = useApp();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const typed = key(text);
  const shown = typed ? view.list.filter((o) => key(o.name).startsWith(typed)) : view.list;
  const exact = typed ? view.list.find((o) => key(o.name) === typed) : undefined;
  const target: Operator | string | null = typed ? (exact ?? shown[0] ?? text.trim()) : (view.current ?? view.list[0] ?? null);
  const targetName = target == null ? null : typeof target === 'string' ? target : target.name;
  const canClose = !!view.current;

  const pick = async (o: Operator | string) => {
    try {
      const id = typeof o === 'string' ? await adapter.addOperator(o) : o.id;
      await adapter.setOperator(id);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const addTyped = () => {
    if (!text.trim()) return input.current?.focus();
    void pick(exact ?? text.trim());
  };

  return (
    <Dialog.Root open onOpenChange={(open) => !open && canClose && onDone()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="who-scrim" />
        <Dialog.Popup className="who" initialFocus={input} data-picker="operator">
          <div className="who-h">
            <Dialog.Title className="who-t">Who&apos;s logging?</Dialog.Title>
            <span className="tag">SHOWN AT START AND ON SWITCH</span>
          </div>
          <Dialog.Description className="who-sub">Every record you save carries your name</Dialog.Description>
          {shown.length > 0 && (
            <div className="who-cards" role="list">
              {shown.slice(0, KEYED).map((o, i) => (
                <button key={o.id} type="button" role="listitem" className={o.id === view.current?.id ? 'who-card on' : 'who-card'} onClick={() => void pick(o)}>
                  <span className="who-ini" aria-hidden="true">
                    {initials(o.name)}
                  </span>
                  <span className="who-k" aria-hidden="true">
                    {i + 1}
                  </span>
                  <b>{o.name}</b>
                  <span className="who-last">{o.lastAt ? whenText(o.lastAt) : 'Not logged yet'}</span>
                </button>
              ))}
            </div>
          )}
          <label className="lb" htmlFor="who-name">
            {view.list.length ? 'Or type a name' : 'Type your name'}
          </label>
          <input
            id="who-name"
            ref={input}
            className="in who-in"
            autoComplete="off"
            placeholder="Name"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (!text && /^[1-9]$/.test(e.key)) {
                const o = shown[Number(e.key) - 1];
                if (o) {
                  e.preventDefault();
                  void pick(o);
                }
              } else if (e.key === 'Enter' && target != null) {
                e.preventDefault();
                void pick(target);
              }
            }}
          />
          {error && <p className="who-err">{error}</p>}
          <div className="who-f">
            <button type="button" className="ghost who-add" onClick={addTyped}>
              + ADD OPERATOR
            </button>
            {shown.length > 1 && <span className="who-hint">Press 1 to {Math.min(shown.length, KEYED)}, or click a name</span>}
            <button type="button" className="btn who-go" disabled={target == null} onClick={() => target != null && void pick(target)}>
              <span>{targetName ? `LOG AS ${targetName.toUpperCase()}` : 'TYPE A NAME'}</span>
              <span className="kbd">ENTER</span>
            </button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
