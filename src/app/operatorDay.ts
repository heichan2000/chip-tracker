import type { OperatorsView } from '../data';

const pad = (n: number) => String(n).padStart(2, '0');
/** The local calendar day of an instant: "2026-11-28". */
export const localDay = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/**
 * A shared Windows login keeps yesterday's pick, and the pick stamps every write. So the first write of
 * each local day waits for "Still <name>?". No pick asks nothing here: Who's logging? is already on show.
 */
export function needsConfirm(view: Pick<OperatorsView, 'current' | 'confirmedAt'>, now: Date): boolean {
  if (!view.current) return false;
  return view.confirmedAt == null || localDay(new Date(view.confirmedAt)) !== localDay(now);
}
