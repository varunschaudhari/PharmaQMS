import {
  assertTrainingAssignmentStatusTransition,
  isTrainingAssignmentStatusTransitionAllowed,
  TrainingAssignmentStatus,
} from '@pharmaqms/shared';

describe('TRN-1 TRN-2 training assignment status transition map', () => {
  it('TRN-2 / TRN-5: a pending assignment can be completed or closed as not required', () => {
    expect(isTrainingAssignmentStatusTransitionAllowed(TrainingAssignmentStatus.PENDING, TrainingAssignmentStatus.COMPLETED)).toBe(true);
    expect(isTrainingAssignmentStatusTransitionAllowed(TrainingAssignmentStatus.PENDING, TrainingAssignmentStatus.NOT_REQUIRED)).toBe(true);
  });

  it('TRN-1: completed and not-required are final — any other transition is rejected', () => {
    for (const from of [TrainingAssignmentStatus.COMPLETED, TrainingAssignmentStatus.NOT_REQUIRED]) {
      for (const to of Object.values(TrainingAssignmentStatus)) {
        expect(() => assertTrainingAssignmentStatusTransition(from, to)).toThrow('Invalid training assignment status transition');
      }
    }
  });
});
