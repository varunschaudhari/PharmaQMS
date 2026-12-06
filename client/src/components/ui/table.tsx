import { clsx } from 'clsx';
import type { HTMLAttributes, ReactNode, TdHTMLAttributes, ThHTMLAttributes } from 'react';

// Thin presentational wrappers, not a generic sortable/paginated DataTable<T> — ~15 list pages,
// each small (<100 rows) with page-specific logic (filters, obsolete-toggle) that doesn't share a
// column-config shape. Revisit only if 3+ pages independently reinvent sorting (none do today).
export function Table({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-surface shadow-card">
      <table className="w-full text-left text-sm">{children}</table>
    </div>
  );
}

export function Th({ children, className, ...rest }: ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      className={clsx(
        'border-b border-neutral-200 bg-neutral-50 px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-neutral-500',
        className,
      )}
      {...rest}
    >
      {children}
    </th>
  );
}

// No `tabular-nums` here: Inter's tabular figures also widen the hyphen and colon, which spaced
// out every record code and date ("ROOM - 001", "2026 - 12 - 05"). Cells are left-aligned and dates
// are fixed-format, so proportional digits line up well enough; add the class per cell only for
// right-aligned counts.
export function Td({ children, className, ...rest }: TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td className={clsx('border-b border-neutral-100 px-4 py-3', className)} {...rest}>
      {children}
    </td>
  );
}

// hover:bg-neutral-50 — absent from every table row in the app today.
export function Tr({ children, className, ...rest }: HTMLAttributes<HTMLTableRowElement>) {
  return (
    <tr className={clsx('transition-colors hover:bg-neutral-50', className)} {...rest}>
      {children}
    </tr>
  );
}
