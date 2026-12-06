import { CalibrationStatus } from '@pharmaqms/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, CheckCircle2, Settings2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { StatusBadge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Card, CardHeader } from '../../../components/ui/card';
import { EmptyState } from '../../../components/ui/empty-state';
import { MiniBarChart, type MiniBarChartDatum } from '../../../components/ui/mini-bar-chart';
import { Modal } from '../../../components/ui/modal';
import { PageHeader } from '../../../components/ui/page-header';
import { Skeleton } from '../../../components/ui/skeleton';
import { useAuth } from '../../auth/context/auth-context';
import { GettingStartedChecklist } from '../components/getting-started-checklist';
import { fetchCalibrationDue } from '../../../lib/equipment-api';
import { fetchOverdueTraining } from '../../../lib/training-api';
import { fetchReviewDue } from '../../../lib/documents-api';
import { fetchCalibrationAgencies } from '../../../lib/calibration-agency-api';
import { fetchRejectedMaterialLots } from '../../../lib/material-lot-api';
import { fetchRoomCleaningDue } from '../../../lib/room-api';
import { fetchMyPendingTasks } from '../../../lib/workflow-api';
import { workflowRecordLabel } from '../../../lib/workflow-labels';
import { fetchCapas, fetchDeviations } from '../../../lib/quality-api';
import { formatDueRelative, formatRelative } from '../../../lib/relative-time';
import { loadDashboardPreferences, saveDashboardPreferences, type WidgetPreference } from '../../../lib/dashboard-preferences';
import { formatDate } from '../../../lib/tenant-time';

const MAX_ROWS = 5;

// Stable ids for the personalization feature below — never reuse/rename an id, since it's
// persisted (device-local) in a returning user's localStorage.
const WIDGET_IDS = [
  'pending-approvals',
  'overdue-calibrations',
  'training-overdue',
  'documents-review-due',
  'overdue-room-cleaning',
  'rejected-material-lots',
  'expired-agency-accreditation',
  'overdue-deviations',
  'overdue-capas',
] as const;

const WIDGET_LABELS: Record<(typeof WIDGET_IDS)[number], string> = {
  'pending-approvals': 'Pending approvals',
  'overdue-calibrations': 'Overdue calibrations',
  'training-overdue': 'Training overdue',
  'documents-review-due': 'Documents due for periodic review',
  'overdue-room-cleaning': 'Overdue room cleaning',
  'rejected-material-lots': 'Rejected material lots',
  'expired-agency-accreditation': 'Expired agency accreditation',
  'overdue-deviations': 'Overdue deviations',
  'overdue-capas': 'Overdue CAPAs',
};

// Buckets a list of ISO due-date strings by how overdue they are — a lightweight severity
// breakdown computed entirely from data each widget already fetches (no new endpoint). Null/
// undefined dates are skipped rather than counted, since "overdue" without a due date shouldn't
// happen but isn't worth throwing over.
function severityBreakdown(dueDates: Array<string | null | undefined>): MiniBarChartDatum[] {
  const now = Date.now();
  let fresh = 0;
  let mid = 0;
  let old = 0;
  for (const due of dueDates) {
    if (!due) continue;
    const daysOverdue = Math.floor((now - new Date(due).getTime()) / 86_400_000);
    if (daysOverdue <= 7) fresh += 1;
    else if (daysOverdue <= 30) mid += 1;
    else old += 1;
  }
  return [
    { label: '1–7 days', count: fresh, tone: 'warning' },
    { label: '8–30 days', count: mid, tone: 'danger' },
    { label: '30+ days', count: old, tone: 'danger' },
  ];
}

function DashboardCard({
  title,
  count,
  viewAllTo,
  emptyLabel,
  isLoading,
  breakdown,
  children,
}: {
  title: string;
  count: number;
  viewAllTo: string;
  emptyLabel: string;
  isLoading: boolean;
  breakdown?: MiniBarChartDatum[];
  children: ReactNode;
}) {
  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            {title}
            <StatusBadge tone={count > 0 ? 'danger' : 'neutral'} label={`(${count})`} />
          </span>
        }
        actions={
          <Link to={viewAllTo} className="text-xs font-medium text-neutral-500 hover:text-neutral-700">
            View all
          </Link>
        }
      />
      {isLoading ? (
        <div className="mt-2 space-y-2">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : count === 0 ? (
        <div className="mt-2">
          <EmptyState icon={CheckCircle2} title={emptyLabel} />
        </div>
      ) : (
        <>
          {breakdown && (
            <div className="mt-2 border-b border-neutral-100 pb-2">
              <MiniBarChart data={breakdown} />
            </div>
          )}
          <ul className="mt-2 space-y-1 text-sm">{children}</ul>
        </>
      )}
    </Card>
  );
}

function CustomizeDashboardDialog({
  preferences,
  permittedIds,
  onMove,
  onToggleHidden,
  onClose,
}: {
  preferences: WidgetPreference[];
  permittedIds: Set<string>;
  onMove: (id: string, direction: -1 | 1) => void;
  onToggleHidden: (id: string) => void;
  onClose: () => void;
}) {
  const visible = preferences.filter((p) => permittedIds.has(p.id));

  return (
    <Modal title="Customize dashboard" description="Show, hide, and reorder the widgets on your QA home page." onClose={onClose} widthClassName="max-w-md">
      <ul className="space-y-1">
        {visible.map((pref, index) => (
          <li key={pref.id} className="flex items-center gap-2 rounded px-2 py-1.5 hover:bg-neutral-50">
            <label className="flex flex-1 items-center gap-2 text-sm text-neutral-700">
              <input type="checkbox" checked={!pref.hidden} onChange={() => onToggleHidden(pref.id)} />
              {WIDGET_LABELS[pref.id as keyof typeof WIDGET_LABELS]}
            </label>
            <button
              type="button"
              aria-label={`Move ${WIDGET_LABELS[pref.id as keyof typeof WIDGET_LABELS]} up`}
              disabled={index === 0}
              onClick={() => onMove(pref.id, -1)}
              className="rounded p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 disabled:opacity-30"
            >
              <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label={`Move ${WIDGET_LABELS[pref.id as keyof typeof WIDGET_LABELS]} down`}
              disabled={index === visible.length - 1}
              onClick={() => onMove(pref.id, 1)}
              className="rounded p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 disabled:opacity-30"
            >
              <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex justify-end">
        <Button type="button" variant="secondary" size="sm" onClick={onClose}>
          Done
        </Button>
      </div>
    </Modal>
  );
}

// SPEC.md §8 item 13: QA home dashboard — pending approvals, overdue calibrations, training
// overdue, documents due for periodic review, each drilling into its own already-built module
// page. Purely a client-side aggregation of PLT-4/EQP-4/TRN-5/DOC-6's existing dashboard-feed
// endpoints — no new backend endpoint needed. Each widget is gated on the permission its own
// full-list page already requires (workflow pending-tasks needs none), same pattern as the
// Tenants nav link's isPlatformAdmin gate in desktop-shell.tsx.
export function QaHomePage() {
  const { user } = useAuth();
  const permissions = user?.permissions ?? [];

  const canViewEquipment = permissions.includes('equipment:view');
  const canViewTraining = permissions.includes('training:view');
  const canViewDocuments = permissions.includes('documents:view');
  const canViewRooms = permissions.includes('rooms:view');
  const canViewMaterials = permissions.includes('materials:view');
  const canViewDeviations = permissions.includes('deviations:view');
  const canViewCapa = permissions.includes('capa:view');

  const [preferences, setPreferences] = useState<WidgetPreference[]>(() => loadDashboardPreferences([...WIDGET_IDS]));
  const [showCustomize, setShowCustomize] = useState(false);

  function updatePreferences(next: WidgetPreference[]): void {
    setPreferences(next);
    saveDashboardPreferences(next);
  }

  function moveWidget(id: string, direction: -1 | 1): void {
    const index = preferences.findIndex((p) => p.id === id);
    const targetIndex = index + direction;
    if (index === -1 || targetIndex < 0 || targetIndex >= preferences.length) return;
    const next = [...preferences];
    [next[index], next[targetIndex]] = [next[targetIndex], next[index]];
    updatePreferences(next);
  }

  function toggleHidden(id: string): void {
    updatePreferences(preferences.map((p) => (p.id === id ? { ...p, hidden: !p.hidden } : p)));
  }

  const { data: pendingTasks, isLoading: pendingLoading } = useQuery({
    queryKey: ['my-pending-tasks'],
    queryFn: fetchMyPendingTasks,
  });

  const { data: calibrationDue, isLoading: calibrationLoading } = useQuery({
    queryKey: ['calibration-due'],
    queryFn: fetchCalibrationDue,
    enabled: canViewEquipment,
  });

  const { data: trainingOverdue, isLoading: trainingLoading } = useQuery({
    queryKey: ['training-overdue'],
    queryFn: fetchOverdueTraining,
    enabled: canViewTraining,
  });

  const { data: reviewDue, isLoading: reviewLoading } = useQuery({
    queryKey: ['documents-review-due'],
    queryFn: fetchReviewDue,
    enabled: canViewDocuments,
  });

  const { data: roomCleaningDue, isLoading: roomCleaningLoading } = useQuery({
    queryKey: ['room-cleaning-due'],
    queryFn: fetchRoomCleaningDue,
    enabled: canViewRooms,
  });

  // DEV-7 / CAPA-5: QA dashboard widgets for overdue investigations and CAPAs.
  const { data: overdueDeviations, isLoading: overdueDeviationsLoading } = useQuery({
    queryKey: ['deviations', { overdue: true }, 'dashboard'],
    queryFn: () => fetchDeviations({ overdue: true }, 1, MAX_ROWS),
    enabled: canViewDeviations,
  });
  const { data: overdueCapas, isLoading: overdueCapasLoading } = useQuery({
    queryKey: ['capas', { overdue: true }, 'dashboard'],
    queryFn: () => fetchCapas({ overdue: true }, 1, MAX_ROWS),
    enabled: canViewCapa,
  });

  const { data: rejectedLots, isLoading: rejectedLotsLoading } = useQuery({
    queryKey: ['material-lots-rejected'],
    queryFn: fetchRejectedMaterialLots,
    enabled: canViewMaterials,
  });

  // EQP-11 (d): a warning-only widget — expired accreditation never blocks anything, it's
  // surfaced here purely so QA notices and follows up with the agency.
  const { data: calibrationAgencies, isLoading: calibrationAgenciesLoading } = useQuery({
    queryKey: ['calibration-agencies'],
    queryFn: fetchCalibrationAgencies,
    enabled: canViewEquipment,
  });

  const overdueCalibrations = (calibrationDue ?? []).filter((entry) => entry.calibrationStatus === CalibrationStatus.OVERDUE);
  const overdueRoomCleanings = (roomCleaningDue ?? []).filter((entry) => entry.cleaningStatus === CalibrationStatus.OVERDUE);
  const expiredAgencies = (calibrationAgencies ?? []).filter(
    (agency) => agency.accreditationValidUntil !== null && new Date(agency.accreditationValidUntil) < new Date(),
  );

  const widgets: Partial<Record<(typeof WIDGET_IDS)[number], { permitted: boolean; node: ReactNode }>> = {
    'pending-approvals': {
      permitted: true,
      node: (
        <DashboardCard
          title="Pending approvals"
          count={pendingTasks?.length ?? 0}
          viewAllTo="/workflow/pending-tasks"
          emptyLabel="Nothing awaiting your action."
          isLoading={pendingLoading}
        >
          {(pendingTasks ?? []).slice(0, MAX_ROWS).map((task) => (
            <li key={task.id}>
              <Link to={`/workflow/instances/${task.id}`} className="font-medium text-brand-700 hover:underline">
                {workflowRecordLabel(task)}
              </Link>
              <span className="text-neutral-500"> — {task.currentStep?.name ?? '—'}</span>
            </li>
          ))}
        </DashboardCard>
      ),
    },
    'overdue-calibrations': {
      permitted: canViewEquipment,
      node: (
        <DashboardCard
          title="Overdue calibrations"
          count={overdueCalibrations.length}
          viewAllTo="/equipment/calibration/due"
          emptyLabel="No equipment is overdue for calibration."
          isLoading={calibrationLoading}
          breakdown={severityBreakdown(overdueCalibrations.map((entry) => entry.nextDueDate))}
        >
          {overdueCalibrations.slice(0, MAX_ROWS).map((entry) => (
            <li key={entry.equipmentId}>
              <Link to={`/equipment/${entry.equipmentId}`} className="font-medium text-brand-700 hover:underline">
                {entry.equipmentCode} — {entry.equipmentName}
              </Link>
              <span className="text-neutral-500">
                {' '}
                — due {formatDate(entry.nextDueDate)} ({formatDueRelative(entry.nextDueDate)})
              </span>
            </li>
          ))}
        </DashboardCard>
      ),
    },
    'training-overdue': {
      permitted: canViewTraining,
      node: (
        <DashboardCard
          title="Training overdue"
          count={trainingOverdue?.length ?? 0}
          viewAllTo="/training/overdue"
          emptyLabel="No overdue training."
          isLoading={trainingLoading}
          breakdown={severityBreakdown((trainingOverdue ?? []).map((assignment) => assignment.dueDate))}
        >
          {(trainingOverdue ?? []).slice(0, MAX_ROWS).map((assignment) => (
            <li key={assignment.id}>
              <Link to={`/training/employees/${assignment.userId}`} className="font-medium text-brand-700 hover:underline">
                {assignment.userFullName}
              </Link>
              <span className="text-neutral-500"> — {assignment.docNumber}</span>
            </li>
          ))}
        </DashboardCard>
      ),
    },
    'documents-review-due': {
      permitted: canViewDocuments,
      node: (
        <DashboardCard
          title="Documents due for periodic review"
          count={reviewDue?.length ?? 0}
          viewAllTo="/documents/review-due"
          emptyLabel="No documents are due for periodic review."
          isLoading={reviewLoading}
        >
          {(reviewDue ?? []).slice(0, MAX_ROWS).map((document) => (
            <li key={document.id}>
              <Link to={`/documents/${document.id}`} className="font-medium text-brand-700 hover:underline">
                {document.docNumber}
              </Link>
              <span className="text-neutral-500"> — {document.title}</span>
            </li>
          ))}
        </DashboardCard>
      ),
    },
    'overdue-room-cleaning': {
      permitted: canViewRooms,
      node: (
        <DashboardCard
          title="Overdue room cleaning"
          count={overdueRoomCleanings.length}
          viewAllTo="/rooms/cleaning/due"
          emptyLabel="No rooms are overdue for cleaning."
          isLoading={roomCleaningLoading}
          breakdown={severityBreakdown(overdueRoomCleanings.map((entry) => entry.nextDueDate))}
        >
          {overdueRoomCleanings.slice(0, MAX_ROWS).map((entry) => (
            <li key={entry.roomId}>
              <Link to={`/rooms/${entry.roomId}`} className="font-medium text-brand-700 hover:underline">
                {entry.roomCode} — {entry.roomName}
              </Link>
              <span className="text-neutral-500">
                {' '}
                — due {formatDate(entry.nextDueDate)} ({formatDueRelative(entry.nextDueDate)})
              </span>
            </li>
          ))}
        </DashboardCard>
      ),
    },
    'rejected-material-lots': {
      permitted: canViewMaterials,
      node: (
        <DashboardCard
          title="Rejected material lots"
          count={rejectedLots?.length ?? 0}
          viewAllTo="/materials"
          emptyLabel="No rejected material lots."
          isLoading={rejectedLotsLoading}
        >
          {(rejectedLots ?? []).slice(0, MAX_ROWS).map((entry) => (
            <li key={entry.lotId}>
              <Link to={`/materials/${entry.lotId}`} className="font-medium text-brand-700 hover:underline">
                {entry.lotCode} — {entry.materialName}
              </Link>
            </li>
          ))}
        </DashboardCard>
      ),
    },
    'expired-agency-accreditation': {
      permitted: canViewEquipment,
      node: (
        <DashboardCard
          title="Expired agency accreditation"
          count={expiredAgencies.length}
          viewAllTo="/equipment/calibration-agencies"
          emptyLabel="No calibration agency accreditation has expired."
          isLoading={calibrationAgenciesLoading}
        >
          {expiredAgencies.slice(0, MAX_ROWS).map((agency) => (
            <li key={agency.id}>
              <Link to={`/equipment/calibration-agencies/${agency.id}`} className="font-medium text-brand-700 hover:underline">
                {agency.name}
              </Link>
              <span className="text-neutral-500">
                {' '}
                — expired {formatDate(agency.accreditationValidUntil)} ({formatRelative(agency.accreditationValidUntil!)})
              </span>
            </li>
          ))}
        </DashboardCard>
      ),
    },
  };

  widgets['overdue-deviations'] = {
    permitted: canViewDeviations,
    node: (
      <DashboardCard
        title="Overdue deviations"
        count={overdueDeviations?.meta.total ?? 0}
        viewAllTo="/quality/deviations"
        emptyLabel="No deviation investigations are overdue."
        isLoading={overdueDeviationsLoading}
      >
        {(overdueDeviations?.data ?? []).map((deviation) => (
          <li key={deviation.id}>
            <Link to={`/quality/deviations/${deviation.id}`} className="font-medium text-brand-700 hover:underline">
              {deviation.deviationNumber} — {deviation.title}
            </Link>
            <span className="text-neutral-500"> — due {deviation.dueDate?.slice(0, 10)}</span>
          </li>
        ))}
      </DashboardCard>
    ),
  };
  widgets['overdue-capas'] = {
    permitted: canViewCapa,
    node: (
      <DashboardCard
        title="Overdue CAPAs"
        count={overdueCapas?.meta.total ?? 0}
        viewAllTo="/quality/capa"
        emptyLabel="No CAPAs, actions or effectiveness checks are overdue."
        isLoading={overdueCapasLoading}
      >
        {(overdueCapas?.data ?? []).map((capa) => (
          <li key={capa.id}>
            <Link to={`/quality/capa/${capa.id}`} className="font-medium text-brand-700 hover:underline">
              {capa.capaNumber} — {capa.title}
            </Link>
            <span className="text-neutral-500"> — owner {capa.ownerName}</span>
          </li>
        ))}
      </DashboardCard>
    ),
  };

  const permittedIds = new Set(Object.entries(widgets).filter(([, w]) => w?.permitted).map(([id]) => id));
  const visiblePreferences = preferences.filter((p) => permittedIds.has(p.id) && !p.hidden);

  return (
    <div className="space-y-6">
      <PageHeader
        title="QA home"
        actions={
          <Button type="button" variant="ghost" size="sm" onClick={() => setShowCustomize(true)}>
            <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
            Customize
          </Button>
        }
      />

      <GettingStartedChecklist
        canViewDocuments={canViewDocuments}
        canViewEquipment={canViewEquipment}
        canViewRooms={canViewRooms}
        canViewMaterials={canViewMaterials}
      />

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {visiblePreferences.map((pref) => (
          <div key={pref.id}>{widgets[pref.id as keyof typeof widgets]!.node}</div>
        ))}
      </div>

      {showCustomize && (
        <CustomizeDashboardDialog
          preferences={preferences}
          permittedIds={permittedIds}
          onMove={moveWidget}
          onToggleHidden={toggleHidden}
          onClose={() => setShowCustomize(false)}
        />
      )}
    </div>
  );
}
