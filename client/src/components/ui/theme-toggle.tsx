import { Moon, Sun } from 'lucide-react';
import { useState } from 'react';
import { applyTheme, loadThemePreference, resolveTheme, saveThemePreference } from '../../lib/theme-preference';

export interface ThemeToggleProps {
  // Icon-only for the collapsed tablet-width sidebar, matching NotificationBell's own `compact` convention.
  compact?: boolean;
}

// The toggle always sets an explicit light/dark preference (never re-selects 'system') — a single
// icon button has no room for a three-way light/dark/system picker, and 'system' only matters as
// the silent default for a browser that has never touched this control (see theme-preference.ts).
export function ThemeToggle({ compact = false }: ThemeToggleProps) {
  const [resolved, setResolved] = useState(() => resolveTheme(loadThemePreference()));

  function toggle(): void {
    const next = resolved === 'dark' ? 'light' : 'dark';
    saveThemePreference(next);
    applyTheme(next);
    setResolved(next);
  }

  const Icon = resolved === 'dark' ? Sun : Moon;
  const label = resolved === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';

  return (
    <button
      type="button"
      onClick={toggle}
      title={label}
      aria-label={label}
      className={
        compact
          ? 'flex w-full items-center justify-center rounded-md py-2.5 text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900'
          : 'flex w-full items-center gap-3 rounded-md px-3 py-2 text-[13px] text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900'
      }
    >
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      {!compact && (resolved === 'dark' ? 'Light mode' : 'Dark mode')}
    </button>
  );
}
