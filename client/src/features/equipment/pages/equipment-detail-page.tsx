import { EquipmentStatus, manualEquipmentStatusTransitions } from '@pharmaqms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { Button, ButtonLink } from '../../../components/ui/button';
import { Card, CardHeader } from '../../../components/ui/card';
import { Textarea } from '../../../components/ui/form-controls';
import { HistoryTab } from '../../../components/ui/history-tab';
import { SignaturesCard } from '../../../components/ui/signatures-card';
import { PageHeader } from '../../../components/ui/page-header';
import { extractErrorMessage } from '../../../lib/api-error';
import {
  downloadEquipmentHistoryReport,
  downloadEquipmentLabel,
  fetchEquipment,
  transitionEquipmentStatus,
} from '../../../lib/equipment-api';
import { EQUIPMENT_STATUS_TONE, toneFor } from '../../../lib/status-tone';
import { ChangeInProgressBanner } from '../../change-control/components/change-in-progress-banner';
import { CalibrationPanel } from '../components/calibration-panel';
import { EquipmentUtilizationPanel } from '../components/equipment-utilization-panel';
import { LogbookPanel } from '../components/logbook-panel';
import { MaintenanceTaskPanel } from '../components/maintenance-task-panel';
import { PmPanel } from '../components/pm-panel';
import { QualificationPanel } from '../components/qualification-panel';

// EQP-1/EQP-2: equipment detail — metadata, QR label downloads, status transitions (explicit
// map, never a direct field write), and the mandatory HistoryTab.
export function EquipmentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  const { data: equipment, isLoading } = useQuery({
    queryKey: ['equipment', id],
    queryFn: () => fetchEquipment(id as string),
    enabled: Boolean(id),
  });

  const transitionMutation = useMutation({
    mutationFn: (status: EquipmentStatus) => transitionEquipmentStatus(id as string, { status, reason: reason.trim() }),
    onSuccess: () => {
      setReason('');
      void queryClient.invalidateQueries({ queryKey: ['equipment', id] });
      void queryClient.invalidateQueries({ queryKey: ['audit-history', 'Equipment', id] });
    },
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to change status.'),
  });

  if (isLoading || !equipment) {
    return <p className="text-sm text-neutral-500">Loading…</p>;
  }

  // EQP-1 / EQP-5: only the moves a user may make by hand (Do Not Use is set and cleared by QA's
  // calibration decisions; quarantined equipment can only be retired here).
  const allowedTransitions = manualEquipmentStatusTransitions(equipment.status);

  return (
    <div className="space-y-6">
      <PageHeader
        backTo={{ to: '/equipment', label: 'Equipment' }}
        eyebrow={`${equipment.equipmentCode} — ${toneFor(EQUIPMENT_STATUS_TONE, equipment.status).label}`}
        title={equipment.name}
        description={
          <>
            {equipment.location}
            {equipment.make ? ` — ${equipment.make}` : ''}
            {equipment.modelName ? ` ${equipment.modelName}` : ''}
            {equipment.isGmpCritical ? ' — GMP-critical' : ''}
          </>
        }
        actions={
          equipment.qr && (
            <>
              <Button type="button" variant="secondary" onClick={() => void downloadEquipmentLabel(equipment.qr!.code, 'single')}>
                Single label PDF
              </Button>
              <Button type="button" variant="secondary" onClick={() => void downloadEquipmentLabel(equipment.qr!.code, 'a4')}>
                A4 sheet PDF
              </Button>
              <ButtonLink to={`/s/${equipment.qr.code}`} variant="secondary">
                Open mobile view
              </ButtonLink>
            </>
          )
        }
      />

      {/* CHG-8 */}
      <ChangeInProgressBanner entityType="Equipment" entityId={equipment.id} />

      <div className="flex justify-end">
        <Button type="button" variant="secondary" onClick={() => void downloadEquipmentHistoryReport(equipment.id)}>
          Download history report
        </Button>
      </div>

      {error && <p className="text-sm text-danger-600">{error}</p>}

      {allowedTransitions.length > 0 && (
        <Card>
          <CardHeader title="Change status" />
          <Textarea
            aria-label="Reason for status change"
            placeholder="Reason for this status change (required — recorded in the audit trail)…"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={2}
            className="mt-2"
          />
          <div className="mt-2 flex gap-2">
            {allowedTransitions.map((status) => {
              // Iron Rule 3: Retired is terminal — no un-retiring, a returned-to-service
              // instrument gets a new record. A native confirm() is a deliberate extra click of
              // friction before an irreversible transition, distinct from the reversible ones
              // above (Active <-> Under Maintenance/Under Qualification) which fire immediately.
              const isTerminal = status === EquipmentStatus.RETIRED;
              return (
                <Button
                  key={status}
                  type="button"
                  variant={isTerminal ? 'danger' : 'secondary'}
                  onClick={() => {
                    if (isTerminal && !window.confirm('Retire this equipment? This cannot be undone — a returned-to-service instrument must be entered as a new record.')) {
                      return;
                    }
                    transitionMutation.mutate(status);
                  }}
                  // SPEC §5.1: a status change on a live record needs a reason.
                  disabled={transitionMutation.isPending || !reason.trim()}
                >
                  {toneFor(EQUIPMENT_STATUS_TONE, status).label}
                </Button>
              );
            })}
          </div>
        </Card>
      )}

      <CalibrationPanel equipmentId={equipment.id} equipmentLabel={`${equipment.equipmentCode} — ${equipment.name}`} equipmentStatus={equipment.status} />

      <QualificationPanel equipmentId={equipment.id} />

      <PmPanel equipmentId={equipment.id} />

      <LogbookPanel equipmentId={equipment.id} />

      <MaintenanceTaskPanel equipmentId={equipment.id} />

      <EquipmentUtilizationPanel equipmentId={equipment.id} />

      {/* PLT-3: calibration verification, QA disposition, PM completion and maintenance verification sign this equipment. */}
      <SignaturesCard entityType="Equipment" entityId={equipment.id} />

      <Card>
        <HistoryTab entityType="Equipment" entityId={equipment.id} />
      </Card>
    </div>
  );
}
