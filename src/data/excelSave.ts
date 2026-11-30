/**
 * The Excel file this laptop keeps (Jin, 2026-11-29). Kept in app_meta under `excel.*`: a setting of this
 * device, never in a sync file.
 */
export interface ExcelSave {
  /** Save at the end of the day. */
  auto: boolean;
  /** The local time of the end-of-day save, HH:MM. */
  at: string;
  /** When `auto` was last turned on: times before it are never due. */
  autoSince: string | null;
  /** The last good save, by hand or automatic. */
  savedAt: string | null;
  /** The last save, if it failed. The file still holds the last good save. */
  error: { at: string; message: string } | null;
}

export const EXCEL_DEFAULT_AT = '17:00';
/** A failed end-of-day save (the file is open in Excel) is tried again this often. */
export const EXCEL_RETRY_MS = 5 * 60_000;

export const isClockTime = (s: string): boolean => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

/** The latest local `at` that is not after `now`: today's, or yesterday's before that time. */
function lastScheduled(at: string, now: Date): number {
  const [h, m] = at.split(':').map(Number) as [number, number];
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m);
  if (d > now) d.setDate(d.getDate() - 1);
  return d.getTime();
}

/**
 * The end-of-day save is due when its latest set time is after the last good save and after it was turned on.
 * There is no "ran today" flag: a missed or failed save stays due until one succeeds. A time later than `now`
 * came from a clock that was ahead, so it doesn't count.
 */
export function isExcelDue(s: ExcelSave, now: Date): boolean {
  if (!s.auto) return false;
  const past = (iso: string | null): number => {
    const t = iso === null ? NaN : Date.parse(iso);
    return t <= now.getTime() ? t : -Infinity;
  };
  const scheduled = lastScheduled(s.at, now);
  if (scheduled <= past(s.savedAt) || scheduled < past(s.autoSince)) return false;
  return now.getTime() - past(s.error?.at ?? null) >= EXCEL_RETRY_MS;
}
