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
    <div className="flex flex-col items-center gap-2 rounded border border-dashed border-neutral-300 px-4 py-8 text-center">
      <Icon className="h-8 w-8 text-neutral-300" aria-hidden="true" />
      <p className="text-sm font-medium text-neutral-700">{title}</p>
      {description && <p className="text-sm text-neutral-500">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
