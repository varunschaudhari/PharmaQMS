import { TrainingAssignmentStatus } from './enums/training';

// TRN-1/TRN-2/TRN-3 lifecycle, as an explicit transition map per CLAUDE.md. A pending assignment is
// completed by the trainee's read-and-understood signature, or closed as not required by the
// system. Both end states are final: retraining creates a new pending assignment.
export const TRAINING_ASSIGNMENT_STATUS_TRANSITIONS: Record<TrainingAssignmentStatus, readonly TrainingAssignmentStatus[]> = {
  [TrainingAssignmentStatus.PENDING]: [TrainingAssignmentStatus.COMPLETED, TrainingAssignmentStatus.NOT_REQUIRED],
  [TrainingAssignmentStatus.COMPLETED]: [],
  [TrainingAssignmentStatus.NOT_REQUIRED]: [],
};

export function isTrainingAssignmentStatusTransitionAllowed(from: TrainingAssignmentStatus, to: TrainingAssignmentStatus): boolean {
  return TRAINING_ASSIGNMENT_STATUS_TRANSITIONS[from].includes(to);
}

export function assertTrainingAssignmentStatusTransition(from: TrainingAssignmentStatus, to: TrainingAssignmentStatus): void {
  if (!isTrainingAssignmentStatusTransitionAllowed(from, to)) {
    throw new Error(`Invalid training assignment status transition: ${from} -> ${to}`);
  }
}
