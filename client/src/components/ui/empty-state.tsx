import { Inbox } from 'lucide-react';
import type { ComponentType, ReactNode } from 'react';

export interface EmptyStateProps {
  icon?: ComponentType<{ className?: string }>;
  title: string;
  description?: string;
  action?: ReactNode;
}

// One shared component, driven by icon/copy choice per call site — distinguishing a reassuring
// "nothing pending" empty state from a neutral "not configured yet" one is a copy/icon decision,
// not a reason for two separate components.
export function EmptyState({ icon: Icon = Inbox, title, description, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center gap-1.5 rounded-lg border border-dashed border-neutral-300 bg-surface px-6 py-7 text-center">
      <span className="mb-1 flex h-9 w-9 items-center justify-center rounded-full bg-brand-50">
        <Icon className="h-[18px] w-[18px] text-brand-700" aria-hidden="true" />
      </span>
      <p className="text-sm font-semibold text-neutral-800">{title}</p>
      {description && <p className="max-w-sm text-sm text-neutral-500">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
