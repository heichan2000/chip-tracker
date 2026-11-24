import { describe, expect, it } from 'vitest';
import { badgeOf, transition } from './lifecycle';

describe('chip lifecycle', () => {
  it('walks the route: expected → waiting → on fixture → final → check-out → checked out', () => {
    let s = transition('expected', 'accept');
    expect(s).toBe('waiting_mount');
    s = transition(s, 'mount');
    s = transition(s, 'stand_by');
    expect(s).toBe('final');
    s = transition(s, 'final_pass');
    expect(s).toBe('check_out');
    expect(transition(s, 'check_out')).toBe('checked_out');
  });

  it('rework goes back to waiting to mount', () => {
    expect(transition('on_fixture', 'remove_rework', 'skew')).toBe('waiting_mount');
    expect(transition('final', 'final_rework')).toBe('waiting_mount');
  });

  it('rejects at check-in only with a reason', () => {
    expect(() => transition('expected', 'reject')).toThrow(/reason/);
    expect(transition('expected', 'reject', 'crack')).toBe('rejected');
  });

  it('refuses transitions the route does not allow', () => {
    expect(() => transition('checked_out', 'mount')).toThrow(/can't mount/);
    expect(() => transition('waiting_mount', 'final_pass')).toThrow();
    expect(() => transition('fail', 'remove_rework', 'x')).toThrow();
  });

  it('labels rework chips waiting to mount with the count', () => {
    expect(badgeOf('waiting_mount', 2)).toEqual({ label: 'REWORK ×2', tone: 'rework' });
    expect(badgeOf('on_fixture', 0).label).toBe('IN PROGRESS');
  });
});
