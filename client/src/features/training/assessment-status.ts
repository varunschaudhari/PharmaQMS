import { TrainingAssignmentStatus, type TrainingAssignmentData } from '@pharmaqms/shared';

// TRN-6: pending training whose every assessment attempt has failed — where QA or the department
// head can allow new attempts. The same condition everywhere the button can appear.
export function hasUsedEveryAttempt(assignment: TrainingAssignmentData): boolean {
  return assignment.status === TrainingAssignmentStatus.PENDING && Boolean(assignment.assessment?.maxAttemptsReached) && !assignment.assessment?.passed;
}
