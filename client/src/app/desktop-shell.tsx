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
  Lock,
  ListChecks,
  LogOut,
  Package,
  ShieldCheck,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { GlobalSearch } from '../components/ui/global-search';
import { BRAND_NAME, Logo, LogoMark } from '../components/ui/logo';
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

type NavSection = 'Quality system' | 'Operations' | 'Administration';

interface NavGroup {
  label: string;
  section: NavSection;
  icon: LucideIcon;
  // The shortest path under this group — used to highlight the group header on any route nested
  // under it (e.g. an equipment detail page `/equipment/:id`, which has no nav item of its own).
  basePath: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Documents',
    section: 'Quality system',
    icon: FileText,
    basePath: '/documents',
    items: [
      { to: '/documents', label: 'All documents', end: true },
      { to: '/documents/review-due', label: 'Review due' },
    ],
  },
  {
    label: 'Training',
    section: 'Quality system',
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
    section: 'Operations',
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
    section: 'Operations',
    icon: DoorOpen,
    basePath: '/rooms',
    items: [
      { to: '/rooms', label: 'All rooms', end: true },
      { to: '/rooms/cleaning/due', label: 'Cleaning due' },
    ],
  },
  {
    label: 'Materials',
    section: 'Operations',
    icon: Package,
    basePath: '/materials',
    items: [{ to: '/materials', label: 'Material lots', end: true }],
  },
  {
    // DEV / CAPA (SPEC.md §7.5–7.6). Open to everyone: any user can report a deviation (DEV-1),
    // and owners / investigators see their own records; the registers are permission-gated.
    label: 'Quality',
    section: 'Quality system',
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
    section: 'Operations',
    icon: FlaskConical,
    basePath: '/test-records',
    items: [{ to: '/test-records', label: 'Test records', end: true }],
  },
  {
    label: 'Workflow',
    section: 'Quality system',
    icon: ListChecks,
    basePath: '/workflow',
    items: [{ to: '/workflow/pending-tasks', label: 'Pending tasks' }],
  },
];

function buildAdminGroup(isPlatformAdmin: boolean): NavGroup {
  return {
    label: 'Admin',
    section: 'Administration',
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

const SECTION_ORDER: NavSection[] = ['Quality system', 'Operations', 'Administration'];

const NAV_ROW = 'flex w-full items-center gap-3 rounded-md px-3 py-2 text-[13px] font-medium transition-colors';
const NAV_ROW_IDLE = 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900';
const NAV_ROW_ACTIVE = 'bg-brand-50 text-neutral-900';
const COMPACT_ROW = 'flex items-center justify-center rounded-md py-2.5 transition-colors';

// Below the tablet breakpoint the sidebar collapses to icons-only (see DesktopShell) — there's no
// room for a flyout submenu at that width, so a compact group is just a single icon link straight
// to its first/primary page rather than an expandable list.
function NavGroupSection({ group, isActiveGroup, compact }: { group: NavGroup; isActiveGroup: boolean; compact: boolean }) {
  // Only the section you're in starts open, so the sidebar stays short; moving into another
  // section (by link, search or back button) opens that one too.
  const [isExpanded, setIsExpanded] = useState(isActiveGroup);
  useEffect(() => {
    if (isActiveGroup) setIsExpanded(true);
  }, [isActiveGroup]);
  const Icon = group.icon;
  const Chevron = isExpanded ? ChevronDown : ChevronRight;
  const iconClass = `h-[18px] w-[18px] shrink-0 ${isActiveGroup ? 'text-brand-500' : 'text-neutral-400'}`;

  if (compact) {
    return (
      <NavLink
        to={group.items[0].to}
        end={group.items[0].end}
        title={group.label}
        className={`${COMPACT_ROW} ${isActiveGroup ? NAV_ROW_ACTIVE : NAV_ROW_IDLE}`}
      >
        <Icon className={iconClass} aria-hidden="true" />
      </NavLink>
    );
  }

  return (
    <div>
      <button
        type="button"
        onClick={() => setIsExpanded((prev) => !prev)}
        aria-expanded={isExpanded}
        className={`${NAV_ROW} ${isActiveGroup ? 'text-neutral-900' : NAV_ROW_IDLE}`}
      >
        <Icon className={iconClass} aria-hidden="true" />
        <span className="flex-1 text-left">{group.label}</span>
        <Chevron className="h-3.5 w-3.5 shrink-0 text-neutral-400" aria-hidden="true" />
      </button>
      {isExpanded && (
        <ul className="mb-1 ml-[1.3rem] mt-0.5 space-y-0.5 border-l border-neutral-200 pl-2.5">
          {group.items.map((item) => (
            <li key={item.to}>
              <NavLink
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `block rounded-md px-3 py-1.5 text-[13px] transition-colors ${
                    isActive ? 'bg-brand-50 font-medium text-brand-700' : 'text-neutral-500 hover:bg-neutral-50 hover:text-neutral-900'
                  }`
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

function initialsOf(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : (parts[0] ?? '?').slice(0, 2);
  return letters.toUpperCase();
}

// PLT-1 / PLT-3: who is signed in, their signing PIN, and a real sign-out (ends the server session).
// The utilities sit in one row of icon buttons (each named by its title / aria-label) so the
// footer stays short and the navigation above keeps the room.
function SidebarFooter({ compact }: { compact: boolean }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const iconButtonClass = `${COMPACT_ROW} w-full ${NAV_ROW_IDLE}`;

  async function signOut(): Promise<void> {
    await logoutRequest();
    logout();
    navigate('/login', { replace: true });
  }

  return (
    <div className={`shrink-0 border-t border-neutral-200 ${compact ? 'space-y-1 px-2 py-3' : 'p-3'}`}>
      {user && (
        <div className={`flex items-center gap-3 ${compact ? 'justify-center pb-1' : 'px-2 pb-2'}`} title={`${user.fullName} (${user.email})`}>
          <span
            aria-hidden="true"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-500 to-brand-600 text-xs font-semibold text-white ring-2 ring-neutral-200"
          >
            {initialsOf(user.fullName)}
          </span>
          {!compact && (
            <span className="min-w-0 leading-tight">
              <span className="sr-only">Signed in as </span>
              <span className="block truncate text-[13px] font-medium text-neutral-900">{user.fullName}</span>
              <span className="block truncate text-xs text-neutral-500">{user.email}</span>
            </span>
          )}
        </div>
      )}
      <div className={compact ? 'space-y-1' : 'grid grid-cols-5 gap-1'}>
        <NotificationBell compact />
        <NavLink to="/account/signing-pin" title="Signing PIN" aria-label="Signing PIN" className={iconButtonClass}>
          <KeyRound className="h-4 w-4 shrink-0" aria-hidden="true" />
        </NavLink>
        <NavLink to="/account/password" title="Change password" aria-label="Change password" className={iconButtonClass}>
          <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
        </NavLink>
        <ThemeToggle compact />
        <button type="button" onClick={() => void signOut()} title="Sign out" aria-label="Sign out" className={iconButtonClass}>
          <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
        </button>
      </div>
    </div>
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
      {/* theme-sidebar (index.css): navy in both themes; components inside keep their neutral classes. */}
      <aside className={`theme-sidebar flex shrink-0 flex-col bg-sidebar ${isCompact ? 'w-16' : 'w-64'}`}>
        <div className={`flex h-16 shrink-0 items-center ${isCompact ? 'justify-center' : 'px-5'}`}>
          {isCompact ? <LogoMark className="h-8 w-8" title={BRAND_NAME} /> : <Logo size="md" />}
        </div>
        <div className={`shrink-0 pb-3 ${isCompact ? 'px-2' : 'px-3'}`}>
          <GlobalSearch compact={isCompact} />
        </div>
        {/* min-h-0 lets this scroll independently of the page — without it, a flex column child
            refuses to shrink below its content height, so the nav would just push the whole page
            taller instead of scrolling in place. */}
        <nav className={`min-h-0 flex-1 overflow-y-auto pb-4 ${isCompact ? 'space-y-1 px-2' : 'px-3'}`}>
          <NavLink
            to="/"
            end
            title="Home"
            className={({ isActive }) =>
              isCompact ? `${COMPACT_ROW} ${isActive ? NAV_ROW_ACTIVE : NAV_ROW_IDLE}` : `${NAV_ROW} ${isActive ? NAV_ROW_ACTIVE : NAV_ROW_IDLE}`
            }
          >
            {({ isActive }) => (
              <>
                <Home className={`h-[18px] w-[18px] shrink-0 ${isActive ? 'text-brand-500' : 'text-neutral-400'}`} aria-hidden="true" />
                {!isCompact && 'Home'}
              </>
            )}
          </NavLink>
          {SECTION_ORDER.map((section) => (
            <div key={section} className={isCompact ? 'space-y-1 border-t border-neutral-200 pt-1' : 'mt-5'}>
              {!isCompact && (
                <p className="mb-1.5 px-3 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-neutral-400">{section}</p>
              )}
              <div className="space-y-0.5">
                {groups
                  .filter((group) => group.section === section)
                  .map((group) => (
                    <NavGroupSection key={group.label} group={group} isActiveGroup={isGroupActive(group)} compact={isCompact} />
                  ))}
              </div>
            </div>
          ))}
        </nav>
        <SidebarFooter compact={isCompact} />
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <main className="min-h-0 flex-1 overflow-y-auto px-6 py-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
