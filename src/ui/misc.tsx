import type { CSSProperties, ReactNode } from 'react';

/** Callout. amber = advice (film switch), cyan = instruction. */
export function Hint({ tone = 'amber', children }: { tone?: 'amber' | 'cyan'; children: ReactNode }) {
  return (
    <div className={tone === 'cyan' ? 'hint c' : 'hint'}>
      <span aria-hidden="true">▸</span>
      <span>{children}</span>
    </div>
  );
}

/**
 * Striped photo placeholder. With onClick it is a button (e.g. "+ PHOTO" that opens the camera);
 * with src it shows the photo.
 */
export function Photo({ label, src, onClick, className }: { label?: ReactNode; src?: string; onClick?: () => void; className?: string }) {
  const style: CSSProperties = { ...(src ? { backgroundImage: `url("${src}")`, backgroundSize: 'cover', backgroundPosition: 'center' } : {}) };
  return onClick ? (
    <button type="button" className={['photo', className ?? ''].join(' ').trim()} style={style} onClick={onClick}>
      {label}
    </button>
  ) : (
    <div className={['photo', className ?? ''].join(' ').trim()} style={style}>
      {label}
    </div>
  );
}

/** Toast at the bottom. `low` when no tab bar is showing. The shell owns one; call useToast() to show it. */
export function Toast({ message, low }: { message: string; low?: boolean }) {
  return (
    <div className={low ? 'toast low' : 'toast'} role="status">
      {message}
    </div>
  );
}
