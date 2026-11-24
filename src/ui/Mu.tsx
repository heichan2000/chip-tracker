import { Fragment, type ReactNode } from 'react';

/**
 * µm inside an uppercase label must not be uppercased: CSS turns µ into a capital Mu that reads "MM".
 * <Mu /> renders "µm"; <Mu>µm/s</Mu> renders any unit text the same way.
 */
export function Mu({ children = 'µm' }: { children?: ReactNode }) {
  return <span className="mu">{children}</span>;
}

/** Renders user text (labels from the setup) with every µ-word wrapped in <Mu>. */
export function MuText({ children }: { children: string }) {
  const parts = children.split(/(\S*[µμ]\S*)/);
  if (parts.length === 1) return <>{children}</>;
  return (
    <>
      {parts.map((p, i) => (i % 2 ? <Mu key={i}>{p}</Mu> : <Fragment key={i}>{p}</Fragment>))}
    </>
  );
}
