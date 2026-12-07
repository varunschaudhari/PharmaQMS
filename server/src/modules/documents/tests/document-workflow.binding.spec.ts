import { DocumentVersionState, WorkflowAction, WorkflowInstanceStatus } from '@pharmaqms/shared';
import { DocumentVersionWorkflowBinding, planVersionStates } from '../document-workflow.binding';
import type { DocumentsService } from '../documents.service';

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
  it('PLT-4 / DOC-3 segregation of duties: the version author and whoever submitted it may never approve or reject it', async () => {
    const documentsService = {
      findVersion: jest.fn().mockResolvedValue({ state: S.UNDER_REVIEW, createdByUserId: 'author-1', majorVersion: 1, minorVersion: 0, documentId: 'doc-1' }),
    } as unknown as DocumentsService;
    const binding = new DocumentVersionWorkflowBinding(documentsService);

    expect(await binding.excludedApprovers('t1', 'ver-1', 'submitter-1')).toEqual(['author-1', 'submitter-1']);
    // Usually the author submits it themselves.
    expect(await binding.excludedApprovers('t1', 'ver-1', 'author-1')).toEqual(['author-1']);
    // An instance submitted before submitters were recorded still excludes the author.
    expect(await binding.excludedApprovers('t1', 'ver-1', null)).toEqual(['author-1']);
    expect(documentsService.findVersion).toHaveBeenCalledWith('t1', 'ver-1');

    // Registry contract: a missing version never throws (it would break everyone's pending-task
    // list); whoever submitted the instance is still excluded.
    (documentsService.findVersion as jest.Mock).mockResolvedValue(null);
    expect(await binding.excludedApprovers('t1', 'doc-42', 'submitter-1')).toEqual(['submitter-1']);
    expect(await binding.excludedApprovers('t1', 'doc-42', null)).toEqual([]);
  });
  it("DOC-2 / PLT-4: the effective-date check and the move use the step's decision time, so they agree either side of plant midnight", async () => {
    const documentsService = {
      findVersionOrThrow: jest.fn().mockResolvedValue({ state: S.UNDER_APPROVAL, createdByUserId: 'author-1', majorVersion: 1, minorVersion: 0, documentId: { toString: () => 'doc-1' } }),
      tenantTimeZone: jest.fn().mockResolvedValue('Asia/Kolkata'),
      assertDocumentNotObsolete: jest.fn().mockResolvedValue(undefined),
      transitionVersion: jest.fn().mockResolvedValue(undefined),
    } as unknown as DocumentsService;
    const binding = new DocumentVersionWorkflowBinding(documentsService);
    // Decided at 23:59 on 1 Jan 2026 at the plant (18:29 UTC), choosing that same day: "today",
    // even though the clock has long since moved on by the time these lines run.
    const change = {
      tenantId: 't1',
      entityType: 'DocumentVersion',
      entityId: 'ver-1',
      action: WorkflowAction.APPROVE as const,
      fromStatus: WorkflowInstanceStatus.IN_PROGRESS,
      toStatus: WorkflowInstanceStatus.APPROVED,
      fromStepIndex: 1,
      toStepIndex: 1,
      stepCount: 2,
      actor: { userId: 'qa-1', fullName: 'Quinn' },
      comment: 'Approved.',
      effectiveDate: '2026-01-01',
      decidedAt: new Date('2026-01-01T18:29:00.000Z'),
    };

    await expect(binding.assertCanApply(change)).resolves.toBeUndefined();
    await binding.apply(change);
    expect(documentsService.transitionVersion).toHaveBeenCalledWith('t1', 'ver-1', S.EFFECTIVE, change.actor, 'Approved.', { plannedEffectiveDate: undefined });

    // The day before the decision is still refused.
    await expect(binding.assertCanApply({ ...change, effectiveDate: '2025-12-31' })).rejects.toThrow('The effective date cannot be in the past (today is 2026-01-01 at the plant).');
  });

  it('DOC-2: with a future effective date the final approval leaves the version Approved instead of Effective', () => {
    expect(planVersionStates(S.UNDER_APPROVAL, approve(WorkflowInstanceStatus.APPROVED), true)).toEqual([S.APPROVED]);
    expect(planVersionStates(S.UNDER_REVIEW, approve(WorkflowInstanceStatus.APPROVED), true)).toEqual([S.UNDER_APPROVAL, S.APPROVED]);
    // Only the final approval: a step that moves on ignores it.
    expect(planVersionStates(S.UNDER_REVIEW, approve(WorkflowInstanceStatus.IN_PROGRESS), true)).toEqual([S.UNDER_APPROVAL]);
  });
});
