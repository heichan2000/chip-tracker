import { Dialog } from '@base-ui/react/dialog';
import type { ReactNode } from 'react';
import { useBackLayer, useUiEnv } from './context';
import { MuText } from './Mu';

export interface SheetFrameProps {
  title: ReactNode;
  sub?: ReactNode;
  /** Scrim tap, ✕, Escape and Android Back all end here. Usually nav.closeSheet. */
  onClose: () => void;
  /** Footer actions, e.g. <Button variant="secondary">CANCEL</Button><Button>REMOVE · REWORK</Button>. */
  footer?: ReactNode;
  children?: ReactNode;
}

/**
 * Bottom sheet over a scrim: grab bar, header with ✕, scrolling body, footer.
 * Base UI Dialog handles focus trap, Escape and outside press. Rendered while open;
 * the nav model decides when (nav.openSheet / nav.closeSheet).
 */
export function Sheet({ title, sub, onClose, footer, children }: SheetFrameProps) {
  const { portal } = useUiEnv();
  useBackLayer(onClose);
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal container={portal}>
        <Dialog.Backdrop className="scrim" />
        <Dialog.Popup className="sheet">
          <div className="grab" aria-hidden="true" />
          <div className="sh">
            <div className="tt">
              <Dialog.Title>{typeof title === 'string' ? <MuText>{title}</MuText> : title}</Dialog.Title>
              {sub != null && <Dialog.Description className="sub">{typeof sub === 'string' ? <MuText>{sub}</MuText> : sub}</Dialog.Description>}
            </div>
            <Dialog.Close className="ib" aria-label="Close">
              ✕
            </Dialog.Close>
          </div>
          <div className="sb">{children}</div>
          {footer != null && <div className="sf">{footer}</div>}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
