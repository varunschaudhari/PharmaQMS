import { clsx } from 'clsx';
import { Search } from 'lucide-react';
import { forwardRef, type InputHTMLAttributes, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';

const CONTROL_BASE =
  'block rounded-md border px-3 py-2 text-sm text-neutral-900 shadow-sm transition-colors placeholder:text-neutral-400 hover:border-neutral-400 focus:border-brand-500 disabled:cursor-not-allowed disabled:bg-neutral-50 disabled:text-neutral-500';

function controlClassName(invalid: boolean | undefined, className: string | undefined): string {
  // Full width unless the caller sets its own width (e.g. `w-64` on a filter bar). Both classes
  // together would not work: Tailwind emits `w-full` after `w-64`, so `w-full` always won.
  const hasOwnWidth = (className ?? '').split(/\s+/).some((token) => token.startsWith('w-'));
  return clsx(CONTROL_BASE, !hasOwnWidth && 'w-full', invalid ? 'border-danger-400' : 'border-neutral-300', className);
}

// Replaces the `mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm` input className
// retyped in essentially every form field across the app. Presentational only — every existing
// form is uncontrolled (`new FormData(event.currentTarget)`), so these stay plain, ref-forwarding
// wrappers rather than pulling in a form library.
export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
}
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input({ invalid, className, ...rest }, ref) {
  return <input ref={ref} className={controlClassName(invalid, className)} {...rest} />;
});

// A filter-bar search box: the shared Input with a leading magnifier icon. Same props as Input;
// a width class from the caller (e.g. `w-64`) sizes the whole control.
export const SearchInput = forwardRef<HTMLInputElement, InputProps>(function SearchInput({ invalid, className, ...rest }, ref) {
  return (
    <div className={clsx('relative', className)}>
      <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
      <input ref={ref} className={controlClassName(invalid, 'pl-9')} {...rest} />
    </div>
  );
});

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  invalid?: boolean;
}
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select({ invalid, className, children, ...rest }, ref) {
  return (
    <select ref={ref} className={controlClassName(invalid, className)} {...rest}>
      {children}
    </select>
  );
});

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
}
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea({ invalid, className, ...rest }, ref) {
  return <textarea ref={ref} className={controlClassName(invalid, className)} {...rest} />;
});
