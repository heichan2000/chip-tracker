import type { ReactNode } from 'react';
import { MuText } from './Mu';

export interface PanelProps {
  /** Amber uppercase heading. */
  title?: ReactNode;
  /** Muted text on the right of the heading row. */
  right?: ReactNode;
  /** Grey tag on the right of the heading row (e.g. EXAMPLE FIELDS, a count). */
  tag?: ReactNode;
  /** Stagger step 1-5 (50ms each) for the entry slide. */
  delay?: 1 | 2 | 3 | 4 | 5;
  className?: string;
  children?: ReactNode;
}

/** Card with amber corner brackets. */
export function Panel({ title, right, tag, delay, className, children }: PanelProps) {
  const cls = ['panel', delay ? `d${delay}` : '', className ?? ''].join(' ').trim();
  return (
    <section className={cls}>
      {(title != null || right != null || tag != null) && (
        <div className="ph">
          <h2>{typeof title === 'string' ? <MuText>{title}</MuText> : title}</h2>
          {right != null && <span className="rt">{right}</span>}
          {tag != null && <span className="tag">{tag}</span>}
        </div>
      )}
      {children}
    </section>
  );
}

export const Tag = ({ children }: { children: ReactNode }) => <span className="tag">{children}</span>;

/** Muted help text. */
export const Caption = ({ children }: { children: ReactNode }) => <p className="cap">{children}</p>;

/** Dashed divider with a small uppercase label ("Off the route · only for failed chips"). */
export const DividerLabel = ({ children }: { children: ReactNode }) => <div className="divlabel">{children}</div>;
