import { DocumentVersionState, WorkflowAction, WorkflowInstanceStatus } from '@pharmaqms/shared';
import { planVersionStates } from '../document-workflow.binding';

const S = DocumentVersionState;
// Default: a two-step template (review, then approval).
const approve = (toStatus: WorkflowInstanceStatus, toStepIndex = 1, stepCount = 2) => ({ action: WorkflowAction.APPROVE as const, toStatus, toStepIndex, stepCount });
const reject = (toStatus: WorkflowInstanceStatus, toStepIndex = 0, stepCount = 2) => ({ action: WorkflowAction.REJECT as const, toStatus, toStepIndex, stepCount });

describe('DOC-3 document version ↔ PLT-4 workflow binding', () => {
  it('DOC-3: approving the review step moves the version to Under Approval', () => {
    expect(planVersionStates(S.UNDER_REVIEW, approve(WorkflowInstanceStatus.IN_PROGRESS))).toEqual([S.UNDER_APPROVAL]);
  });

  it('DOC-3: with three or more steps the version stays Under Review until the workflow reaches the final step', () => {
    // Steps: dept head review (0) → QA review (1) → QA head approval (2).
    expect(planVersionStates(S.UNDER_REVIEW, approve(WorkflowInstanceStatus.IN_PROGRESS, 1, 3))).toEqual([]);
    expect(planVersionStates(S.UNDER_REVIEW, approve(WorkflowInstanceStatus.IN_PROGRESS, 2, 3))).toEqual([S.UNDER_APPROVAL]);
    // Rejected from the final step back to the QA review step.
    expect(planVersionStates(S.UNDER_APPROVAL, reject(WorkflowInstanceStatus.IN_PROGRESS, 1, 3))).toEqual([S.UNDER_REVIEW]);
  });

  it('DOC-3: final approval makes the version Effective — passing through Under Approval for a version still Under Review (submitted under a one-step template before one-step submissions went straight to approval)', () => {
    expect(planVersionStates(S.UNDER_APPROVAL, approve(WorkflowInstanceStatus.APPROVED))).toEqual([S.EFFECTIVE]);
    expect(planVersionStates(S.UNDER_REVIEW, approve(WorkflowInstanceStatus.APPROVED))).toEqual([S.UNDER_APPROVAL, S.EFFECTIVE]);
  });

  it('DOC-3 acceptance (§7.1): a rejection to the author returns the version to Draft; one back to an earlier step returns it to review', () => {
    expect(planVersionStates(S.UNDER_REVIEW, reject(WorkflowInstanceStatus.DRAFT))).toEqual([S.DRAFT]);
    expect(planVersionStates(S.UNDER_APPROVAL, reject(WorkflowInstanceStatus.DRAFT))).toEqual([S.DRAFT]);
    expect(planVersionStates(S.UNDER_APPROVAL, reject(WorkflowInstanceStatus.IN_PROGRESS))).toEqual([S.UNDER_REVIEW]);
    expect(planVersionStates(S.UNDER_REVIEW, reject(WorkflowInstanceStatus.IN_PROGRESS))).toEqual([]);
  });

  it('DOC-3: a version that is not awaiting approval (draft, effective, cancelled …) cannot follow any approval step', () => {
    for (const state of [S.DRAFT, S.EFFECTIVE, S.SUPERSEDED, S.OBSOLETE, S.CANCELLED]) {
      expect(() => planVersionStates(state, approve(WorkflowInstanceStatus.APPROVED))).toThrow(`the version is ${state}, not awaiting approval`);
      expect(() => planVersionStates(state, reject(WorkflowInstanceStatus.DRAFT))).toThrow('not awaiting approval');
    }
  });
});
