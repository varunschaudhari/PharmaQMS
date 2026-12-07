import { TrainingAssignmentStatus, type TrainingAssignmentData } from '@pharmaqms/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '../../../components/ui/button';
import { ChangeReasonDialog } from '../../../components/ui/change-reason-dialog';
import { allowNewAssessmentAttempts } from '../../../lib/training-api';

// TRN-6 "failed = retrain": on a pending assignment whose every assessment attempt has failed, QA
// or the trainee's department head allows a fresh set, giving the reason (audited server-side,
// which also decides finally who may).
export function AllowNewAttemptsButton({ assignment }: { assignment: TrainingAssignmentData }) {
  const queryClient = useQueryClient();
  const [isOpen, setIsOpen] = useState(false);

  async function handleConfirm(reason: string): Promise<void> {
    await allowNewAssessmentAttempts(assignment.id, reason);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['employee-training-record', assignment.userId] }),
      queryClient.invalidateQueries({ queryKey: ['training-overdue'] }),
    ]);
    setIsOpen(false);
  }

  return (
    <>
      <Button type="button" size="sm" onClick={() => setIsOpen(true)}>
        Allow new attempts
      </Button>
      {isOpen && (
        <ChangeReasonDialog
          title="Allow new assessment attempts"
          description={`${assignment.userFullName} has used every attempt on the assessment for ${assignment.docNumber} version ${assignment.versionLabel} without passing. The earlier attempts stay on record.`}
          confirmLabel="Allow new attempts"
          onConfirm={handleConfirm}
          onCancel={() => setIsOpen(false)}
        />
      )}
    </>
  );
}

// TRN-6: the same condition everywhere the button can appear.
export function hasUsedEveryAttempt(assignment: TrainingAssignmentData): boolean {
  return assignment.status === TrainingAssignmentStatus.PENDING && Boolean(assignment.assessment?.maxAttemptsReached) && !assignment.assessment?.passed;
}
