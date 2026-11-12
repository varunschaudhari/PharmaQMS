import { beforeEach, describe, expect, it } from 'vitest';
import { loadDashboardPreferences, saveDashboardPreferences } from './dashboard-preferences';

describe('dashboard-preferences', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('defaults to the given order, all visible, when nothing is saved yet', () => {
    expect(loadDashboardPreferences(['a', 'b', 'c'])).toEqual([
      { id: 'a', hidden: false },
      { id: 'b', hidden: false },
      { id: 'c', hidden: false },
    ]);
  });

  it('round-trips a saved order and hidden state', () => {
    saveDashboardPreferences([
      { id: 'b', hidden: true },
      { id: 'a', hidden: false },
      { id: 'c', hidden: false },
    ]);
    expect(loadDashboardPreferences(['a', 'b', 'c'])).toEqual([
      { id: 'b', hidden: true },
      { id: 'a', hidden: false },
      { id: 'c', hidden: false },
    ]);
  });

  it('appends a new widget id (not in the saved preference) at the end, visible', () => {
    saveDashboardPreferences([
      { id: 'a', hidden: false },
      { id: 'b', hidden: true },
    ]);
    expect(loadDashboardPreferences(['a', 'b', 'new-widget'])).toEqual([
      { id: 'a', hidden: false },
      { id: 'b', hidden: true },
      { id: 'new-widget', hidden: false },
    ]);
  });

  it('drops a saved id that no longer exists in the default order', () => {
    saveDashboardPreferences([
      { id: 'a', hidden: false },
      { id: 'removed-widget', hidden: false },
      { id: 'b', hidden: false },
    ]);
    expect(loadDashboardPreferences(['a', 'b'])).toEqual([
      { id: 'a', hidden: false },
      { id: 'b', hidden: false },
    ]);
  });

  it('falls back to defaults if the saved value is corrupt JSON', () => {
    localStorage.setItem('pharmaqms.dashboard-widgets', 'not json');
    expect(loadDashboardPreferences(['a', 'b'])).toEqual([
      { id: 'a', hidden: false },
      { id: 'b', hidden: false },
    ]);
  });
});
