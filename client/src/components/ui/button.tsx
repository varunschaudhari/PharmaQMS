import { clsx } from 'clsx';
import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { Link, type LinkProps } from 'react-router-dom';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';
export type ButtonSize = 'sm' | 'md';

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  // brand-800, not brand-700: 700 is the teal *text* shade and turns light in dark mode (index.css).
  primary: 'bg-brand-600 text-white shadow-sm hover:bg-brand-800',
  secondary: 'border border-neutral-300 bg-surface text-neutral-700 shadow-sm hover:border-neutral-400 hover:bg-neutral-50 hover:text-neutral-900',
  danger: 'bg-danger-800 text-white shadow-sm hover:bg-danger-900',
  ghost: 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'px-2.5 py-1.5 text-xs',
  md: 'px-3.5 py-2 text-sm',
};

export function buttonClassName(variant: ButtonVariant = 'secondary', size: ButtonSize = 'md', className?: string): string {
  return clsx(
    'inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors disabled:pointer-events-none disabled:opacity-50',
    VARIANT_CLASSES[variant],
    SIZE_CLASSES[size],
    className,
  );
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  isLoading?: boolean;
}

// Every variant/size combination lives in one place so callers stop hand-retyping
// `rounded bg-slate-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50` (and its
// many near-identical siblings) across the app. `isLoading` shows a spinner without changing the
// button's accessible name (the spinner is aria-hidden) — safer than swapping label text, which
// would break any test querying by the button's stable name mid-submit.
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', isLoading = false, disabled, className, children, ...rest },
  ref,
) {
  return (
    <button ref={ref} disabled={disabled || isLoading} className={buttonClassName(variant, size, className)} {...rest}>
      {isLoading && (
        <span
          aria-hidden="true"
          className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent"
        />
      )}
      {children}
    </button>
  );
});

export interface ButtonLinkProps extends LinkProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

// A react-router <Link> styled identically to <Button> — for nav-triggered actions like "New
// document" — so link-shaped CTAs never visually drift from button-shaped ones.
export function ButtonLink({ variant = 'secondary', size = 'md', className, children, ...rest }: ButtonLinkProps) {
  return (
    <Link className={buttonClassName(variant, size, className)} {...rest}>
      {children}
    </Link>
  );
}
