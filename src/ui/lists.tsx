import type { ReactNode } from 'react';
import { MuText } from './Mu';

const text = (n: ReactNode) => (typeof n === 'string' ? <MuText>{n}</MuText> : n);

export interface RowProps {
  title: ReactNode;
  sub?: ReactNode;
  /** Left slot, e.g. <CountLead n={5} unit="CHIPS" />. */
  lead?: ReactNode;
  /** Right side before the arrow: a <Badge>, or a number shown as an amber count. */
  right?: ReactNode;
  count?: number;
  /** Tappable rows render as buttons with an arrow. */
  onClick?: () => void;
  /** Faded (a step with 0 chips). */
  zero?: boolean;
  /** Just added: slides down with a cyan tint. */
  isNew?: boolean;
  /** Accessible name for the whole row (e.g. "Check-In: 5 chips waiting"). */
  label?: string;
}

/** List row: title/subtitle, optional lead, count or badge, arrow when tappable. */
export function Row({ title, sub, lead, right, count, onClick, zero, isNew, label }: RowProps) {
  const cls = ['row', zero ? 'zero' : '', isNew ? 'new' : ''].join(' ').trim();
  const inner = (
    <>
      {lead}
      <div className="grow">
        <div className="t">{text(title)}</div>
        {sub != null && <div className="s">{text(sub)}</div>}
      </div>
      {right}
      {count != null && <span className="cnt">{count}</span>}
      {onClick && (
        <span className="go" aria-hidden="true">
          →
        </span>
      )}
    </>
  );
  return onClick ? (
    <button type="button" className={cls} onClick={onClick} aria-label={label}>
      {inner}
    </button>
  ) : (
    <div className={cls} aria-label={label}>
      {inner}
    </div>
  );
}

/** Big amber number with a small unit under it, leading a row (Home "Waiting for you"). */
export function CountLead({ n, unit }: { n: number; unit: string }) {
  return (
    <span className="lead">
      <b>{n}</b>
      <small>{unit}</small>
    </span>
  );
}

/** Key–value line. Values come from data; pass formatNum(...) output so blanks show "—". */
export function KV({ k, v }: { k: ReactNode; v: ReactNode }) {
  return (
    <div className="kv">
      <span>{text(k)}</span>
      <span>{text(v)}</span>
    </div>
  );
}
