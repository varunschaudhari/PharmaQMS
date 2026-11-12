import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

export interface PageHeaderProps {
  // A small uppercase label above the title — e.g. "SOP — UNDER REVIEW" on a document, or
  // "EQP-0001 — ACTIVE" on equipment. Repeated across nearly every detail page in the app.
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  backTo?: { to: string; label: string };
}

// A back-link, not full breadcrumbs — this app's hierarchy is only ever list -> detail, and the
// sidebar already gives current-section context, so a multi-level breadcrumb trail would be a
// whole extra primitive for marginal benefit at this depth.
export function PageHeader({ eyebrow, title, description, actions, backTo }: PageHeaderProps) {
  return (
    <div className="space-y-1">
      {backTo && (
        <Link to={backTo.to} className="inline-flex items-center gap-1 text-xs font-medium text-neutral-500 hover:text-neutral-700">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          {backTo.label}
        </Link>
      )}
      <div className="flex items-start justify-between gap-3">
        <div>
          {eyebrow && <p className="text-xs uppercase tracking-wide text-neutral-400">{eyebrow}</p>}
          <h1 className="text-lg font-semibold text-neutral-900">{title}</h1>
          {description && <div className="mt-0.5 text-sm text-neutral-500">{description}</div>}
        </div>
        {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
      </div>
    </div>
  );
}
