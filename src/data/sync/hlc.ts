/**
 * The hybrid logical clock (design section 2): one integer per stamp, wall ms × 1000 plus a counter.
 * It only breaks ties between writes that don't link to each other; links carry cause.
 */
export type Hlc = number;

/** Stamps per millisecond. Past K the counter carries into the millisecond part, so it never overflows. */
export const K = 1000;

/** max(wall · K, last + 1): never moves back, safe as a JS number until the year 2255. */
export const nextHlc = (last: Hlc, wallMs: number): Hlc => Math.max(Math.floor(wallMs) * K, last + 1);

export const mergeHlc = (a: Hlc, b: Hlc): Hlc => Math.max(a, b);

export const hlcText = (h: Hlc): string => `${new Date(Math.floor(h / K)).toISOString()}+${String(h % K).padStart(3, '0')}`;
