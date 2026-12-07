import { HttpStatus, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectModel } from '@nestjs/mongoose';
import {
  AuditAction,
  ErrorCode,
  WORKFLOW_STEP_CHANGED_EVENT,
  WorkflowAction,
  WorkflowInstanceStatus,
  assertWorkflowActionAllowed,
  type ActOnWorkflowStepRequest,
  type PendingWorkflowTaskData,
  type WorkflowInstanceData,
  type WorkflowStepChangedEvent,
  type WorkflowTemplateData,
  type WorkflowTemplateStepData,
} from '@pharmaqms/shared';
import { Model } from 'mongoose';
import { AppException } from '../../common/exceptions/app.exception';
import { User, UserDocument } from '../auth/schemas/user.schema';
import { AuditService } from '../audit/audit.service';
import { EsignService } from '../esign/esign.service';
import {
  WorkflowInstance,
  WorkflowInstanceDocument,
} from './schemas/workflow-instance.schema';
import {
  WorkflowTemplate,
  WorkflowTemplateDocument,
  WorkflowTemplateStep,
} from './schemas/workflow-template.schema';
import { WorkflowEntityLabelRegistry, workflowEntityKey } from './workflow-entity-label.registry';
import { WorkflowRecordBindingRegistry, type WorkflowRecordChange } from './workflow-record-binding.registry';
import { WorkflowExcludedApproversRegistry } from './workflow-excluded-approvers.registry';

export interface CreateWorkflowTemplateInput {
  tenantId: string;
  entityType: string;
  name: string;
  steps: WorkflowTemplateStepData[];
}

export interface UpdateWorkflowTemplateInput {
  name?: string;
  steps?: WorkflowTemplateStepData[];
  isActive?: boolean;
}

export interface WorkflowActor {
  userId: string;
  fullName: string;
  roleId: string;
}

@Injectable()
export class WorkflowService {
  constructor(
    @InjectModel(WorkflowTemplate.name) private readonly templateModel: Model<WorkflowTemplateDocument>,
    @InjectModel(WorkflowInstance.name) private readonly instanceModel: Model<WorkflowInstanceDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    private readonly esignService: EsignService,
    private readonly auditService: AuditService,
    private readonly eventEmitter: EventEmitter2,
    private readonly labelRegistry: WorkflowEntityLabelRegistry,
    private readonly recordBindings: WorkflowRecordBindingRegistry,
    private readonly excludedApproverRules: WorkflowExcludedApproversRegistry,
  ) {}

  async createTemplate(input: CreateWorkflowTemplateInput): Promise<WorkflowTemplateData> {
    const existing = await this.templateModel.findOne({ tenantId: input.tenantId, entityType: input.entityType });
    if (existing) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        `A workflow template for entityType "${input.entityType}" already exists.`,
        HttpStatus.BAD_REQUEST,
      );
    }
    const doc = await this.templateModel.create({
      tenantId: input.tenantId,
      entityType: input.entityType,
      name: input.name,
      steps: input.steps,
    });
    return toTemplateData(doc);
  }

  async updateTemplate(
    tenantId: string,
    templateId: string,
    input: UpdateWorkflowTemplateInput,
  ): Promise<{ before: Record<string, unknown>; after: WorkflowTemplateData }> {
    const template = await this.findTemplateByIdOrThrow(tenantId, templateId);
    const before = templateSnapshot(template);

    if (input.name !== undefined) template.name = input.name;
    if (input.steps !== undefined) template.steps = input.steps as unknown as WorkflowTemplateStep[];
    if (input.isActive !== undefined) template.isActive = input.isActive;
    await template.save();

    return { before, after: toTemplateData(template) };
  }

  async listTemplates(tenantId: string): Promise<WorkflowTemplateData[]> {
    const docs = await this.templateModel.find({ tenantId }).sort({ entityType: 1 }).lean();
    return docs.map(toTemplateData);
  }

  // PLT-4: finds-or-creates the instance for this entity and moves it DRAFT -> IN_PROGRESS at
  // step 0. Re-submitting after a rejection reuses the same instance (one instance per entity).
  // CHG-3: `options.templateEntityType` picks the template by a variant key (e.g.
  // "ChangeRequest:major") while the instance — and so its signatures, audit trail and events —
  // stays keyed to the record's own entity type. Without it, behaviour is unchanged.
  async submit(
    tenantId: string,
    entityType: string,
    entityId: string,
    actor: WorkflowActor,
    options: { templateEntityType?: string } = {},
  ): Promise<{ before: Record<string, unknown> | null; after: WorkflowInstanceData }> {
    const template = await this.findTemplateForEntityTypeOrThrow(tenantId, options.templateEntityType ?? entityType);
    if (template.steps.length === 0) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'Workflow template has no steps configured.',
        HttpStatus.BAD_REQUEST,
      );
    }

    let instance = await this.instanceModel.findOne({ tenantId, entityType, entityId });
    const before = instance ? instanceSnapshot(instance) : null;

    if (!instance) {
      instance = new this.instanceModel({
        tenantId,
        templateId: template._id,
        entityType,
        entityId,
        status: WorkflowInstanceStatus.DRAFT,
        currentStepIndex: -1,
        currentStepRoleId: null,
        overrideAssigneeUserId: null,
      });
    }

    assertWorkflowActionAllowed(instance.status, WorkflowAction.SUBMIT);

    // CHG-3: a resubmission may route through a different template variant (e.g. risk was
    // reclassified after a rejection) — the instance must then follow that template's steps.
    if (options.templateEntityType && instance.templateId.toString() !== template._id.toString()) {
      instance.templateId = template._id;
    }

    const fromStatus = instance.status;
    const fromStepIndex = instance.currentStepIndex;
    const firstStep = template.steps[0];
    instance.status = WorkflowInstanceStatus.IN_PROGRESS;
    instance.currentStepIndex = 0;
    instance.currentStepRoleId = firstStep.roleId.toString();
    instance.overrideAssigneeUserId = null;
    // PLT-6: remember the author so approved/rejected outcomes can be routed back to them.
    instance.submittedByUserId = actor.userId;
    await instance.save();

    await this.emitStepChanged(instance, template, WorkflowAction.SUBMIT, fromStatus, fromStepIndex, actor, null);

    return { before, after: toInstanceData(instance, template) };
  }

  // DOC-3 (decision recorded 2026-12-07 with the developer): the record's module takes a submission
  // back to draft — its own endpoint decides who may (e.g. a document version's author or
  // submitter) and audits it. Nothing is signed; the instance can be submitted again.
  async withdraw(
    tenantId: string,
    entityType: string,
    entityId: string,
    actor: WorkflowActor,
    reason: string,
  ): Promise<{ before: Record<string, unknown>; after: WorkflowInstanceData }> {
    const instance = await this.instanceModel.findOne({ tenantId, entityType, entityId });
    if (!instance) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Workflow instance not found.', HttpStatus.NOT_FOUND);
    }
    try {
      assertWorkflowActionAllowed(instance.status, WorkflowAction.WITHDRAW);
    } catch (error) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, error instanceof Error ? error.message : 'Cannot withdraw.', HttpStatus.BAD_REQUEST);
    }
    const template = await this.findTemplateByIdOrThrow(tenantId, instance.templateId.toString());
    const before = instanceSnapshot(instance);
    const fromStepIndex = instance.currentStepIndex;
    instance.status = WorkflowInstanceStatus.DRAFT;
    instance.currentStepIndex = -1;
    instance.currentStepRoleId = null;
    instance.overrideAssigneeUserId = null;
    await instance.save();
    await this.emitStepChanged(instance, template, WorkflowAction.WITHDRAW, before.status as WorkflowInstanceStatus, fromStepIndex, actor, reason);
    return { before, after: toInstanceData(instance, template) };
  }

  async getInstance(tenantId: string, instanceId: string): Promise<WorkflowInstanceData> {
    const instance = await this.findInstanceOrThrow(tenantId, instanceId);
    const template = await this.findTemplateByIdOrThrow(tenantId, instance.templateId.toString());
    // Segregation of duties: so the approval page can tell an excluded user why they cannot act.
    return { ...toInstanceData(instance, template), excludedApproverUserIds: await this.excludedApprovers(instance) };
  }

  // Read-time join for entity detail pages — the workflow instance is the approval-state
  // authority; business entities never denormalize it.
  async findInstanceForEntity(
    tenantId: string,
    entityType: string,
    entityId: string,
  ): Promise<WorkflowInstanceData | null> {
    const instance = await this.instanceModel.findOne({ tenantId, entityType, entityId });
    if (!instance) {
      return null;
    }
    const template = await this.findTemplateByIdOrThrow(tenantId, instance.templateId.toString());
    return toInstanceData(instance, template);
  }

  // PLT-4: the caller's own queue only (assigned by role or by reassignment), each task carrying
  // a readable label for its record from the owning module (see WorkflowEntityLabelRegistry).
  async myPendingTasks(tenantId: string, actor: WorkflowActor): Promise<PendingWorkflowTaskData[]> {
    let instances = await this.instanceModel
      .find({
        tenantId,
        status: WorkflowInstanceStatus.IN_PROGRESS,
        $or: [
          { overrideAssigneeUserId: actor.userId },
          { overrideAssigneeUserId: null, currentStepRoleId: actor.roleId },
        ],
      })
      .sort({ updatedAt: 1 })
      .exec();

    // Segregation of duties: records the caller may never approve (their own) are not their tasks.
    const actionable: typeof instances = [];
    for (const instance of instances) {
      if (!(await this.excludedApprovers(instance)).includes(actor.userId)) actionable.push(instance);
    }
    instances = actionable;

    const templateIds = [...new Set(instances.map((instance) => instance.templateId.toString()))];
    const templates = await this.templateModel.find({ tenantId, _id: { $in: templateIds } });
    const templatesById = new Map(templates.map((template) => [template._id.toString(), template]));

    const labels = await this.labelRegistry.resolve(
      tenantId,
      instances.map((instance) => ({ entityType: instance.entityType, entityId: instance.entityId })),
    );

    return instances.map((instance) => ({
      ...toInstanceData(instance, templatesById.get(instance.templateId.toString())!),
      entityLabel: labels.get(workflowEntityKey({ entityType: instance.entityType, entityId: instance.entityId })) ?? null,
    }));
  }

  async actOnStep(
    tenantId: string,
    instanceId: string,
    actor: WorkflowActor,
    dto: ActOnWorkflowStepRequest,
  ): Promise<{ before: Record<string, unknown>; after: WorkflowInstanceData; auditAction: AuditAction; comment: string | null }> {
    const instance = await this.findInstanceOrThrow(tenantId, instanceId);
    const template = await this.findTemplateByIdOrThrow(tenantId, instance.templateId.toString());

    if (dto.action === WorkflowAction.REJECT) {
      return this.reject(instance, template, actor, dto.comment);
    }
    if (dto.action === WorkflowAction.REASSIGN) {
      return this.reassign(tenantId, instance, template, actor, dto.userId, dto.reason);
    }
    return this.approve(instance, template, actor, dto.signingToken, dto.entitySnapshot, dto.comment ?? null, dto.effectiveDate ?? null);
  }

  private async approve(
    instance: WorkflowInstanceDocument,
    template: WorkflowTemplateDocument,
    actor: WorkflowActor,
    signingToken: string,
    entitySnapshot: Record<string, unknown>,
    comment: string | null,
    effectiveDate: string | null,
  ) {
    assertWorkflowActionAllowed(instance.status, WorkflowAction.APPROVE);
    const step = this.currentStepOrThrow(template, instance.currentStepIndex);
    await this.assertNotExcludedApprover(instance, actor.userId);
    this.assertEligibleAssignee(instance, step, actor);

    const isFinalStep = instance.currentStepIndex >= template.steps.length - 1;
    const change = recordChange(instance, template, actor, comment, WorkflowAction.APPROVE, {
      toStatus: isFinalStep ? WorkflowInstanceStatus.APPROVED : WorkflowInstanceStatus.IN_PROGRESS,
      toStepIndex: isFinalStep ? instance.currentStepIndex : instance.currentStepIndex + 1,
      effectiveDate,
    });
    // PLT-4: the record's module may refuse the step before the token is consumed or anything
    // is signed or saved.
    const binding = this.recordBindings.get(instance.entityType);
    if (effectiveDate && !binding) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'This record does not take an effective date.', HttpStatus.BAD_REQUEST);
    }
    await binding?.assertCanApply(change);
    // PLT-3 / Iron Rule 4: a bound record's signed content is built on the server from the stored
    // record; the caller's snapshot is used only for record types without a binding.
    const signedSnapshot = binding ? await binding.buildSignatureSnapshot(change.tenantId, change.entityId) : entitySnapshot;

    // PLT-3 / Iron Rule 4: approving IS an e-signature. verifyAndConsumeSigningToken enforces a
    // fresh, single-use credential challenge — a valid session alone is never sufficient.
    const signingContext = await this.esignService.verifyAndConsumeSigningToken(signingToken, actor.userId);
    await this.esignService.createSignature({
      tenantId: instance.tenantId.toString(),
      userId: signingContext.userId,
      userFullName: signingContext.fullName,
      meaning: step.signatureMeaning,
      entityType: instance.entityType,
      entityId: instance.entityId,
      entitySnapshot: signedSnapshot,
      reason: comment,
    });

    const before = instanceSnapshot(instance);
    const fromStepIndex = instance.currentStepIndex;
    const previous = instancePosition(instance);

    if (isFinalStep) {
      instance.status = WorkflowInstanceStatus.APPROVED;
      instance.currentStepRoleId = null;
    } else {
      instance.currentStepIndex += 1;
      instance.currentStepRoleId = template.steps[instance.currentStepIndex].roleId.toString();
    }
    instance.overrideAssigneeUserId = null;
    await instance.save();

    // PLT-4: the record follows its workflow inside this request, before anyone is notified.
    await this.applyOrUndo(binding, change, instance, previous);
    await this.emitStepChanged(instance, template, WorkflowAction.APPROVE, before.status as WorkflowInstanceStatus, fromStepIndex, actor, comment);

    return {
      before,
      after: toInstanceData(instance, template),
      auditAction: isFinalStep ? AuditAction.WORKFLOW_APPROVED : AuditAction.WORKFLOW_STEP_APPROVED,
      comment,
    };
  }

  private async reject(
    instance: WorkflowInstanceDocument,
    template: WorkflowTemplateDocument,
    actor: WorkflowActor,
    comment: string,
  ) {
    assertWorkflowActionAllowed(instance.status, WorkflowAction.REJECT);
    const step = this.currentStepOrThrow(template, instance.currentStepIndex);
    await this.assertNotExcludedApprover(instance, actor.userId);
    this.assertEligibleAssignee(instance, step, actor);

    const backToDraft = step.rejectToStepIndex === null || step.rejectToStepIndex === undefined;
    const change = recordChange(instance, template, actor, comment, WorkflowAction.REJECT, {
      toStatus: backToDraft ? WorkflowInstanceStatus.DRAFT : WorkflowInstanceStatus.IN_PROGRESS,
      toStepIndex: backToDraft ? -1 : (step.rejectToStepIndex as number),
      effectiveDate: null,
    });
    // PLT-4: the record's module may refuse the step before anything is saved.
    const binding = this.recordBindings.get(instance.entityType);
    await binding?.assertCanApply(change);

    const before = instanceSnapshot(instance);
    const fromStepIndex = instance.currentStepIndex;
    const previous = instancePosition(instance);

    if (backToDraft) {
      instance.status = WorkflowInstanceStatus.DRAFT;
      instance.currentStepIndex = -1;
      instance.currentStepRoleId = null;
    } else {
      instance.status = WorkflowInstanceStatus.IN_PROGRESS;
      instance.currentStepIndex = change.toStepIndex;
      instance.currentStepRoleId = template.steps[change.toStepIndex].roleId.toString();
    }
    instance.overrideAssigneeUserId = null;
    await instance.save();

    // PLT-4: the record follows its workflow inside this request, before anyone is notified.
    await this.applyOrUndo(binding, change, instance, previous);
    await this.emitStepChanged(instance, template, WorkflowAction.REJECT, before.status as WorkflowInstanceStatus, fromStepIndex, actor, comment);

    return {
      before,
      after: toInstanceData(instance, template),
      auditAction: AuditAction.WORKFLOW_REJECTED,
      comment,
    };
  }

  // PLT-4: moves the record with its saved step. If the record cannot follow, the step is undone
  // (audited, with the cause) so the instance never stays ahead of its record and the approver
  // can act again; the error then reaches the caller. Signatures are append-only, so one given
  // for an undone step stays on record (the audit event says why).
  private async applyOrUndo(
    binding: ReturnType<WorkflowRecordBindingRegistry['get']>,
    change: WorkflowRecordChange,
    instance: WorkflowInstanceDocument,
    previous: InstancePosition,
  ): Promise<void> {
    if (!binding) return;
    try {
      await binding.apply(change);
    } catch (error) {
      const undone = instancePosition(instance);
      Object.assign(instance, previous);
      await instance.save();
      await this.auditService.record({
        tenantId: change.tenantId,
        actor: change.actor,
        entityType: instance.entityType,
        entityId: instance.entityId,
        action: AuditAction.WORKFLOW_STEP_ROLLED_BACK,
        before: { ...undone },
        after: { ...previous },
        reason: `The record could not follow this ${change.action} step, so the step was undone: ${error instanceof Error ? error.message : String(error)}`,
      });
      throw error;
    }
  }

  private async reassign(
    tenantId: string,
    instance: WorkflowInstanceDocument,
    template: WorkflowTemplateDocument,
    actor: WorkflowActor,
    targetUserId: string,
    reason: string,
  ) {
    assertWorkflowActionAllowed(instance.status, WorkflowAction.REASSIGN);

    const targetUser = await this.userModel.findOne({ _id: targetUserId, tenantId, isActive: true });
    if (!targetUser) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Target user not found or inactive.', HttpStatus.NOT_FOUND);
    }
    // Segregation of duties: a step is never handed to a user who may not approve the record.
    if ((await this.excludedApprovers(instance)).includes(targetUserId)) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'This user wrote or submitted the record, so the step cannot be reassigned to them.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const before = instanceSnapshot(instance);
    instance.overrideAssigneeUserId = targetUserId;
    await instance.save();

    // PLT-6: reassignment is an assignee change, not a step change — but the substitute still
    // needs a task-assigned notification, so it goes through the same event channel.
    await this.emitStepChanged(
      instance,
      template,
      WorkflowAction.REASSIGN,
      before.status as WorkflowInstanceStatus,
      instance.currentStepIndex,
      actor,
      reason,
    );

    return {
      before,
      after: toInstanceData(instance, template),
      auditAction: AuditAction.WORKFLOW_REASSIGNED,
      comment: reason,
    };
  }

  private assertEligibleAssignee(
    instance: WorkflowInstanceDocument,
    step: WorkflowTemplateStep,
    actor: WorkflowActor,
  ): void {
    if (instance.overrideAssigneeUserId) {
      if (instance.overrideAssigneeUserId !== actor.userId) {
        throw new AppException(
          ErrorCode.PERMISSION_DENIED,
          'This step has been reassigned to a different user.',
          HttpStatus.FORBIDDEN,
        );
      }
      return;
    }
    if (actor.roleId !== step.roleId.toString()) {
      throw new AppException(
        ErrorCode.PERMISSION_DENIED,
        'You are not an eligible assignee for this workflow step.',
        HttpStatus.FORBIDDEN,
      );
    }
  }

  // PLT-4 segregation of duties: the users the record's module names as never approving it (see
  // WorkflowExcludedApproversRegistry) — e.g. a document version's author and submitter.
  private excludedApprovers(instance: WorkflowInstanceDocument): Promise<string[]> {
    return this.excludedApproverRules.resolve(instance.tenantId.toString(), instance.entityType, instance.entityId, instance.submittedByUserId ?? null);
  }

  private async assertNotExcludedApprover(instance: WorkflowInstanceDocument, userId: string): Promise<void> {
    if ((await this.excludedApprovers(instance)).includes(userId)) {
      throw new AppException(
        ErrorCode.PERMISSION_DENIED,
        'You wrote or submitted this record, so another user must approve or reject it.',
        HttpStatus.FORBIDDEN,
      );
    }
  }

  private currentStepOrThrow(template: WorkflowTemplateDocument, stepIndex: number): WorkflowTemplateStep {
    const step = template.steps[stepIndex];
    if (!step) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'This workflow instance is not currently at a valid step.',
        HttpStatus.BAD_REQUEST,
      );
    }
    return step;
  }

  private async findTemplateForEntityTypeOrThrow(
    tenantId: string,
    entityType: string,
  ): Promise<WorkflowTemplateDocument> {
    const template = await this.templateModel.findOne({ tenantId, entityType, isActive: true });
    if (!template) {
      throw new AppException(
        ErrorCode.NOT_FOUND,
        `No active workflow template configured for entityType "${entityType}".`,
        HttpStatus.NOT_FOUND,
      );
    }
    return template;
  }

  private async findTemplateByIdOrThrow(tenantId: string, templateId: string): Promise<WorkflowTemplateDocument> {
    const template = await this.templateModel.findOne({ _id: templateId, tenantId });
    if (!template) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Workflow template not found.', HttpStatus.NOT_FOUND);
    }
    return template;
  }

  private async findInstanceOrThrow(tenantId: string, instanceId: string): Promise<WorkflowInstanceDocument> {
    const instance = await this.instanceModel.findOne({ _id: instanceId, tenantId });
    if (!instance) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Workflow instance not found.', HttpStatus.NOT_FOUND);
    }
    return instance;
  }

  // PLT-4 / PLT-6: the record's readable label, from the module that owns its type (tenant-scoped).
  private async recordLabel(tenantId: string, entityType: string, entityId: string): Promise<string | null> {
    const labels = await this.labelRegistry.resolve(tenantId, [{ entityType, entityId }]);
    return labels.get(workflowEntityKey({ entityType, entityId })) ?? null;
  }

  private async emitStepChanged(
    instance: WorkflowInstanceDocument,
    template: WorkflowTemplateDocument,
    action: WorkflowAction,
    fromStatus: WorkflowInstanceStatus,
    fromStepIndex: number,
    actor: WorkflowActor,
    comment: string | null,
  ): Promise<void> {
    // PLT-6: resolve the now-current step so the notification listener can fan task-assigned
    // notifications out to that step's role without re-fetching the template.
    const toStep =
      instance.status === WorkflowInstanceStatus.IN_PROGRESS
        ? (template.steps[instance.currentStepIndex] ?? null)
        : null;

    const event: WorkflowStepChangedEvent = {
      tenantId: instance.tenantId.toString(),
      entityType: instance.entityType,
      entityId: instance.entityId,
      instanceId: instance._id.toString(),
      action,
      fromStatus,
      toStatus: instance.status,
      fromStepIndex,
      toStepIndex: instance.currentStepIndex,
      actorId: actor.userId,
      actorFullName: actor.fullName,
      comment,
      toStepRoleId: toStep ? toStep.roleId.toString() : null,
      toStepName: toStep ? toStep.name : null,
      overrideAssigneeUserId: instance.overrideAssigneeUserId,
      submittedByUserId: instance.submittedByUserId,
      excludedApproverUserIds: toStep ? await this.excludedApprovers(instance) : [],
      entityLabel: await this.recordLabel(instance.tenantId.toString(), instance.entityType, instance.entityId),
    };
    this.eventEmitter.emit(WORKFLOW_STEP_CHANGED_EVENT, event);
  }
}

// PLT-4: the step about to be applied, for the record's binding (WorkflowRecordBindingRegistry).
function recordChange(
  instance: WorkflowInstanceDocument,
  template: WorkflowTemplateDocument,
  actor: WorkflowActor,
  comment: string | null,
  action: WorkflowRecordChange['action'],
  to: { toStatus: WorkflowInstanceStatus; toStepIndex: number; effectiveDate: string | null },
): WorkflowRecordChange {
  return {
    tenantId: instance.tenantId.toString(),
    entityType: instance.entityType,
    entityId: instance.entityId,
    action,
    fromStatus: instance.status,
    toStatus: to.toStatus,
    fromStepIndex: instance.currentStepIndex,
    toStepIndex: to.toStepIndex,
    stepCount: template.steps.length,
    actor: { userId: actor.userId, fullName: actor.fullName },
    comment,
    effectiveDate: to.effectiveDate,
    decidedAt: new Date(),
  };
}

// PLT-4: where an instance stands — what applyOrUndo puts back if the record cannot follow a step.
interface InstancePosition {
  status: WorkflowInstanceStatus;
  currentStepIndex: number;
  currentStepRoleId: string | null;
  overrideAssigneeUserId: string | null;
}

function instancePosition(instance: WorkflowInstanceDocument): InstancePosition {
  return {
    status: instance.status,
    currentStepIndex: instance.currentStepIndex,
    currentStepRoleId: instance.currentStepRoleId ?? null,
    overrideAssigneeUserId: instance.overrideAssigneeUserId ?? null,
  };
}

function instanceSnapshot(instance: WorkflowInstanceDocument): Record<string, unknown> {
  return {
    status: instance.status,
    currentStepIndex: instance.currentStepIndex,
    currentStepRoleId: instance.currentStepRoleId,
    overrideAssigneeUserId: instance.overrideAssigneeUserId,
  };
}

function toTemplateData(doc: {
  _id: unknown;
  tenantId: unknown;
  entityType: string;
  name: string;
  steps: Array<{ name: string; roleId: unknown; signatureMeaning: WorkflowTemplateStepData['signatureMeaning']; rejectToStepIndex: number | null }>;
  isActive: boolean;
}): WorkflowTemplateData {
  return {
    id: String(doc._id),
    tenantId: String(doc.tenantId),
    entityType: doc.entityType,
    name: doc.name,
    steps: doc.steps.map((step) => ({
      name: step.name,
      roleId: String(step.roleId),
      signatureMeaning: step.signatureMeaning,
      rejectToStepIndex: step.rejectToStepIndex ?? null,
    })),
    isActive: doc.isActive,
  };
}

function templateSnapshot(template: WorkflowTemplateDocument): Record<string, unknown> {
  return {
    name: template.name,
    stepCount: template.steps.length,
    isActive: template.isActive,
  };
}

function toInstanceData(instance: WorkflowInstanceDocument, template: WorkflowTemplateDocument): WorkflowInstanceData {
  const templateData = toTemplateData(template);
  const currentStep = templateData.steps[instance.currentStepIndex] ?? null;
  return {
    id: instance._id.toString(),
    tenantId: instance.tenantId.toString(),
    templateId: instance.templateId.toString(),
    entityType: instance.entityType,
    entityId: instance.entityId,
    status: instance.status,
    currentStepIndex: instance.currentStepIndex,
    currentStep,
    overrideAssigneeUserId: instance.overrideAssigneeUserId,
    totalSteps: templateData.steps.length,
    submittedByUserId: instance.submittedByUserId ?? null,
  };
}
