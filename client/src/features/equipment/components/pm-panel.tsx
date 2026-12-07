import { SignatureMeaning } from '@pharmaqms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Button } from '../../../components/ui/button';
import { Input, Textarea } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { TwoStepSignDialog } from '../../../components/ui/two-step-sign-dialog';
import { useAuth } from '../../auth/context/auth-context';
import { extractErrorMessage } from '../../../lib/api-error';
import { signaturesQueryKey } from '../../../lib/esign-api';
import { completePmTask, fetchPmPlan, fetchPmTasksForEquipment, upsertPmPlan } from '../../../lib/equipment-api';
import { formatDate } from '../../../lib/tenant-time';

const EDIT_PERMISSION = 'equipment:edit';

// EQP-9: preventive-maintenance plan + tasks for this equipment. Completion is a single-step
// e-signature (unlike EQP-7's separate engineer-completion + configurable QA-verification).
export function PmPanel({ equipmentId }: { equipmentId: string }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [completingTaskId, setCompletingTaskId] = useState<string | null>(null);
  const [completionNote, setCompletionNote] = useState('');
  const [completionStep, setCompletionStep] = useState<'note' | 'sign'>('note');

  const canEdit = user?.permissions.includes(EDIT_PERMISSION) ?? false;

  const { data: plan } = useQuery({ queryKey: ['pm-plan', equipmentId], queryFn: () => fetchPmPlan(equipmentId) });
  const { data: tasks } = useQuery({ queryKey: ['pm-tasks', equipmentId], queryFn: () => fetchPmTasksForEquipment(equipmentId) });

  function invalidate(): void {
    void queryClient.invalidateQueries({ queryKey: ['pm-plan', equipmentId] });
    void queryClient.invalidateQueries({ queryKey: ['pm-tasks', equipmentId] });
    void queryClient.invalidateQueries({ queryKey: ['equipment-status-card', equipmentId] });
    void queryClient.invalidateQueries({ queryKey: ['audit-history', 'Equipment', equipmentId] });
    void queryClient.invalidateQueries({ queryKey: signaturesQueryKey('Equipment', equipmentId) });
  }

  const planMutation = useMutation({
    mutationFn: (input: { frequencyMonths: number; checklistText: string; nextDueDate: string }) => upsertPmPlan(equipmentId, input),
    onSuccess: invalidate,
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to save PM plan.'),
  });

  const completeMutation = useMutation({
    mutationFn: (signingToken: string) => completePmTask(completingTaskId as string, signingToken, completionNote),
    onSuccess: () => {
      closeCompletionDialog();
      invalidate();
    },
    onError: (err) => {
      closeCompletionDialog();
      setError(extractErrorMessage(err) ?? 'Failed to complete PM task.');
    },
  });

  function closeCompletionDialog(): void {
    setCompletingTaskId(null);
    setCompletionStep('note');
    setCompletionNote('');
  }

  function handlePlanSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    planMutation.mutate({
      frequencyMonths: Number(form.get('frequencyMonths')),
      checklistText: String(form.get('checklistText') ?? ''),
      nextDueDate: String(form.get('nextDueDate') ?? ''),
    });
  }

  return (
    <section className="space-y-4 rounded-lg border border-neutral-200 bg-surface p-5 shadow-card">
      <h2 className="text-sm font-semibold text-neutral-900">Preventive maintenance</h2>
      {error && <p className="text-sm text-danger-600">{error}</p>}

      <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-4">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">Plan</h3>
        {plan ? (
          <p className="mt-1 text-sm text-neutral-700">
            Every {plan.frequencyMonths} month(s) — {plan.checklistText}. Next due {formatDate(plan.nextDueDate)}.
          </p>
        ) : (
          <p className="mt-1 text-sm text-neutral-500">No PM plan configured yet.</p>
        )}

        {canEdit && (
          <form onSubmit={handlePlanSubmit} className="mt-4 grid gap-4 sm:grid-cols-2">
            <FormField label="Frequency (months)" htmlFor="pm-frequency" required>
              <Input id="pm-frequency" name="frequencyMonths" type="number" min={1} required defaultValue={plan?.frequencyMonths} />
            </FormField>
            <FormField label="Next due date" htmlFor="pm-next-due" required>
              <Input id="pm-next-due" name="nextDueDate" type="date" required defaultValue={formatDate(plan?.nextDueDate, '')} />
            </FormField>
            <div className="sm:col-span-2">
              <FormField label="Checklist" htmlFor="pm-checklist" hint="What to check at each PM." required>
                <Textarea id="pm-checklist" name="checklistText" required defaultValue={plan?.checklistText} rows={2} />
              </FormField>
            </div>
            <Button type="submit" variant="primary" isLoading={planMutation.isPending} className="justify-self-end sm:col-span-2">
              {plan ? 'Update plan' : 'Create plan'}
            </Button>
          </form>
        )}
      </div>

      <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-4">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">Tasks</h3>
        {!tasks || tasks.length === 0 ? (
          <p className="mt-1 text-sm text-neutral-500">No PM tasks yet.</p>
        ) : (
          <ul className="mt-2 space-y-2 text-sm">
            {tasks.map((task) => (
              <li key={task.id} className="rounded-md border border-neutral-200 bg-surface px-3 py-2">
                <p>
                  Due {formatDate(task.dueDate)} — <span className="font-medium">{task.status === 'open' ? 'Open' : 'Completed'}</span>
                </p>
                {task.completionNote && <p className="text-xs text-neutral-500">{task.completionNote}</p>}
                {canEdit && task.status === 'open' && (
                  <Button type="button" variant="secondary" size="sm" className="mt-1" onClick={() => setCompletingTaskId(task.id)}>
                    Complete
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {completingTaskId && (
        <TwoStepSignDialog
          step={completionStep}
          onStepChange={setCompletionStep}
          title="Complete PM task"
          meaning={SignatureMeaning.PM_COMPLETED}
          noteValid={Boolean(completionNote.trim())}
          onSign={async (token) => {
            await completeMutation.mutateAsync(token);
          }}
          onCancel={closeCompletionDialog}
        >
          <FormField label="Completion note" htmlFor="pm-completion-note" required>
            <Textarea id="pm-completion-note" value={completionNote} onChange={(event) => setCompletionNote(event.target.value)} rows={3} />
          </FormField>
        </TwoStepSignDialog>
      )}
    </section>
  );
}
