/** Every status label the design uses (handoff §8), plus slot and Check-In labels. */
export type BadgeStatus =
  | 'EXPECTED'
  | 'WAITING'
  | 'IN PROGRESS'
  | 'FINAL'
  | 'CHECK-OUT'
  | 'CHECKED OUT'
  | 'REWORK'
  | 'FAIL'
  | 'REJECTED'
  | 'STAND BY'
  | 'RUNNING'
  | 'ACCEPTED'
  | 'PASS';

type Tone = 'pass' | 'fail' | 'rework' | 'run' | 'wait';

/** Colour per status, as in the design: cyan = pass/running, orange-red = fail, amber = rework, grey = in the flow, muted = waiting. */
export const BADGE_TONE: Record<BadgeStatus, Tone> = {
  EXPECTED: 'wait',
  WAITING: 'run',
  'IN PROGRESS': 'run',
  FINAL: 'run',
  'CHECK-OUT': 'wait',
  'CHECKED OUT': 'pass',
  REWORK: 'rework',
  FAIL: 'fail',
  REJECTED: 'fail',
  'STAND BY': 'wait',
  RUNNING: 'pass',
  ACCEPTED: 'pass',
  PASS: 'pass',
};

/** Slanted status badge. REWORK takes a count: <Badge status="REWORK" count={2} /> → REWORK ×2. */
export function Badge({ status, count }: { status: BadgeStatus; count?: number }) {
  const text = status === 'REWORK' && count ? `REWORK ×${count}` : status;
  return <span className={`res ${BADGE_TONE[status]}`}>{text}</span>;
}
