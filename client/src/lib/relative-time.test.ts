import { describe, expect, it } from 'vitest';
import { formatDueRelative, formatRelative } from './relative-time';

const NOW = new Date('2026-07-15T12:00:00.000Z');

describe('relative-time', () => {
  describe('formatDueRelative', () => {
    it('formats today/tomorrow/future/overdue correctly', () => {
      expect(formatDueRelative('2026-07-15T00:00:00.000Z', NOW)).toBe('due today');
      expect(formatDueRelative('2026-07-16T00:00:00.000Z', NOW)).toBe('due tomorrow');
      expect(formatDueRelative('2026-07-20T00:00:00.000Z', NOW)).toBe('due in 5 days');
      expect(formatDueRelative('2026-07-14T00:00:00.000Z', NOW)).toBe('1 day overdue');
      expect(formatDueRelative('2026-07-10T00:00:00.000Z', NOW)).toBe('5 days overdue');
    });
  });

  describe('formatRelative', () => {
    it('formats today/tomorrow/yesterday/future/past correctly', () => {
      expect(formatRelative('2026-07-15T00:00:00.000Z', NOW)).toBe('today');
      expect(formatRelative('2026-07-16T00:00:00.000Z', NOW)).toBe('tomorrow');
      expect(formatRelative('2026-07-14T00:00:00.000Z', NOW)).toBe('yesterday');
      expect(formatRelative('2026-07-20T00:00:00.000Z', NOW)).toBe('in 5 days');
      expect(formatRelative('2026-07-10T00:00:00.000Z', NOW)).toBe('5 days ago');
    });
  });
});
