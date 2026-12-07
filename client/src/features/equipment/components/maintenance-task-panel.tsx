import { SignatureMeaning } from '@pharmaqms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Button } from '../../../components/ui/button';
import { Textarea } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { Modal } from '../../../components/ui/modal';
import { SignatureDialog } from '../../../components/ui/signature-dialog';
import { StatusBadge } from '../../../components/ui/badge';
import { useAuth } from '../../auth/context/auth-context';
import { extractErrorMessage } from '../../../lib/api-error';
import { signaturesQueryKey } from '../../../lib/esign-api';
import { closeMaintenanceTask, fetchMaintenanceTasksForEquipment, verifyMaintenanceTask } from '../../../lib/equipment-api';
import { MAINTENANCE_TASK_STATUS_TONE, toneFor } from '../../../lib/status-tone';
import { formatDate } from '../../../lib/tenant-time';

const EDIT_PERMISSION = 'equipment:edit';
const APPROVE_PERMISSION = 'equipment:approve';

// EQP-7: maintenance tasks auto-created from breakdown reports, scoped to this equipment.
export function MaintenanceTaskPanel({ equipmentId }: { equipmentId: string }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [closingTaskId, setClosingTaskId] = useState<string | null>(null);
  const [completionNote, setCompletionNote] = useState('');
  const [verifyingTaskId, setVerifyingTaskId] = useState<string | null>(null);

  const canEdit = user?.permissions.includes(EDIT_PERMISSION) ?? false;
  const canApprove = user?.permissions.includes(APPROVE_PERMISSION) ?? false;

  const { data: tasks } = useQuery({
    queryKey: ['maintenance-tasks', equipmentId],
    queryFn: () => fetchMaintenanceTasksForEquipment(equipmentId),
  });

  function invalidate(): void {
    void queryClient.invalidateQueries({ queryKey: ['maintenance-tasks', equipmentId] });
    void queryClient.invalidateQueries({ queryKey: ['audit-history', 'Equipment', equipmentId] });
    void queryClient.invalidateQueries({ queryKey: signaturesQueryKey('Equipment', equipmentId) });
  }

  const closeMutation = useMutation({
    mutationFn: () => closeMaintenanceTask(closingTaskId as string, completionNote),
    onSuccess: () => {
      setClosingTaskId(null);
      setCompletionNote('');
      invalidate();
    },
    onError: (err) => {
      setClosingTaskId(null);
      setError(extractErrorMessage(err) ?? 'Failed to close the maintenance task.');
    },
  });

  const verifyMutation = useMutation({
    mutationFn: (signingToken: string) => verifyMaintenanceTask(verifyingTaskId as string, signingToken),
    onSuccess: () => {
      setVerifyingTaskId(null);
      invalidate();
    },
    onError: (err) => {
      setVerifyingTaskId(null);
      setError(extractErrorMessage(err) ?? 'Failed to verify the maintenance task.');
    },
  });

  function handleCloseSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    closeMutation.mutate();
  }

  return (
    <section className="space-y-3 rounded-lg border border-neutral-200 bg-surface p-5 shadow-card">
      <h2 className="text-sm font-semibold text-neutral-900">Maintenance tasks</h2>
      {error && <p className="text-sm text-danger-600">{error}</p>}

      {!tasks || tasks.length === 0 ? (
        <p className="text-sm text-neutral-500">No maintenance tasks yet.</p>
      ) : (
        <ul className="space-y-2 text-sm">
          {tasks.map((task) => (
            <li key={task.id} className="rounded-md border border-neutral-200 bg-surface px-3 py-2">
              <p className="flex items-center gap-2">
                <StatusBadge {...toneFor(MAINTENANCE_TASK_STATUS_TONE, task.status)} /> — created {formatDate(task.createdAt)}
              </p>
              {task.engineerCompletionNote && <p className="text-xs text-neutral-500">Engineer note: {task.engineerCompletionNote}</p>}
              {task.verificationNote && <p className="text-xs text-neutral-500">Verification note: {task.verificationNote}</p>}
              {canEdit && task.status === 'open' && (
                <Button type="button" variant="secondary" size="sm" className="mt-1" onClick={() => setClosingTaskId(task.id)}>
                  Close (completion note)
                </Button>
              )}
              {/* EQP-7: verification is a second person's check — never by the engineer who completed it. */}
              {canApprove && task.status === 'pending_verification' && task.completedByUserId !== user?.userId && (
                <Button type="button" variant="secondary" size="sm" className="mt-1" onClick={() => setVerifyingTaskId(task.id)}>
                  Verify
                </Button>
              )}
              {canApprove && task.status === 'pending_verification' && task.completedByUserId === user?.userId && (
                <p className="mt-1 text-xs text-neutral-600">You completed this task, so another user must verify it.</p>
              )}
            </li>
          ))}
        </ul>
      )}

      {closingTaskId && (
        <Modal title="Close maintenance task" onClose={() => setClosingTaskId(null)}>
          <form onSubmit={handleCloseSubmit} className="space-y-3">
            <FormField label="Completion note" htmlFor="maintenance-completion-note" required>
              <Textarea id="maintenance-completion-note" value={completionNote} onChange={(event) => setCompletionNote(event.target.value)} required rows={3} />
            </FormField>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setClosingTaskId(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={!completionNote.trim()} isLoading={closeMutation.isPending}>
                Close task
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {verifyingTaskId && (
        <SignatureDialog
          meaning={SignatureMeaning.VERIFIED_BY}
          onSign={async (token) => {
            await verifyMutation.mutateAsync(token);
          }}
          onCancel={() => setVerifyingTaskId(null)}
        />
      )}
    </section>
  );
}
