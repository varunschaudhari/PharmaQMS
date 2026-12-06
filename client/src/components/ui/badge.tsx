import { clsx } from 'clsx';

export type BadgeTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

const TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: 'bg-neutral-100 text-neutral-700 ring-neutral-300/60',
  success: 'bg-success-100 text-success-700 ring-success-300/50',
  warning: 'bg-warning-100 text-warning-700 ring-warning-300/60',
  danger: 'bg-danger-100 text-danger-700 ring-danger-300/50',
  info: 'bg-info-100 text-info-700 ring-info-300/50',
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
    <span
      className={clsx(
        'inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset',
        TONE_CLASSES[tone],
        className,
      )}
    >
      {label}
    </span>
  );
}
