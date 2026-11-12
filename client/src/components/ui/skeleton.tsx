import { clsx } from 'clsx';

// Replaces ad-hoc "Loading…" text with a shaped placeholder that keeps layout stable (no
// content-jump once real data arrives).
export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx('animate-pulse rounded bg-neutral-200', className)} aria-hidden="true" />;
}

export function SkeletonRow({ columns }: { columns: number }) {
  return (
    <tr>
      {Array.from({ length: columns }, (_, index) => (
        <td key={index} className="px-3 py-2">
          <Skeleton className="h-4 w-full" />
        </td>
      ))}
    </tr>
  );
}
