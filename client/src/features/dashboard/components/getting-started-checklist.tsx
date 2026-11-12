import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Circle, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Card } from '../../../components/ui/card';
import { fetchDocuments } from '../../../lib/documents-api';
import { fetchEquipmentList } from '../../../lib/equipment-api';
import { fetchMaterialLotList } from '../../../lib/material-lot-api';
import { loadOnboardingStatus, saveOnboardingStatus } from '../../../lib/onboarding-preferences';
import { fetchRoomList } from '../../../lib/room-api';

interface ChecklistStep {
  id: string;
  label: string;
  to: string;
  permitted: boolean;
  total: number | undefined;
}

export interface GettingStartedChecklistProps {
  canViewDocuments: boolean;
  canViewEquipment: boolean;
  canViewRooms: boolean;
  canViewMaterials: boolean;
}

// A one-time nudge for a genuinely fresh tenant (SPEC.md has no requirement ID for this — it's
// a pure UX addition, not a regulated feature). "Fresh" is judged once, the first time every
// permitted module's item count has loaded and every one of them is zero; the resulting
// active/done status is then pinned in localStorage so the checklist keeps tracking progress as
// steps complete one at a time, rather than disappearing the instant the first item is created.
export function GettingStartedChecklist({ canViewDocuments, canViewEquipment, canViewRooms, canViewMaterials }: GettingStartedChecklistProps) {
  const [status, setStatus] = useState(() => loadOnboardingStatus());

  const { data: documentsTotal } = useQuery({
    queryKey: ['getting-started-documents'],
    queryFn: () => fetchDocuments({ limit: 1 }).then((r) => r.meta.total),
    enabled: canViewDocuments && status !== 'done',
  });
  const { data: equipmentTotal } = useQuery({
    queryKey: ['getting-started-equipment'],
    queryFn: () => fetchEquipmentList({ limit: 1 }).then((r) => r.meta.total),
    enabled: canViewEquipment && status !== 'done',
  });
  const { data: roomsTotal } = useQuery({
    queryKey: ['getting-started-rooms'],
    queryFn: () => fetchRoomList({ limit: 1 }).then((r) => r.meta.total),
    enabled: canViewRooms && status !== 'done',
  });
  const { data: materialsTotal } = useQuery({
    queryKey: ['getting-started-materials'],
    queryFn: () => fetchMaterialLotList({ limit: 1 }).then((r) => r.meta.total),
    enabled: canViewMaterials && status !== 'done',
  });

  const steps: ChecklistStep[] = [
    { id: 'documents', label: 'Create your first document', to: '/documents/new', permitted: canViewDocuments, total: documentsTotal },
    { id: 'equipment', label: 'Add a piece of equipment', to: '/equipment/new', permitted: canViewEquipment, total: equipmentTotal },
    { id: 'rooms', label: 'Set up a room or area', to: '/rooms/new', permitted: canViewRooms, total: roomsTotal },
    { id: 'materials', label: 'Register a material lot', to: '/materials/new', permitted: canViewMaterials, total: materialsTotal },
  ].filter((step) => step.permitted);

  const allLoaded = steps.length > 0 && steps.every((step) => step.total !== undefined);
  const allDone = allLoaded && steps.every((step) => (step.total ?? 0) > 0);

  useEffect(() => {
    if (status !== 'unknown' || !allLoaded) return;
    const isFreshTenant = steps.every((step) => step.total === 0);
    const next = isFreshTenant ? 'active' : 'done';
    saveOnboardingStatus(next);
    setStatus(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only re-run when loading completes
  }, [allLoaded]);

  useEffect(() => {
    if (status === 'active' && allDone) {
      saveOnboardingStatus('done');
      setStatus('done');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only re-run when completion changes
  }, [allDone]);

  function dismiss(): void {
    saveOnboardingStatus('done');
    setStatus('done');
  }

  if (status !== 'active') return null;

  return (
    <Card>
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-sm font-semibold text-neutral-900">Getting started</h2>
          <p className="mt-0.5 text-xs text-neutral-500">A few first steps to populate your QMS.</p>
        </div>
        <button type="button" onClick={dismiss} aria-label="Dismiss getting-started checklist" className="text-neutral-400 hover:text-neutral-600">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <ul className="mt-3 space-y-2">
        {steps.map((step) => {
          const done = (step.total ?? 0) > 0;
          return (
            <li key={step.id} className="flex items-center gap-2 text-sm">
              {done ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-success-600" aria-hidden="true" />
              ) : (
                <Circle className="h-4 w-4 shrink-0 text-neutral-300" aria-hidden="true" />
              )}
              {done ? (
                <span className="text-neutral-500 line-through">{step.label}</span>
              ) : (
                <Link to={step.to} className="font-medium text-brand-700 hover:underline">
                  {step.label}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
