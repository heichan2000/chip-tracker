import type { SyncStatus } from '../data';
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

/**
 * The top bar's one line (board 13): amber while a card is open or the laptop needs attention, cyan with the
 * last merge when all is well, grey when this device has no shared folder (every installed app).
 */
export function syncLine(s: SyncStatus | null, browser: boolean): { text: string; tone: 'att' | 'ok' | 'off' } {
  if (!s) return { text: browser ? 'Data in memory · lost on reload' : 'Sync …', tone: 'off' };
  const att = [s.cards ? plural(s.cards, 'sync card') : null, s.held.length ? 'update needed' : null, s.folder === 'missing' ? 'Shared folder not found' : null].filter((x): x is string => !!x);
  if (att.length) return { text: att.join(' · '), tone: 'att' };
  if (s.folder === 'none') return { text: browser ? 'Data in memory · sync off' : 'Sync off · phone files only', tone: 'off' };
  const last = s.lastMergeAt ?? s.lastPublishAt;
  return { text: last ? `Synced · ${when(last)}` : 'Shared folder found', tone: 'ok' };
}
