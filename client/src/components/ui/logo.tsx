import { clsx } from 'clsx';
import { useId } from 'react';

export const BRAND_NAME = 'PharmaEQMS';

export interface LogoMarkProps {
  className?: string;
  // When set, the mark is announced as an image with this name (e.g. the collapsed sidebar,
  // where it stands alone). Otherwise it is decorative and hidden from assistive technology.
  title?: string;
}

// The PharmaEQMS mark: a benzene ring (hexagon with alternating inner bonds) whose tail crosses
// the lower-right edge to read as a Q. Colours come from CSS variables (index.css: --color-ink,
// --color-logo-*), so one component works on light pages, dark pages and the navy sidebar.
export function LogoMark({ className, title }: LogoMarkProps) {
  // useId() returns ":r1:"-style ids; colons are not safe inside an SVG url(#...) reference.
  const gradientId = `pq-logo-${useId().replace(/:/g, '')}`;
  const a11y = title ? { role: 'img', 'aria-label': title } : { 'aria-hidden': true };

  return (
    <svg viewBox="5 5 54 54" className={clsx('shrink-0', className)} fill="none" {...a11y}>
      {title && <title>{title}</title>}
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style={{ stopColor: 'rgb(var(--color-logo-from))' }} />
          <stop offset="1" style={{ stopColor: 'rgb(var(--color-logo-to))' }} />
        </linearGradient>
      </defs>
      <path
        d="M30 8 L49.05 19 L49.05 41 L30 52 L10.95 41 L10.95 19 Z"
        style={{ stroke: 'rgb(var(--color-ink))' }}
        strokeWidth="5.5"
        strokeLinejoin="round"
      />
      <path
        d="M42.95 24.76 L42.95 35.24 M28.06 43.84 L18.99 38.6 M18.99 21.4 L28.06 16.16"
        stroke={`url(#${gradientId})`}
        strokeWidth="4"
        strokeLinecap="round"
      />
      <path d="M37.5 40.5 L52 55" stroke={`url(#${gradientId})`} strokeWidth="6" strokeLinecap="round" />
    </svg>
  );
}

export type LogoSize = 'sm' | 'md' | 'lg';

const SIZE_CLASSES: Record<LogoSize, { mark: string; text: string; gap: string }> = {
  sm: { mark: 'h-6 w-6', text: 'text-base', gap: 'gap-2' },
  md: { mark: 'h-8 w-8', text: 'text-[1.1875rem]', gap: 'gap-2.5' },
  lg: { mark: 'h-11 w-11', text: 'text-[1.75rem]', gap: 'gap-3' },
};

export interface LogoProps {
  size?: LogoSize;
  className?: string;
}

// Mark + wordmark lockup. The wordmark is two styled halves ("Pharma" in ink, "EQMS" in teal), so
// the full name is also given once as screen-reader text and the visible halves are hidden from
// assistive technology — otherwise it would be read as two separate words.
export function Logo({ size = 'md', className }: LogoProps) {
  const classes = SIZE_CLASSES[size];
  return (
    <span className={clsx('inline-flex items-center', classes.gap, className)}>
      <LogoMark className={classes.mark} />
      <span className={clsx('font-bold leading-none tracking-[-0.025em]', classes.text)}>
        <span className="sr-only">{BRAND_NAME}</span>
        <span aria-hidden="true" className="text-ink">
          Pharma
        </span>
        <span aria-hidden="true" className="font-extrabold text-[rgb(var(--color-logo-accent))]">
          EQMS
        </span>
      </span>
    </span>
  );
}
