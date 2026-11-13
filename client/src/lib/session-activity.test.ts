import { describe, expect, it } from 'vitest';
import { evaluateIdle } from './session-activity';

const MIN = 60_000;

// PLT-1 (SPEC.md §5.3 "shorter on shared devices" + §7.3 "session persists on registered devices").
describe('PLT-1 idle-session policy', () => {
  it('PLT-1: a normal session stays active until its idle-logout limit, then logs out', () => {
    const policy = { remembered: false, idleLogoutMinutes: 15, idleLockMinutes: 5 };
    expect(evaluateIdle(policy, 0, 14 * MIN)).toBe('active');
    expect(evaluateIdle(policy, 0, 15 * MIN)).toBe('logout');
  });

  it('PLT-1: a remembered (shop-floor) device locks after the shorter limit instead of logging out', () => {
    const policy = { remembered: true, idleLogoutMinutes: 15, idleLockMinutes: 5 };
    expect(evaluateIdle(policy, 0, 4 * MIN)).toBe('active');
    expect(evaluateIdle(policy, 0, 5 * MIN)).toBe('lock');
    expect(evaluateIdle(policy, 0, 60 * MIN)).toBe('lock');
  });
});
