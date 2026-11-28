import type { ReactNode } from 'react';
import { useScreenChrome } from './context';
import { Icon, type IconName } from './Icon';
import { MuText } from './Mu';

const text = (n: ReactNode) => (typeof n === 'string' ? <MuText>{n}</MuText> : n);

export interface ScreenFrameProps {
  title: ReactNode;
  sub?: ReactNode;
  /** Back arrow (true) or ✕ for camera-style tasks ('close'). Uses nav back unless onBack is given. */
  back?: boolean | 'close';
  onBack?: () => void;
  /** Icon buttons on the right of the title bar. */
  actions?: ReactNode;
  /** No rule under the title bar (Scan, Photo). */
  flat?: boolean;
  /** The amber scan line that sweeps down on enter. Default on. */
  sweep?: boolean;
  children?: ReactNode;
}

/** Title bar (64px) + entry sweep. Put a <Body> (or a fixed filter bar, then <Body>) inside. */
export function Screen({ title, sub, back, onBack, actions, flat, sweep = true, children }: ScreenFrameProps) {
  const chrome = useScreenChrome();
  const goBack = onBack ?? chrome.back;
  return (
    <>
      <header className={flat ? 'bar flat' : 'bar'}>
        {back === 'close' ? (
          <IconButton icon="close" label="Close" onClick={goBack} />
        ) : back ? (
          <IconButton icon="back" label="Back" onClick={goBack} />
        ) : null}
        <div className="tt">
          <h1>{text(title)}</h1>
          {sub != null && <div className="sub">{text(sub)}</div>}
        </div>
        {actions}
      </header>
      {sweep && <div className="sweep" aria-hidden="true" />}
      {children}
    </>
  );
}

/**
 * The scroll area. Leaves 104px at the bottom when the tab bar shows, 24px when it doesn't, and
 * room to scroll the last control above the scan FAB when the FAB shows.
 */
export function Body({ children, className }: { children?: ReactNode; className?: string }) {
  const { tabsVisible, fabVisible } = useScreenChrome();
  return <main className={['body', tabsVisible ? '' : 'nt', fabVisible ? 'fab-room' : '', className ?? ''].join(' ').trim()}>{children}</main>;
}

/** 44px square outlined icon button (title bar). `large` makes it 48px to sit beside an input. */
export function IconButton({ icon, label, onClick, large }: { icon: IconName; label: string; onClick?: () => void; large?: boolean }) {
  return (
    <button type="button" className={large ? 'ib lg' : 'ib'} aria-label={label} onClick={onClick}>
      <Icon name={icon} />
    </button>
  );
}
