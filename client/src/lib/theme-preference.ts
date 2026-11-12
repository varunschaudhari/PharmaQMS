const STORAGE_KEY = 'pharmaqms.theme';

export type ThemePreference = 'light' | 'dark' | 'system';

// Per-browser (same scope as dashboard-preferences.ts/onboarding-preferences.ts) — a display
// preference, not a synced setting. Defaults to 'system' for anyone who has never touched the
// toggle, so a fresh browser respects the OS-level light/dark setting rather than assuming light.
export function loadThemePreference(): ThemePreference {
  const raw = localStorage.getItem(STORAGE_KEY);
  return raw === 'light' || raw === 'dark' ? raw : 'system';
}

export function saveThemePreference(preference: ThemePreference): void {
  localStorage.setItem(STORAGE_KEY, preference);
}

function systemPrefersDark(): boolean {
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function resolveTheme(preference: ThemePreference): 'light' | 'dark' {
  return preference === 'system' ? (systemPrefersDark() ? 'dark' : 'light') : preference;
}

// Toggles the `.dark` class Tailwind's `darkMode: 'class'` config looks for on <html> — every
// color token in index.css is keyed off that class, so this one call is the entire theme switch.
export function applyTheme(preference: ThemePreference): void {
  document.documentElement.classList.toggle('dark', resolveTheme(preference) === 'dark');
}
