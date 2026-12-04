import { formatWhen } from '../screens/lookupParts';

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "Today 10:15", "Nov 22 07:40": the boards' wall times. */
export const when = (iso: string | null | undefined, now = new Date()) =>
  iso ? formatWhen(iso, now).replace(/^(TODAY|YESTERDAY)/, (w) => w[0] + w.slice(1).toLowerCase()) : '—';

/** "10:40" */
export const timeOf = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
