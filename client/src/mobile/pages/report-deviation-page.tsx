import type { DeviationData, QualityLinkEntityType } from '@pharmaqms/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { DeviationReportForm } from '../../features/deviations/components/deviation-report-form';
import { CHANGE_PASSWORD_PATH } from '../../app/protected-route';
import { useAuth } from '../../features/auth/context/auth-context';
import { extractErrorMessage } from '../../lib/api-error';
import { resolveQrCode } from '../../lib/qr-api';
import { MobileShell } from '../mobile-shell';

const REPORTABLE: QualityLinkEntityType[] = ['Equipment', 'Room', 'MaterialLot'];

// DEV-2: "Report deviation" from a scanned equipment / room / lot status card. Phone-first, no
// desktop shell; the scanned entity is pre-filled and the "Logged in as" banner stays visible.
export function ReportDeviationPage() {
  const { code = '' } = useParams<{ code: string }>();
  const { isAuthenticated, isLoading, user } = useAuth();
  const [created, setCreated] = useState<DeviationData | null>(null);

  const { data, isLoading: resolving, error } = useQuery({
    queryKey: ['qr-resolve', code],
    queryFn: () => resolveQrCode(code),
    enabled: isAuthenticated && !user?.passwordChangeRequired && code.length > 0,
    retry: false,
  });

  if (isLoading) return null;
  if (!isAuthenticated) {
    return <Navigate to={`/login?redirect=${encodeURIComponent(`/s/${code}/report-deviation`)}`} replace />;
  }
  if (user?.passwordChangeRequired) {
    // PLT-1 (SPEC.md §5.3): change an expired or temporary password first, keeping the scanned target.
    return <Navigate to={`${CHANGE_PASSWORD_PATH}?redirect=${encodeURIComponent(`/s/${code}/report-deviation`)}`} replace />;
  }

  return (
    <MobileShell>
      <div className="rounded-lg border border-neutral-200 bg-surface p-4 shadow-sm">
        <h1 className="text-lg font-semibold text-neutral-900">Report a deviation</h1>
        {resolving && <p className="mt-2 text-sm text-neutral-500">Resolving code…</p>}
        {(error || (data && !REPORTABLE.includes(data.entityType as QualityLinkEntityType))) && (
          <p className="mt-2 text-sm text-danger-600">{extractErrorMessage(error) ?? 'Deviations can be reported from equipment, room and lot codes.'}</p>
        )}
        {created ? (
          <div className="mt-3 space-y-2">
            <p className="text-sm text-success-700">
              Reported as <strong>{created.deviationNumber}</strong>. QA has been handed it for triage.
            </p>
            <Link to={`/s/${code}`} className="text-sm font-medium text-brand-700 hover:underline">
              Back to the scanned item
            </Link>
          </div>
        ) : (
          data &&
          REPORTABLE.includes(data.entityType as QualityLinkEntityType) && (
            <div className="mt-3">
              <DeviationReportForm
                allowDraft={false}
                link={{ entityType: data.entityType as QualityLinkEntityType, entityId: data.entityId, label: `${data.entityCode} — ${data.entityName}` }}
                onCreated={setCreated}
              />
            </div>
          )
        )}
      </div>
    </MobileShell>
  );
}
