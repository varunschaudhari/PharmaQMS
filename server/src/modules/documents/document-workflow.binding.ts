import { HttpStatus, Injectable } from '@nestjs/common';
import {
  DocumentVersionState,
  ErrorCode,
  WorkflowInstanceStatus,
  formatVersionLabel,
  isDocumentVersionTransitionAllowed,
  zonedWallTimeToUtcIso,
} from '@pharmaqms/shared';
import { formatDateInTimezone } from '../../platform/notifications/due-date/due-date-scan.service';
import { AppException } from '../../common/exceptions/app.exception';
import type {
  WorkflowRecordBinding,
  WorkflowRecordChange,
} from '../../platform/workflow/workflow-record-binding.registry';
import { DocumentsService } from './documents.service';
import type { DocumentVersionDocument } from './schemas/document-version.schema';

// The only version states an approval step can act on.
const AWAITING_APPROVAL_STATES = [DocumentVersionState.UNDER_REVIEW, DocumentVersionState.UNDER_APPROVAL];

// DOC-3: a version is Under Approval only while its workflow is at the FINAL step; every earlier
// step is review (decision recorded 2026-12-06 with the developer for templates of 3+ steps).
export function stateForStep(stepIndex: number, stepCount: number): DocumentVersionState {
  return stepIndex === stepCount - 1 ? DocumentVersionState.UNDER_APPROVAL : DocumentVersionState.UNDER_REVIEW;
}

// DOC-3: the version states one approve/reject step moves a version through, in order (empty when
// it is already there). Throws when the version cannot follow the step, e.g. it is not awaiting
// approval at all, or the shared transition map does not allow the move.
// `effectiveLater`: the final approver chose a future effective date (DOC-2), so the version is
// Approved now and becomes Effective on that date.
export function planVersionStates(
  currentState: DocumentVersionState,
  change: Pick<WorkflowRecordChange, 'action' | 'toStatus' | 'toStepIndex' | 'stepCount'>,
  effectiveLater = false,
): DocumentVersionState[] {
  if (!AWAITING_APPROVAL_STATES.includes(currentState)) {
    throw new Error(`the version is ${currentState}, not awaiting approval`);
  }

  let targets: DocumentVersionState[];
  if (change.toStatus === WorkflowInstanceStatus.APPROVED) {
    // Final approval → Effective (DOC-2 auto-supersede happens inside the service). A version
    // still Under Review passes through under_approval, so the map is honoured.
    targets = [DocumentVersionState.UNDER_APPROVAL, effectiveLater ? DocumentVersionState.APPROVED : DocumentVersionState.EFFECTIVE];
  } else if (change.toStatus === WorkflowInstanceStatus.DRAFT) {
    // §7.1 acceptance: a rejection to the author returns the version to Draft.
    targets = [DocumentVersionState.DRAFT];
  } else {
    // Moved on to a later step, or rejected back to an earlier one: approval at the final step,
    // review before it.
    targets = [stateForStep(change.toStepIndex, change.stepCount)];
  }

  const path: DocumentVersionState[] = [];
  let state = currentState;
  for (const target of targets) {
    if (target === state) continue;
    if (!isDocumentVersionTransitionAllowed(state, target)) {
      throw new Error(`Invalid document version transition: ${state} -> ${target}`);
    }
    path.push(target);
    state = target;
  }
  return path;
}

// DOC-3: the PLT-4 workflow is the approval authority; this binding keeps the version's lifecycle
// state in step with it INSIDE the approve/reject request (WorkflowRecordBindingRegistry), so a
// version can never be left behind an approved workflow. Every move goes through
// DocumentsService.transitionVersion(), so the shared transition map still guards each one and
// each state change is audited with the workflow comment as its reason.
@Injectable()
export class DocumentVersionWorkflowBinding implements WorkflowRecordBinding {
  constructor(private readonly documentsService: DocumentsService) {}

  async assertCanApply(change: WorkflowRecordChange): Promise<void> {
    const { version } = await this.plan(change);
    // DOC-7: a version of an obsolete document (left over from before obsolescence was refused
    // while a revision is in progress) can never become Effective.
    if (change.toStatus === WorkflowInstanceStatus.APPROVED) {
      await this.documentsService.assertDocumentNotObsolete(change.tenantId, version.documentId.toString());
    }
  }

  // PLT-4 segregation of duties (decision recorded 2026-12-06 with the developer): neither the
  // version's author nor whoever submitted it may approve or reject it. Registered into
  // WorkflowExcludedApproversRegistry by DocumentsModule.
  // Registry contract: never throws. It runs for every in-progress instance when anyone lists their
  // pending tasks, so an instance whose version is missing (or whose id is not a version id) must
  // not break the list; it still excludes whoever submitted it.
  async excludedApprovers(tenantId: string, versionId: string, submittedByUserId: string | null): Promise<string[]> {
    const version = await this.documentsService.findVersion(tenantId, versionId);
    return [...new Set([version?.createdByUserId, submittedByUserId].filter((userId): userId is string => Boolean(userId)))];
  }

  // PLT-3 / Iron Rule 4: approvers sign the version's stored content, file hash included.
  buildSignatureSnapshot(tenantId: string, versionId: string): Promise<Record<string, unknown>> {
    return this.documentsService.buildVersionSignatureSnapshot(tenantId, versionId);
  }

  async apply(change: WorkflowRecordChange): Promise<void> {
    const { states, plannedEffectiveDate } = await this.plan(change);
    for (const [index, state] of states.entries()) {
      // The workflow comment is the reason for the move it asked for (the last one); a
      // pass-through hop carries none.
      const reason = index === states.length - 1 ? change.comment : null;
      await this.documentsService.transitionVersion(change.tenantId, change.entityId, state, change.actor, reason, {
        plannedEffectiveDate: plannedEffectiveDate ?? undefined,
      });
    }
  }

  private async plan(
    change: WorkflowRecordChange,
  ): Promise<{ version: DocumentVersionDocument; states: DocumentVersionState[]; plannedEffectiveDate: Date | null }> {
    const version = await this.documentsService.findVersionOrThrow(change.tenantId, change.entityId);
    const plannedEffectiveDate = await this.plannedEffectiveDate(change);
    try {
      return { version, states: planVersionStates(version.state, change, plannedEffectiveDate !== null), plannedEffectiveDate };
    } catch (error) {
      const label = formatVersionLabel(version.majorVersion, version.minorVersion);
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        `Version ${label} cannot follow this approval step: ${error instanceof Error ? error.message : String(error)}.`,
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  // DOC-2 (decision recorded 2026-12-06 with the developer): the final approver may choose the
  // plant-local day the version becomes Effective. Today (or none) = Effective now; a later day =
  // Approved until plant-local midnight of that day; an earlier day, or a date on any other step,
  // is refused before anything is signed.
  private async plannedEffectiveDate(change: WorkflowRecordChange): Promise<Date | null> {
    if (!change.effectiveDate) return null;
    if (change.toStatus !== WorkflowInstanceStatus.APPROVED) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'Only the final approval sets an effective date.', HttpStatus.BAD_REQUEST);
    }
    const timeZone = await this.documentsService.tenantTimeZone(change.tenantId);
    // The step's decision time, not a fresh clock read: the check before signing and the move
    // after it must agree on "today" even either side of plant midnight.
    const today = formatDateInTimezone(change.decidedAt, timeZone);
    if (change.effectiveDate < today) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        `The effective date cannot be in the past (today is ${today} at the plant).`,
        HttpStatus.BAD_REQUEST,
      );
    }
    if (change.effectiveDate === today) return null;
    return new Date(zonedWallTimeToUtcIso(`${change.effectiveDate}T00:00`, timeZone));
  }
}
