import { SIGNATURE_MEANING_LABELS, type SignatureData } from '@pharmaqms/shared';
import { PenLine } from 'lucide-react';
import { formatDateTime } from '../../lib/tenant-time';

export interface SignatureManifestProps {
  signatures: SignatureData[];
}

// PLT-3: signed records display the signature manifest — name, meaning, timestamp — on screen
// and on printed/PDF output (SPEC.md §5.2). Pure/prop-driven so it can be reused in both places.
export function SignatureManifest({ signatures }: SignatureManifestProps) {
  if (signatures.length === 0) {
    return <p className="text-sm text-neutral-500">No signatures yet.</p>;
  }

  return (
    <ul className="divide-y divide-neutral-100 overflow-hidden rounded-lg border border-neutral-200 bg-surface text-sm">
      {signatures.map((signature) => (
        <li key={signature.id} className="flex items-start gap-3 px-4 py-3">
          <span aria-hidden="true" className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-700">
            <PenLine className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-medium text-neutral-900">{signature.userFullName}</span>
              <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700 ring-1 ring-inset ring-brand-500/20">
                {SIGNATURE_MEANING_LABELS[signature.meaning]}
              </span>
            </p>
            {signature.reason && <p className="mt-1 text-xs text-neutral-500">Reason: {signature.reason}</p>}
          </div>
          <time dateTime={signature.signedAt} className="shrink-0 whitespace-nowrap text-xs tabular-nums text-neutral-500">
            {formatDateTime(signature.signedAt)}
          </time>
        </li>
      ))}
    </ul>
  );
}
