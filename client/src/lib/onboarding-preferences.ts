const STATUS_KEY = 'pharmaqms.getting-started-status';

export type OnboardingStatus = 'unknown' | 'active' | 'done';

// Per-browser (device-local), same scope as dashboard-preferences.ts. 'unknown' means "haven't
// yet determined whether this looks like a fresh tenant" — resolved once on first successful load
// of the checklist's item counts, then pinned so a tenant that WAS fresh keeps showing progress
// even after the first item or two gets created (rather than vanishing the moment any single
// count goes above zero). 'done' covers both "user dismissed it" and "all steps completed."
export function loadOnboardingStatus(): OnboardingStatus {
  const raw = localStorage.getItem(STATUS_KEY);
  return raw === 'active' || raw === 'done' ? raw : 'unknown';
}

export function saveOnboardingStatus(status: OnboardingStatus): void {
  localStorage.setItem(STATUS_KEY, status);
}
