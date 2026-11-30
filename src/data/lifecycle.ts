import { fail } from './errors';
import type { BadgeTone, ChipStatus, StatusBadge } from './types';

/**
 * The chip lifecycle. Every status change is one of these transitions and is written to
 * chip_events, which is what rework counts, fail-event Paretos and the timeline read.
 */
export const TRANSITIONS = {
  expect: { from: [null], to: 'expected', reason: 'none' },
  accept: { from: [null, 'expected'], to: 'waiting_mount', reason: 'none' },
  reject: { from: [null, 'expected'], to: 'rejected', reason: 'required' },
  mount: { from: ['waiting_mount'], to: 'on_fixture', reason: 'none' },
  /** Off the fixture early (reached the square); waits for Final inspection. */
  stand_by: { from: ['on_fixture'], to: 'final', reason: 'none' },
  /** Off the fixture because the run is done (polish complete, unmount). */
  unmount: { from: ['on_fixture'], to: 'final', reason: 'none' },
  remove_rework: { from: ['on_fixture'], to: 'waiting_mount', reason: 'required' },
  remove_fail: { from: ['on_fixture'], to: 'fail', reason: 'required' },
  final_pass: { from: ['final'], to: 'check_out', reason: 'none' },
  final_pass_check_out: { from: ['final'], to: 'checked_out', reason: 'none' },
  final_rework: { from: ['final'], to: 'waiting_mount', reason: 'optional' },
  final_fail: { from: ['final'], to: 'fail', reason: 'optional' },
  check_out: { from: ['check_out'], to: 'checked_out', reason: 'none' },
} as const satisfies Record<string, { from: readonly (ChipStatus | null)[]; to: ChipStatus; reason: 'none' | 'optional' | 'required' }>;

export type TransitionName = keyof typeof TRANSITIONS;

export const REWORK_EVENTS: TransitionName[] = ['remove_rework', 'final_rework'];
export const FAIL_EVENTS: TransitionName[] = ['remove_rework', 'final_rework', 'remove_fail', 'final_fail'];

/** Checks a transition and returns the next status. Throws when it is not allowed. */
export function transition(from: ChipStatus | null, name: TransitionName, reasonKey?: string | null): ChipStatus {
  const t = TRANSITIONS[name];
  if (!(t.from as readonly (ChipStatus | null)[]).includes(from)) {
    fail('invalid_transition', `can't ${name.replace(/_/g, ' ')} a chip that is ${from ? statusWords(from) : 'new'}`);
  }
  if (t.reason === 'required' && !reasonKey) fail('reason_required', 'pick a reason first');
  if (t.reason === 'none' && reasonKey) fail('invalid_input', `${name} takes no reason`);
  return t.to;
}

function statusWords(s: ChipStatus): string {
  return s.replace(/_/g, ' ');
}

/** Status groups used by the Chips filter. */
export const IN_PROGRESS: ChipStatus[] = ['expected', 'waiting_mount', 'on_fixture', 'final', 'check_out'];

export function badgeOf(status: ChipStatus, reworkCount: number): StatusBadge {
  if (status === 'waiting_mount' && reworkCount > 0) return { label: 'REWORK ×' + reworkCount, tone: 'rework' };
  const map: Record<ChipStatus, [string, BadgeTone]> = {
    expected: ['EXPECTED', 'wait'],
    waiting_mount: ['WAITING', 'run'],
    on_fixture: ['IN PROGRESS', 'run'],
    final: ['FINAL', 'run'],
    check_out: ['CHECK-OUT', 'wait'],
    checked_out: ['CHECKED OUT', 'pass'],
    fail: ['FAIL', 'fail'],
    rejected: ['REJECTED', 'fail'],
  };
  const [label, tone] = map[status];
  return { label, tone };
}
