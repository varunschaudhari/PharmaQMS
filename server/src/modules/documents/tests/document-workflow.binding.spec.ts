import { DocumentVersionState, WorkflowAction, WorkflowInstanceStatus } from '@pharmaqms/shared';
import { planVersionStates } from '../document-workflow.binding';

const S = DocumentVersionState;
const approve = (toStatus: WorkflowInstanceStatus) => ({ action: WorkflowAction.APPROVE as const, toStatus });
const reject = (toStatus: WorkflowInstanceStatus) => ({ action: WorkflowAction.REJECT as const, toStatus });

describe('DOC-3 document version ↔ PLT-4 workflow binding', () => {
  it('DOC-3: approving the review step moves the version to Under Approval', () => {
    expect(planVersionStates(S.UNDER_REVIEW, approve(WorkflowInstanceStatus.IN_PROGRESS))).toEqual([S.UNDER_APPROVAL]);
  });

  it('DOC-3: approving a later non-final step leaves a version already Under Approval where it is', () => {
    expect(planVersionStates(S.UNDER_APPROVAL, approve(WorkflowInstanceStatus.IN_PROGRESS))).toEqual([]);
  });

  it('DOC-3: final approval makes the version Effective — passing through Under Approval when a 1-step template approves straight from review', () => {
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
