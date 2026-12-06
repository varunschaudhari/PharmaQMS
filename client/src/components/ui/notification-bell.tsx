import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { useState } from 'react';
import { fetchNotifications, fetchUnreadCount, markNotificationsRead } from '../../lib/notifications-api';
import { formatDateTime } from '../../lib/tenant-time';

const UNREAD_POLL_INTERVAL_MS = 30_000;

export interface NotificationBellProps {
  // Icon-only for the collapsed tablet-width sidebar — the unread count moves to a small corner
  // dot on the bell icon instead of an inline pill, since there's no room for both icon and text.
  compact?: boolean;
}

// PLT-6: the notification bell — unread badge + dropdown list of unread notifications with a
// mark-all-read action. Lives in the sidebar footer of the desktop shell, on every page. The
// dropdown opens upward/rightward (bottom-full left-0) since the bell sits at the bottom of a
// narrow left sidebar — anchoring right-0 here would push the panel off the left edge of the
// viewport instead of into the main content area.
export function NotificationBell({ compact = false }: NotificationBellProps) {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();

  const { data: unreadData } = useQuery({
    queryKey: ['notifications-unread-count'],
    queryFn: fetchUnreadCount,
    refetchInterval: UNREAD_POLL_INTERVAL_MS,
  });
  const unread = unreadData?.unread ?? 0;

  const { data: unreadList } = useQuery({
    queryKey: ['notifications-unread-list'],
    queryFn: () => fetchNotifications({ unreadOnly: true, limit: 10 }),
    enabled: open,
  });

  const markAllRead = useMutation({
    mutationFn: () => markNotificationsRead({ all: true }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications-unread-count'] });
      void queryClient.invalidateQueries({ queryKey: ['notifications-unread-list'] });
    },
  });

  return (
    <div className="relative">
      <button
        type="button"
        aria-label={`Notifications${unread > 0 ? ` (${unread} unread)` : ''}`}
        onClick={() => setOpen((current) => !current)}
        title="Notifications"
        className={
          compact
            ? 'relative flex w-full items-center justify-center rounded-md py-2.5 text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900'
            : 'relative flex w-full items-center gap-3 rounded-md px-3 py-2 text-[13px] text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900'
        }
      >
        <Bell className="h-4 w-4 shrink-0" aria-hidden="true" />
        {!compact && 'Notifications'}
        {unread > 0 && (
          <span
            className={
              compact
                ? 'absolute right-1.5 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger-800 px-1 text-[10px] font-semibold text-white'
                : 'ml-auto flex h-4 min-w-4 items-center justify-center rounded-full bg-danger-800 px-1 text-[10px] font-semibold text-white'
            }
          >
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {open && (
        // theme-page: the list opens over the page, so it uses the page theme, not the navy sidebar's.
        <div className="theme-page absolute bottom-full left-0 z-20 mb-2 w-80 rounded-lg border border-neutral-200 bg-surface text-neutral-900 shadow-overlay">
          <div className="flex items-center justify-between border-b border-neutral-100 px-3 py-2">
            <span className="text-sm font-semibold text-neutral-900">Notifications</span>
            <button
              type="button"
              disabled={unread === 0 || markAllRead.isPending}
              onClick={() => markAllRead.mutate()}
              className="text-xs text-neutral-500 underline disabled:no-underline disabled:opacity-50"
            >
              Mark all read
            </button>
          </div>

          {(unreadList?.data ?? []).length === 0 ? (
            <p className="px-3 py-4 text-sm text-neutral-500">No unread notifications.</p>
          ) : (
            <ul className="max-h-96 divide-y divide-neutral-100 overflow-y-auto">
              {(unreadList?.data ?? []).map((notification) => (
                <li key={notification.id} className="px-3 py-2">
                  <p className="text-sm font-medium text-neutral-900">{notification.title}</p>
                  <p className="mt-0.5 text-xs text-neutral-600">{notification.body}</p>
                  <p className="mt-0.5 text-[10px] uppercase tracking-wide text-neutral-400">
                    {formatDateTime(notification.createdAt)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
