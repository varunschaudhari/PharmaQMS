import { clsx } from 'clsx';

export type BadgeTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

const TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: 'bg-neutral-100 text-neutral-700',
  success: 'bg-success-100 text-success-700',
  warning: 'bg-warning-100 text-warning-700',
  danger: 'bg-danger-100 text-danger-700',
  info: 'bg-info-100 text-info-700',
};

export interface StatusBadgeProps {
  tone: BadgeTone;
  label: string;
  className?: string;
}

// Deliberately dumb — it knows nothing about any of the app's ~13 status enums. Pages resolve
// their own enum to a {tone, label} pair via `../../lib/status-tone.ts`'s `toneFor()` and pass
// the result in here, so this component never needs to change as new statuses are added.
export function StatusBadge({ tone, label, className }: StatusBadgeProps) {
  return (
    <span className={clsx('inline-flex items-center rounded px-2 py-0.5 text-xs font-medium', TONE_CLASSES[tone], className)}>
      {label}
    </span>
  );
}
