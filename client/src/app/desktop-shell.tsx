import {
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  DoorOpen,
  FileText,
  FlaskConical,
  GraduationCap,
  Home,
  KeyRound,
  ListChecks,
  LogOut,
  Package,
  ShieldCheck,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { GlobalSearch } from '../components/ui/global-search';
import { NotificationBell } from '../components/ui/notification-bell';
import { ThemeToggle } from '../components/ui/theme-toggle';
import { logoutRequest } from '../features/auth/api/auth-api';
import { useAuth } from '../features/auth/context/auth-context';
import { useMediaQuery } from '../lib/use-media-query';

interface NavItem {
  to: string;
  label: string;
  end?: boolean;
}

interface NavGroup {
  label: string;
  icon: LucideIcon;
  // The shortest path under this group — used to highlight the group header on any route nested
  // under it (e.g. an equipment detail page `/equipment/:id`, which has no nav item of its own).
  basePath: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Documents',
    icon: FileText,
    basePath: '/documents',
    items: [
      { to: '/documents', label: 'All documents', end: true },
      { to: '/documents/review-due', label: 'Review due' },
    ],
  },
  {
    label: 'Training',
    icon: GraduationCap,
    basePath: '/training',
    items: [
      { to: '/training/my-assignments', label: 'My trainings' },
      { to: '/training/matrix', label: 'Training matrix' },
      { to: '/training/overdue', label: 'Overdue' },
      { to: '/training/sessions', label: 'Sessions' },
    ],
  },
  {
    label: 'Equipment',
    icon: Wrench,
    basePath: '/equipment',
    items: [
      { to: '/equipment', label: 'All equipment', end: true },
      { to: '/equipment/calibration/due', label: 'Calibration due' },
      { to: '/equipment/maintenance-tasks', label: 'Maintenance queue' },
      { to: '/equipment/pm-tasks', label: 'PM queue' },
      { to: '/equipment/calibration-agencies', label: 'Calibration agencies', end: true },
      { to: '/equipment/spare-parts', label: 'Spare parts', end: true },
      { to: '/equipment/utilization', label: 'Utilization' },
    ],
  },
  {
    label: 'Rooms',
    icon: DoorOpen,
    basePath: '/rooms',
    items: [
      { to: '/rooms', label: 'All rooms', end: true },
      { to: '/rooms/cleaning/due', label: 'Cleaning due' },
    ],
  },
  {
    label: 'Materials',
    icon: Package,
    basePath: '/materials',
    items: [{ to: '/materials', label: 'Material lots', end: true }],
  },
  {
    // DEV / CAPA (SPEC.md §7.5–7.6). Open to everyone: any user can report a deviation (DEV-1),
    // and owners / investigators see their own records; the registers are permission-gated.
    label: 'Quality',
    icon: ClipboardCheck,
    basePath: '/quality',
    items: [
      { to: '/quality/deviations', label: 'Deviations' },
      { to: '/quality/capa', label: 'CAPA' },
      { to: '/quality/change-control', label: 'Change control' },
    ],
  },
  {
    label: 'Test Records',
    icon: FlaskConical,
    basePath: '/test-records',
    items: [{ to: '/test-records', label: 'Test records', end: true }],
  },
  {
    label: 'Workflow',
    icon: ListChecks,
    basePath: '/workflow',
    items: [{ to: '/workflow/pending-tasks', label: 'Pending tasks' }],
  },
];

function buildAdminGroup(isPlatformAdmin: boolean): NavGroup {
  return {
    label: 'Admin',
    icon: ShieldCheck,
    basePath: '/admin',
    items: [
      { to: '/admin/departments', label: 'Departments' },
      { to: '/admin/users', label: 'Users' },
      { to: '/admin/roles', label: 'Roles' },
      { to: '/admin/numbering', label: 'Numbering' },
      { to: '/admin/settings', label: 'Settings' },
      ...(isPlatformAdmin ? [{ to: '/admin/tenants', label: 'Tenants' }] : []),
    ],
  };
}

// Below the tablet breakpoint the sidebar collapses to icons-only (see DesktopShell) — there's no
// room for a flyout submenu at that width, so a compact group is just a single icon link straight
// to its first/primary page rather than an expandable list.
function NavGroupSection({ group, isActiveGroup, compact }: { group: NavGroup; isActiveGroup: boolean; compact: boolean }) {
  const [isExpanded, setIsExpanded] = useState(true);
  const Icon = group.icon;
  const Chevron = isExpanded ? ChevronDown : ChevronRight;

  if (compact) {
    return (
      <NavLink
        to={group.items[0].to}
        end={group.items[0].end}
        title={group.label}
        className={`flex items-center justify-center rounded py-2 ${
          isActiveGroup ? 'bg-brand-50 text-brand-700' : 'text-neutral-600 hover:bg-neutral-100'
        }`}
      >
        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      </NavLink>
    );
  }

  return (
    <div>
      <button
        type="button"
        onClick={() => setIsExpanded((prev) => !prev)}
        aria-expanded={isExpanded}
        className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm font-medium ${
          isActiveGroup ? 'bg-brand-50 text-brand-700' : 'text-neutral-600 hover:bg-neutral-100'
        }`}
      >
        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="flex-1 text-left">{group.label}</span>
        <Chevron className="h-3.5 w-3.5 shrink-0 text-neutral-400" aria-hidden="true" />
      </button>
      {isExpanded && (
        <ul className="ml-6 mt-0.5 space-y-0.5 border-l border-neutral-200 pl-3">
          {group.items.map((item) => (
            <li key={item.to}>
              <NavLink
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `block rounded px-2 py-1 text-sm ${isActive ? 'font-medium text-brand-700' : 'text-neutral-600 hover:text-neutral-900'}`
                }
              >
                {item.label}
              </NavLink>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// PLT-1 / PLT-3: who is signed in, their signing PIN, and a real sign-out (ends the server session).
function AccountLinks({ compact }: { compact: boolean }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const itemClass = `flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm text-neutral-600 hover:bg-neutral-100 ${compact ? 'justify-center' : ''}`;

  async function signOut(): Promise<void> {
    await logoutRequest();
    logout();
    navigate('/login', { replace: true });
  }

  return (
    <>
      {!compact && user && (
        <p className="truncate px-2 text-xs text-neutral-500" title={user.email}>
          Signed in as <span className="font-medium text-neutral-700">{user.fullName}</span>
        </p>
      )}
      <NavLink to="/account/signing-pin" title="Signing PIN" className={itemClass}>
        <KeyRound className="h-4 w-4 shrink-0" aria-hidden="true" />
        {!compact && 'Signing PIN'}
      </NavLink>
      <button type="button" onClick={() => void signOut()} title="Sign out" className={itemClass}>
        <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
        {!compact && 'Sign out'}
      </button>
    </>
  );
}

export function DesktopShell({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { pathname } = useLocation();
  // Below lg (1024px — roughly tablet-and-narrower), the sidebar collapses to an icon-only rail:
  // there's no room for full labels/sub-item lists at that width without either wrapping badly or
  // overlaying the page content.
  const isCompact = !useMediaQuery('(min-width: 1024px)');

  // Departments/Users/Numbering have no nav-level permission gate (same as before this redesign)
  // — only the Tenants item is platform-admin-only, handled inside buildAdminGroup().
  const groups = [...NAV_GROUPS, buildAdminGroup(Boolean(user?.isPlatformAdmin))];

  function isGroupActive(group: NavGroup): boolean {
    return pathname === group.basePath || pathname.startsWith(`${group.basePath}/`);
  }

  return (
    <div className="flex h-screen overflow-hidden bg-neutral-50">
      <aside className={`flex shrink-0 flex-col border-r border-neutral-200 bg-surface ${isCompact ? 'w-16' : 'w-64'}`}>
        <div className={`shrink-0 py-4 text-lg font-semibold text-neutral-900 ${isCompact ? 'text-center' : 'px-4'}`} title="PharmaQMS">
          {isCompact ? 'PQ' : 'PharmaQMS'}
        </div>
        <div className="shrink-0 px-2 pb-2">
          <GlobalSearch compact={isCompact} />
        </div>
        {/* min-h-0 lets this scroll independently of the page — without it, a flex column child
            refuses to shrink below its content height, so the nav would just push the whole page
            taller instead of scrolling in place. */}
        <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-4">
          <NavLink
            to="/"
            end
            title="Home"
            className={({ isActive }) =>
              `flex items-center gap-2 rounded px-2 py-1.5 text-sm font-medium ${isCompact ? 'justify-center' : ''} ${
                isActive ? 'bg-brand-50 text-brand-700' : 'text-neutral-600 hover:bg-neutral-100'
              }`
            }
          >
            <Home className="h-4 w-4 shrink-0" aria-hidden="true" />
            {!isCompact && 'Home'}
          </NavLink>
          {groups.map((group) => (
            <NavGroupSection key={group.label} group={group} isActiveGroup={isGroupActive(group)} compact={isCompact} />
          ))}
        </nav>
        <div className="shrink-0 space-y-1 border-t border-neutral-200 p-3">
          <AccountLinks compact={isCompact} />
          <NotificationBell compact={isCompact} />
          <ThemeToggle compact={isCompact} />
        </div>
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <main className="min-h-0 flex-1 overflow-y-auto p-6">{children}</main>
      </div>
    </div>
  );
}
