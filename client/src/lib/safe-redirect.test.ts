import { describe, expect, it } from 'vitest';
import { safeRedirectTarget } from './safe-redirect';

describe('PLT-7 redirect after sign-in', () => {
  it('PLT-7: follows in-app paths only (no open redirect)', () => {
    expect(safeRedirectTarget('/s/ABCDE23456')).toBe('/s/ABCDE23456');
    expect(safeRedirectTarget('/documents/1?tab=history')).toBe('/documents/1?tab=history');
    for (const outside of [null, '', 'https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)']) {
      expect(safeRedirectTarget(outside)).toBeNull();
    }
  });
});
