import { LayoutGrid, Moon, Sun } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { logoutRequest } from '../features/auth/api/auth-api';
import { useAuth } from '../features/auth/context/auth-context';
import { applyTheme, loadThemePreference, resolveTheme, saveThemePreference } from '../lib/theme-preference';

// PLT-7 / SPEC.md §7.3 mobile UX: phone-first shell for /s/:code scan flows — deliberately NOT
// the desktop shell. The persistent "Logged in as {name}" banner (§5.3 no-shared-logins policy)
// and a fast user-switch that returns to the exact scanned target after re-login.
export function MobileShell({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [resolvedTheme, setResolvedTheme] = useState(() => resolveTheme(loadThemePreference()));

  async function switchUser(): Promise<void> {
    const target = encodeURIComponent(location.pathname + location.search);
    // PLT-1: end the server-side session too, so the previous user's tokens stop working.
    await logoutRequest();
    logout();
    navigate(`/login?redirect=${target}`, { replace: true });
  }

  function toggleTheme(): void {
    const next = resolvedTheme === 'dark' ? 'light' : 'dark';
    saveThemePreference(next);
    applyTheme(next);
    setResolvedTheme(next);
  }

  return (
    <div className="min-h-screen bg-neutral-50">
      {/* theme-sidebar (index.css): the banner is navy in both themes, like the desktop sidebar. */}
      <div className="theme-sidebar flex items-center justify-between bg-sidebar px-4 py-2.5 text-white shadow-raised">
        {/* No logo here: on a phone the user's name needs every pixel this row has. */}
        <span className="truncate text-sm">
          Logged in as <strong className="font-semibold">{user?.fullName ?? 'Unknown'}</strong>
        </span>
        <div className="ml-3 flex shrink-0 items-center gap-2">
          <Link
            to="/"
            className="flex items-center gap-1 rounded-md border border-neutral-300 transition-colors hover:bg-neutral-100 px-2 py-1 text-xs"
            title="Go to the full desktop app"
          >
            <LayoutGrid className="h-3 w-3" aria-hidden="true" />
            Full app
          </Link>
          <button type="button" onClick={() => void switchUser()} className="rounded-md border border-neutral-300 transition-colors hover:bg-neutral-100 px-2 py-1 text-xs">
            Switch user
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            title={resolvedTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label={resolvedTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="rounded-md border border-neutral-300 transition-colors hover:bg-neutral-100 p-1.5"
          >
            {resolvedTheme === 'dark' ? <Sun className="h-3 w-3" aria-hidden="true" /> : <Moon className="h-3 w-3" aria-hidden="true" />}
          </button>
        </div>
      </div>
      <main className="mx-auto w-full max-w-md p-4">{children}</main>
    </div>
  );
}
