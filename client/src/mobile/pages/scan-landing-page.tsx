import type { DocVersionCheckData } from '@pharmaqms/shared';
import { useQuery } from '@tanstack/react-query';
import { Link, Navigate, useParams } from 'react-router-dom';
import { CHANGE_PASSWORD_PATH } from '../../app/protected-route';
import { useAuth } from '../../features/auth/context/auth-context';
import { extractErrorMessage } from '../../lib/api-error';
import { checkDocVersion, resolveQrCode } from '../../lib/qr-api';
import { ChangeInProgressBanner } from '../../features/change-control/components/change-in-progress-banner';
import { EquipmentStatusCard } from '../components/equipment-status-card';
import { MaterialLotStatusCard } from '../components/material-lot-status-card';
import { RoomStatusCard } from '../components/room-status-card';
import { TrainingSessionCard } from '../components/training-session-card';
import { MobileShell } from '../mobile-shell';
import { formatDateInZone } from '@pharmaqms/shared';

// PLT-7 / DOC-5: /s/:code — the scan landing router. Printed controlled-copy codes resolve to
// the PUBLIC version check first (no login, no PII); every other code requires an authenticated,
// tenant-scoped session and hands off to the entity-type-specific mobile view.
export function ScanLandingPage() {
  const { code } = useParams<{ code: string }>();
  const { isAuthenticated, isLoading, user } = useAuth();

  // DOC-5: try the public check before demanding a login — a shop-floor scan of a printed SOP
  // must answer CURRENT/OBSOLETE with zero friction.
  const { data: docCheck, isLoading: isCheckLoading } = useQuery({
    queryKey: ['doc-check', code],
    queryFn: () => checkDocVersion(code ?? ''),
    enabled: Boolean(code),
    retry: false,
  });

  if (isLoading || isCheckLoading) {
    return null;
  }

  if (docCheck) {
    return <VersionCheckCard check={docCheck} isAuthenticated={isAuthenticated} />;
  }

  if (!isAuthenticated) {
    // Preserve the scanned target through login — after signing in the operator lands straight
    // back on this entity, not on the desktop home page.
    return <Navigate to={`/login?redirect=${encodeURIComponent(`/s/${code ?? ''}`)}`} replace />;
  }
  if (user?.passwordChangeRequired) {
    // PLT-1 (SPEC.md §5.3): an expired or temporary password is changed first — this route has no
    // ProtectedRoute — and the scanned target is kept through the change and the new sign-in.
    return <Navigate to={`${CHANGE_PASSWORD_PATH}?redirect=${encodeURIComponent(`/s/${code ?? ''}`)}`} replace />;
  }

  return (
    <MobileShell>
      <ResolvedEntity code={code ?? ''} />
    </MobileShell>
  );
}

// DOC-5: "✔ CURRENT — v3.0 effective 01-Aug-2026" / "✘ OBSOLETE — current version is v4.0".
function VersionCheckCard({ check, isAuthenticated }: { check: DocVersionCheckData; isAuthenticated: boolean }) {
  const isCurrent = check.status === 'current';
  return (
    <div className="min-h-screen bg-neutral-50">
      <main className="mx-auto w-full max-w-md p-4">
        <div
          className={`rounded-lg border-2 p-6 text-center shadow-sm ${
            isCurrent ? 'border-success-500 bg-success-50' : 'border-danger-500 bg-danger-50'
          }`}
        >
          <p className={`text-4xl font-bold ${isCurrent ? 'text-success-600' : 'text-danger-600'}`}>
            {isCurrent ? '✔ CURRENT' : '✘ OBSOLETE'}
          </p>
          <p className="mt-3 text-sm font-medium text-neutral-900">{check.docNumber}</p>
          {isCurrent ? (
            <p className="mt-1 text-sm text-neutral-700">
              v{check.scannedVersion}
              {check.scannedEffectiveDate ? ` — effective ${formatDateInZone(check.scannedEffectiveDate, check.timeZone)}` : ''}
            </p>
          ) : (
            <p className="mt-1 text-sm text-neutral-700">
              This printed copy is v{check.scannedVersion}.
              {check.currentVersion
                ? ` The current version is v${check.currentVersion} — destroy this copy and reprint.`
                : ' No version is currently effective.'}
            </p>
          )}
        </div>
        <div className="mt-4 text-center">
          {isAuthenticated ? (
            <Link to={`/documents/${check.documentId}`} className="text-sm text-neutral-600 hover:underline">
              Open the document
            </Link>
          ) : (
            <Link
              to={`/login?redirect=${encodeURIComponent(`/documents/${check.documentId}`)}`}
              className="text-sm text-neutral-600 hover:underline"
            >
              Log in to open the document
            </Link>
          )}
        </div>
      </main>
    </div>
  );
}

function ResolvedEntity({ code }: { code: string }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ['qr-resolve', code],
    queryFn: () => resolveQrCode(code),
    enabled: code.length > 0,
    retry: false,
  });

  if (isLoading) {
    return <p className="text-sm text-neutral-500">Resolving code…</p>;
  }
  if (error || !data) {
    return (
      <div className="rounded-md border border-danger-200 bg-danger-50 p-4">
        <p className="text-sm font-medium text-danger-700">
          {extractErrorMessage(error) ?? 'This code could not be resolved.'}
        </p>
        <p className="mt-1 text-xs text-danger-600">Check that you are logged into the right site, or contact QA.</p>
      </div>
    );
  }

  // EQP-3: equipment scans render the real status card; every other entity type still gets the
  // generic stub until its own module lands.
  if (data.entityType === 'Equipment') {
    return (
      <>
        {/* CHG-8: shop-floor users see that the equipment is under change (no link — they may lack access). */}
        <div className="mb-3">
          <ChangeInProgressBanner entityType="Equipment" entityId={data.entityId} linkToRequests={false} />
        </div>
        <EquipmentStatusCard equipmentId={data.entityId} />
        <ReportDeviationLink code={code} />
      </>
    );
  }

  // QRX-1: room scans render the cleaning status card.
  if (data.entityType === 'Room') {
    return (
      <>
        <RoomStatusCard roomId={data.entityId} />
        <ReportDeviationLink code={code} />
      </>
    );
  }

  // QRX-2: material lot scans render the status-verification card.
  if (data.entityType === 'MaterialLot') {
    return (
      <>
        <MaterialLotStatusCard lotId={data.entityId} />
        <ReportDeviationLink code={code} />
      </>
    );
  }

  // TRN-8: trainer-led session scans render the mark-my-attendance card.
  if (data.entityType === 'TrainingSession') {
    return <TrainingSessionCard sessionId={data.entityId} />;
  }

  return (
    <div className="rounded-lg border border-neutral-200 bg-surface p-4 shadow-sm">
      <p className="text-xs uppercase tracking-wide text-neutral-400">{data.entityType}</p>
      <h1 className="mt-1 text-lg font-semibold text-neutral-900">{data.entityCode}</h1>
      <p className="text-sm text-neutral-600">{data.entityName}</p>
      <p className="mt-4 rounded bg-neutral-100 px-3 py-2 text-xs text-neutral-500">
        The {data.entityType} mobile view arrives with its module in Phase 1.
      </p>
    </div>
  );
}

// DEV-2: every equipment / room / lot status card offers "Report deviation", pre-filled with the
// scanned entity. Reporting needs only a signed-in user (DEV-1).
function ReportDeviationLink({ code }: { code: string }) {
  return (
    <Link
      to={`/s/${code}/report-deviation`}
      className="mt-4 block w-full rounded-lg border border-danger-300 bg-surface px-4 py-3 text-center text-sm font-semibold text-danger-700 shadow-sm hover:bg-danger-50"
    >
      Report deviation
    </Link>
  );
}
