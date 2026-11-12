const STORAGE_KEY = 'pharmaqms.dashboard-widgets';

export interface WidgetPreference {
  id: string;
  hidden: boolean;
}

// Per-browser (not per-tenant/user — same scope as the accessToken key itself), so this is a
// device-local display preference, not a synced setting. Merges in any widget id not seen before
// (e.g. a future session adds an 8th widget) at the end, visible by default, so a stale saved
// preference never silently hides new dashboard content.
export function loadDashboardPreferences(defaultOrder: string[]): WidgetPreference[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultOrder.map((id) => ({ id, hidden: false }));
    const parsed = JSON.parse(raw) as WidgetPreference[];
    const knownIds = new Set(parsed.map((p) => p.id));
    const missing = defaultOrder.filter((id) => !knownIds.has(id)).map((id) => ({ id, hidden: false }));
    return [...parsed.filter((p) => defaultOrder.includes(p.id)), ...missing];
  } catch {
    return defaultOrder.map((id) => ({ id, hidden: false }));
  }
}

export function saveDashboardPreferences(preferences: WidgetPreference[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
}
