import { Dialog } from '@base-ui/react/dialog';
import { useRef, useState } from 'react';
import { Button } from '../ui';
import './who.css';

/**
 * "Still <name>?" before the first save of the day on a shared laptop. The save waits behind it, so
 * nothing typed is lost. It closes only by an answer: Yes (Enter) or Switch (opens Who's logging?).
 */
export function StillYou({ name, onYes, onSwitch }: { name: string; onYes: () => Promise<void>; onSwitch: () => void }) {
  const yes = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState<string | null>(null);
  const confirm = () => onYes().catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  return (
    <Dialog.Root open>
      <Dialog.Portal>
        <Dialog.Backdrop className="who-scrim" />
        <Dialog.Popup className="who still" initialFocus={yes} data-picker="still">
          <div className="who-h">
            <Dialog.Title className="who-t">Still {name}?</Dialog.Title>
            <span className="tag">FIRST SAVE TODAY</span>
          </div>
          <Dialog.Description className="who-sub">Your save waits until you answer. Nothing you typed is lost.</Dialog.Description>
          {error && <p className="who-err">{error}</p>}
          <div className="who-f">
            <Button variant="secondary" onClick={onSwitch}>
              SWITCH
            </Button>
            <button ref={yes} type="button" className="btn who-go" onClick={() => void confirm()}>
              <span>YES, IT&apos;S ME</span>
              <span className="kbd">ENTER</span>
            </button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
