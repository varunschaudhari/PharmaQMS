import { ConfigModule } from '@nestjs/config';
import { EventEmitter2, EventEmitterModule } from '@nestjs/event-emitter';
import { JwtModule } from '@nestjs/jwt';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import {
  AuditAction,
  ErrorCode,
  SignatureMeaning,
  WORKFLOW_STEP_CHANGED_EVENT,
  WorkflowAction,
  WorkflowInstanceStatus,
  type WorkflowStepChangedEvent,
} from '@pharmaqms/shared';
import bcrypt from 'bcryptjs';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Model } from 'mongoose';
import { AppException } from '../../../common/exceptions/app.exception';
import { HttpStatus } from '@nestjs/common';
import { Role, RoleDocument, RoleSchema } from '../../auth/schemas/role.schema';
import { User, UserDocument, UserSchema } from '../../auth/schemas/user.schema';
import { esignConfig } from '../../esign/config/esign.config';
import { EsignService } from '../../esign/esign.service';
import { AuditService } from '../../audit/audit.service';
import { AuditEvent, AuditEventDocument, AuditEventSchema } from '../../audit/schemas/audit-event.schema';
import { hashEntitySnapshot } from '../../esign/snapshot-hash.util';
import { Signature, SignatureSchema } from '../../esign/schemas/signature.schema';
import { SigningTokenUsage, SigningTokenUsageSchema } from '../../esign/schemas/signing-token-usage.schema';
import { Tenant, TenantSchema } from '../../tenant/schemas/tenant.schema';
import { WorkflowInstance, WorkflowInstanceSchema } from '../schemas/workflow-instance.schema';
import { WorkflowTemplate, WorkflowTemplateSchema } from '../schemas/workflow-template.schema';
import { WorkflowEntityLabelRegistry } from '../workflow-entity-label.registry';
import { WorkflowRecordBindingRegistry, type WorkflowRecordChange } from '../workflow-record-binding.registry';
import { WorkflowExcludedApproversRegistry } from '../workflow-excluded-approvers.registry';
import { WorkflowService, type WorkflowActor } from '../workflow.service';
import { ReauthenticationModule } from '../../auth/reauthentication.module';

describe('PLT-4 WorkflowService', () => {
  let mongod: MongoMemoryServer;
  let moduleRef: TestingModule;
  let workflowService: WorkflowService;
  let esignService: EsignService;
  let roleModel: Model<RoleDocument>;
  let userModel: Model<UserDocument>;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [esignConfig] }),
        EventEmitterModule.forRoot(),
        JwtModule.register({}),
        MongooseModule.forRoot(mongod.getUri()),
        ReauthenticationModule,
        MongooseModule.forFeature([
          { name: WorkflowTemplate.name, schema: WorkflowTemplateSchema },
          { name: WorkflowInstance.name, schema: WorkflowInstanceSchema },
          { name: User.name, schema: UserSchema },
          { name: Role.name, schema: RoleSchema },
          { name: Tenant.name, schema: TenantSchema },
          { name: Signature.name, schema: SignatureSchema },
          { name: SigningTokenUsage.name, schema: SigningTokenUsageSchema },
          { name: AuditEvent.name, schema: AuditEventSchema },
        ]),
      ],
      providers: [WorkflowService, EsignService, AuditService, WorkflowEntityLabelRegistry, WorkflowRecordBindingRegistry, WorkflowExcludedApproversRegistry],
    }).compile();

    workflowService = moduleRef.get(WorkflowService);
    esignService = moduleRef.get(EsignService);
    roleModel = moduleRef.get(getModelToken(Role.name));
    userModel = moduleRef.get(getModelToken(User.name));
    await moduleRef.get(getModelToken(SigningTokenUsage.name)).init();
  });

  afterAll(async () => {
    await moduleRef.close();
    await mongod.stop();
  });

  function tenantId(): string {
    return new mongoose.Types.ObjectId().toString();
  }

  // PLT-6: submit() now records who submitted (submittedByUserId) — it only stamps the id, so a
  // synthetic author actor is enough for tests that don't assert on notifications.
  const author: WorkflowActor = {
    userId: new mongoose.Types.ObjectId().toString(),
    fullName: 'Doc Author',
    roleId: new mongoose.Types.ObjectId().toString(),
  };

  async function seedActor(tenant: string, roleName: string): Promise<{ actor: WorkflowActor; password: string }> {
    const role = await roleModel.create({ tenantId: tenant, name: roleName, permissions: [] });
    const password = 'Correct1!';
    const passwordHash = await bcrypt.hash(password, 10);
    const user = await userModel.create({
      tenantId: tenant,
      email: `${roleName.toLowerCase().replace(/\s+/g, '.')}@example.com`,
      fullName: roleName,
      passwordHash,
      roleId: role._id,
    });
    return {
      actor: { userId: user._id.toString(), fullName: user.fullName, roleId: role._id.toString() },
      password,
    };
  }

  async function signingTokenFor(tenant: string, actor: WorkflowActor, password: string): Promise<string> {
    const { signingToken } = await esignService.challenge(actor.userId, tenant, actor.fullName, password);
    return signingToken;
  }

  async function seedTwoStepTemplate(tenant: string) {
    const deptHead = await seedActor(tenant, 'Dept Head');
    const qaHead = await seedActor(tenant, 'QA Head');

    const template = await workflowService.createTemplate({
      tenantId: tenant,
      entityType: 'Document',
      name: 'SOP Approval',
      steps: [
        {
          name: 'Dept Head Review',
          roleId: deptHead.actor.roleId,
          signatureMeaning: SignatureMeaning.REVIEWED_BY,
          rejectToStepIndex: null,
        },
        {
          name: 'QA Head Approval',
          roleId: qaHead.actor.roleId,
          signatureMeaning: SignatureMeaning.APPROVED_BY,
          rejectToStepIndex: 0,
        },
      ],
    });

    return { template, deptHead, qaHead };
  }

  it('PLT-4: full happy path — submit, then two step approvals (two signatures) reach APPROVED', async () => {
    const tenant = tenantId();
    const { deptHead, qaHead } = await seedTwoStepTemplate(tenant);

    const submitted = await workflowService.submit(tenant, 'Document', 'doc-1', author);
    expect(submitted.before).toBeNull();
    expect(submitted.after.status).toBe(WorkflowInstanceStatus.IN_PROGRESS);
    expect(submitted.after.currentStepIndex).toBe(0);
    const instanceId = submitted.after.id;

    const deptHeadToken = await signingTokenFor(tenant, deptHead.actor, deptHead.password);
    const firstApproval = await workflowService.actOnStep(tenant, instanceId, deptHead.actor, {
      action: WorkflowAction.APPROVE,
      signingToken: deptHeadToken,
      entitySnapshot: { title: 'SOP-1', version: 1 },
    });
    expect(firstApproval.auditAction).toBe(AuditAction.WORKFLOW_STEP_APPROVED);
    expect(firstApproval.after.status).toBe(WorkflowInstanceStatus.IN_PROGRESS);
    expect(firstApproval.after.currentStepIndex).toBe(1);

    const qaHeadToken = await signingTokenFor(tenant, qaHead.actor, qaHead.password);
    const secondApproval = await workflowService.actOnStep(tenant, instanceId, qaHead.actor, {
      action: WorkflowAction.APPROVE,
      signingToken: qaHeadToken,
      entitySnapshot: { title: 'SOP-1', version: 1 },
    });
    expect(secondApproval.auditAction).toBe(AuditAction.WORKFLOW_APPROVED);
    expect(secondApproval.after.status).toBe(WorkflowInstanceStatus.APPROVED);

    const signatures = await esignService.findForEntity(tenant, 'Document', 'doc-1');
    expect(signatures).toHaveLength(2);
    expect(signatures.map((s) => s.meaning).sort()).toEqual(
      [SignatureMeaning.APPROVED_BY, SignatureMeaning.REVIEWED_BY].sort(),
    );
  });

  it('PLT-4: a non-assignee (wrong role) is blocked from approving', async () => {
    const tenant = tenantId();
    await seedTwoStepTemplate(tenant);
    const outsider = await seedActor(tenant, 'Outsider');

    const submitted = await workflowService.submit(tenant, 'Document', 'doc-2', author);
    const outsiderToken = await signingTokenFor(tenant, outsider.actor, outsider.password);

    await expect(
      workflowService.actOnStep(tenant, submitted.after.id, outsider.actor, {
        action: WorkflowAction.APPROVE,
        signingToken: outsiderToken,
        entitySnapshot: {},
      }),
    ).rejects.toThrow(AppException);
  });

  it('PLT-4: reject at the first step returns the instance to DRAFT (the author)', async () => {
    const tenant = tenantId();
    const { deptHead } = await seedTwoStepTemplate(tenant);

    const submitted = await workflowService.submit(tenant, 'Document', 'doc-3', author);
    const result = await workflowService.actOnStep(tenant, submitted.after.id, deptHead.actor, {
      action: WorkflowAction.REJECT,
      comment: 'Needs more detail before review.',
    });

    expect(result.auditAction).toBe(AuditAction.WORKFLOW_REJECTED);
    expect(result.comment).toBe('Needs more detail before review.');
    expect(result.after.status).toBe(WorkflowInstanceStatus.DRAFT);
    expect(result.after.currentStepIndex).toBe(-1);
  });

  it('PLT-4: reject at a later step returns to its configured earlier step, not necessarily all the way to draft', async () => {
    const tenant = tenantId();
    const { deptHead, qaHead } = await seedTwoStepTemplate(tenant);

    const submitted = await workflowService.submit(tenant, 'Document', 'doc-4', author);
    const deptHeadToken = await signingTokenFor(tenant, deptHead.actor, deptHead.password);
    await workflowService.actOnStep(tenant, submitted.after.id, deptHead.actor, {
      action: WorkflowAction.APPROVE,
      signingToken: deptHeadToken,
      entitySnapshot: {},
    });

    const rejection = await workflowService.actOnStep(tenant, submitted.after.id, qaHead.actor, {
      action: WorkflowAction.REJECT,
      comment: 'Formatting issues — send back to dept head.',
    });

    expect(rejection.after.status).toBe(WorkflowInstanceStatus.IN_PROGRESS);
    expect(rejection.after.currentStepIndex).toBe(0); // step1.rejectToStepIndex === 0, not DRAFT
  });

  it('PLT-4: reassign is audited with a reason and changes who may act on the step', async () => {
    const tenant = tenantId();
    const { deptHead } = await seedTwoStepTemplate(tenant);
    const substitute = await seedActor(tenant, 'Substitute Reviewer');

    const submitted = await workflowService.submit(tenant, 'Document', 'doc-5', author);
    const reassignment = await workflowService.actOnStep(tenant, submitted.after.id, deptHead.actor, {
      action: WorkflowAction.REASSIGN,
      userId: substitute.actor.userId,
      reason: 'Dept head is on leave.',
    });

    expect(reassignment.auditAction).toBe(AuditAction.WORKFLOW_REASSIGNED);
    expect(reassignment.comment).toBe('Dept head is on leave.');
    expect(reassignment.after.overrideAssigneeUserId).toBe(substitute.actor.userId);

    // The original role-holder can no longer act — the instance was reassigned to a specific user.
    const deptHeadToken = await signingTokenFor(tenant, deptHead.actor, deptHead.password);
    await expect(
      workflowService.actOnStep(tenant, submitted.after.id, deptHead.actor, {
        action: WorkflowAction.APPROVE,
        signingToken: deptHeadToken,
        entitySnapshot: {},
      }),
    ).rejects.toThrow(AppException);

    // The reassigned substitute can act, despite not holding the step's role.
    const substituteToken = await signingTokenFor(tenant, substitute.actor, substitute.password);
    const approval = await workflowService.actOnStep(tenant, submitted.after.id, substitute.actor, {
      action: WorkflowAction.APPROVE,
      signingToken: substituteToken,
      entitySnapshot: {},
    });
    expect(approval.after.currentStepIndex).toBe(1);
  });

  it('PLT-4: invalid transitions throw — cannot re-submit an in-progress instance or act on an approved one', async () => {
    const tenant = tenantId();
    const { deptHead, qaHead } = await seedTwoStepTemplate(tenant);

    const submitted = await workflowService.submit(tenant, 'Document', 'doc-6', author);
    await expect(workflowService.submit(tenant, 'Document', 'doc-6', author)).rejects.toThrow(/Invalid workflow transition/);

    const deptHeadToken = await signingTokenFor(tenant, deptHead.actor, deptHead.password);
    await workflowService.actOnStep(tenant, submitted.after.id, deptHead.actor, {
      action: WorkflowAction.APPROVE,
      signingToken: deptHeadToken,
      entitySnapshot: {},
    });
    const qaHeadToken = await signingTokenFor(tenant, qaHead.actor, qaHead.password);
    await workflowService.actOnStep(tenant, submitted.after.id, qaHead.actor, {
      action: WorkflowAction.APPROVE,
      signingToken: qaHeadToken,
      entitySnapshot: {},
    });

    const anotherToken = await signingTokenFor(tenant, qaHead.actor, qaHead.password);
    await expect(
      workflowService.actOnStep(tenant, submitted.after.id, qaHead.actor, {
        action: WorkflowAction.APPROVE,
        signingToken: anotherToken,
        entitySnapshot: {},
      }),
    ).rejects.toThrow(/Invalid workflow transition/);
  });

  it('PLT-4: workflow instances are tenant-isolated — each tenant gets its own independent instance', async () => {
    const tenantA = tenantId();
    const tenantB = tenantId();
    await seedTwoStepTemplate(tenantA);
    await seedTwoStepTemplate(tenantB);

    const instanceA = await workflowService.submit(tenantA, 'Document', 'shared-entity-id', author);
    const instanceB = await workflowService.submit(tenantB, 'Document', 'shared-entity-id', author);

    expect(instanceA.after.id).not.toBe(instanceB.after.id);
    expect(instanceA.after.tenantId).toBe(tenantA);
    expect(instanceB.after.tenantId).toBe(tenantB);
  });

  it('PLT-4: my-pending-tasks lists instances awaiting the actor\'s role, and reassigned instances awaiting the specific user', async () => {
    const tenant = tenantId();
    const { deptHead, qaHead } = await seedTwoStepTemplate(tenant);

    const submitted = await workflowService.submit(tenant, 'Document', 'doc-pending-1', author);
    const deptHeadTasks = await workflowService.myPendingTasks(tenant, deptHead.actor);
    expect(deptHeadTasks.some((task) => task.id === submitted.after.id)).toBe(true);

    const qaHeadTasksBefore = await workflowService.myPendingTasks(tenant, qaHead.actor);
    expect(qaHeadTasksBefore.some((task) => task.id === submitted.after.id)).toBe(false);
  });

  it('PLT-4: my-pending-tasks labels each task with its record, asking the owning module within the caller\'s tenant; records it cannot label get null', async () => {
    const tenant = tenantId();
    const { deptHead } = await seedTwoStepTemplate(tenant);
    const resolverCalls: Array<{ tenantId: string; entityIds: string[] }> = [];
    moduleRef.get(WorkflowEntityLabelRegistry).register('Document', async (resolverTenantId, entityIds) => {
      resolverCalls.push({ tenantId: resolverTenantId, entityIds });
      return new Map(entityIds.filter((id) => id === 'doc-labelled').map((id) => [id, 'SOP-QA-001 v1.0 — Gowning Procedure']));
    });

    const labelled = await workflowService.submit(tenant, 'Document', 'doc-labelled', author);
    const unlabelled = await workflowService.submit(tenant, 'Document', 'doc-not-found', author);
    const tasks = await workflowService.myPendingTasks(tenant, deptHead.actor);

    expect(tasks.find((task) => task.id === labelled.after.id)?.entityLabel).toBe('SOP-QA-001 v1.0 — Gowning Procedure');
    expect(tasks.find((task) => task.id === unlabelled.after.id)?.entityLabel).toBeNull();
    // Every lookup (the task list, and each step-changed event for notifications) stays in the
    // caller's tenant; the task list asks once for all of its records.
    expect(resolverCalls.every((call) => call.tenantId === tenant)).toBe(true);
    expect(resolverCalls[resolverCalls.length - 1]).toEqual({ tenantId: tenant, entityIds: expect.arrayContaining(['doc-labelled', 'doc-not-found']) });
  });

  it('PLT-6: the step-changed event names the record with its label from the owning module (null when it has none), for notifications', async () => {
    const tenant = tenantId();
    const reviewer = await seedActor(tenant, 'Label Reviewer');
    await workflowService.createTemplate({
      tenantId: tenant,
      entityType: 'LabelledRecord',
      name: 'Labelled record approval',
      steps: [{ name: 'Review', roleId: reviewer.actor.roleId, signatureMeaning: SignatureMeaning.REVIEWED_BY, rejectToStepIndex: null }],
    });
    moduleRef.get(WorkflowEntityLabelRegistry).register('LabelledRecord', async (resolverTenantId, ids) =>
      new Map(resolverTenantId === tenant ? ids.filter((entityId) => entityId === 'rec-1').map((entityId) => [entityId, 'LR-0001 — Labelled record']) : []),
    );
    const emitted: WorkflowStepChangedEvent[] = [];
    const emitter = moduleRef.get(EventEmitter2);
    const listener = (event: WorkflowStepChangedEvent) => emitted.push(event);
    emitter.on(WORKFLOW_STEP_CHANGED_EVENT, listener);

    await workflowService.submit(tenant, 'LabelledRecord', 'rec-1', author);
    await workflowService.submit(tenant, 'LabelledRecord', 'rec-unknown', author);
    emitter.off(WORKFLOW_STEP_CHANGED_EVENT, listener);

    expect(emitted.find((event) => event.entityId === 'rec-1')?.entityLabel).toBe('LR-0001 — Labelled record');
    expect(emitted.find((event) => event.entityId === 'rec-unknown')?.entityLabel).toBeNull();
  });

  it('CHG-3: a template variant key picks the steps (e.g. by risk) while the instance, signatures and audit stay on the record type; a resubmission follows the new variant', async () => {
    const tenant = tenantId();
    const qa = await seedActor(tenant, 'QA Head');
    const site = await seedActor(tenant, 'Site Head');
    const step = (name: string, roleId: string, rejectToStepIndex: number | null = null) => ({
      name,
      roleId,
      signatureMeaning: SignatureMeaning.APPROVED_BY,
      rejectToStepIndex,
    });
    await workflowService.createTemplate({ tenantId: tenant, entityType: 'ChangeRequest:minor', name: 'Minor change', steps: [step('QA', qa.actor.roleId)] });
    await workflowService.createTemplate({
      tenantId: tenant,
      entityType: 'ChangeRequest:major',
      name: 'Major change',
      steps: [step('QA', qa.actor.roleId), step('Site head', site.actor.roleId, 0)],
    });

    const minor = await workflowService.submit(tenant, 'ChangeRequest', 'cr-1', author, { templateEntityType: 'ChangeRequest:minor' });
    expect(minor.after.entityType).toBe('ChangeRequest');
    expect(minor.after.totalSteps).toBe(1);

    // Rejected, reclassified as major and resubmitted: the same instance now has two steps.
    await workflowService.actOnStep(tenant, minor.after.id, qa.actor, { action: WorkflowAction.REJECT, comment: 'This is a major change.' });
    const major = await workflowService.submit(tenant, 'ChangeRequest', 'cr-1', author, { templateEntityType: 'ChangeRequest:major' });
    expect(major.after.id).toBe(minor.after.id);
    expect(major.after.totalSteps).toBe(2);

    const token = await signingTokenFor(tenant, qa.actor, qa.password);
    const first = await workflowService.actOnStep(tenant, major.after.id, qa.actor, { action: WorkflowAction.APPROVE, signingToken: token, entitySnapshot: {} });
    expect(first.after.status).toBe(WorkflowInstanceStatus.IN_PROGRESS);
    expect(await esignService.findForEntity(tenant, 'ChangeRequest', 'cr-1')).toHaveLength(1);

    // No variant configured → a clear error, nothing submitted.
    await expect(workflowService.submit(tenant, 'ChangeRequest', 'cr-2', author, { templateEntityType: 'ChangeRequest:unknown' })).rejects.toThrow(
      'No active workflow template configured for entityType "ChangeRequest:unknown".',
    );
  });
  it('PLT-4 segregation of duties: users a record\'s module names (its author, its submitter) can never approve or reject it — even holding the step role — nor be reassigned it, and do not get it as a task', async () => {
    const tenant = tenantId();
    const reviewer = await seedActor(tenant, 'Owned Reviewer');
    const deputy = await seedActor(tenant, 'Owned Deputy');
    // The deputy holds the same review role.
    deputy.actor.roleId = reviewer.actor.roleId;
    await userModel.updateOne({ _id: deputy.actor.userId }, { $set: { roleId: reviewer.actor.roleId } });
    await workflowService.createTemplate({
      tenantId: tenant,
      entityType: 'OwnedRecord',
      name: 'Owned record approval',
      steps: [{ name: 'Review', roleId: reviewer.actor.roleId, signatureMeaning: SignatureMeaning.REVIEWED_BY, rejectToStepIndex: null }],
    });
    const excludedFor: Array<{ tenantId: string; entityId: string; submittedByUserId: string | null }> = [];
    moduleRef.get(WorkflowExcludedApproversRegistry).register('OwnedRecord', async (excludedTenantId, entityId, submittedByUserId) => {
      excludedFor.push({ tenantId: excludedTenantId, entityId, submittedByUserId });
      return submittedByUserId ? [submittedByUserId] : [];
    });

    // The reviewer submits a record their own role reviews.
    const emitted: WorkflowStepChangedEvent[] = [];
    const listener = (event: WorkflowStepChangedEvent) => emitted.push(event);
    moduleRef.get(EventEmitter2).on(WORKFLOW_STEP_CHANGED_EVENT, listener);
    const submitted = await workflowService.submit(tenant, 'OwnedRecord', 'rec-own', reviewer.actor);
    moduleRef.get(EventEmitter2).off(WORKFLOW_STEP_CHANGED_EVENT, listener);
    expect(submitted.after.submittedByUserId).toBe(reviewer.actor.userId);
    // PLT-6: the task-assigned notification is told who must not be notified.
    expect(emitted.find((event) => event.entityId === 'rec-own')?.excludedApproverUserIds).toEqual([reviewer.actor.userId]);
    // The instance tells the approval page who may not act.
    expect((await workflowService.getInstance(tenant, submitted.after.id)).excludedApproverUserIds).toEqual([reviewer.actor.userId]);
    const token = await signingTokenFor(tenant, reviewer.actor, reviewer.password);

    const ownApproval = workflowService.actOnStep(tenant, submitted.after.id, reviewer.actor, { action: WorkflowAction.APPROVE, signingToken: token, entitySnapshot: {} });
    await expect(ownApproval).rejects.toThrow('You wrote or submitted this record, so another user must approve or reject it.');
    await expect(ownApproval).rejects.toMatchObject({ status: HttpStatus.FORBIDDEN });
    await expect(workflowService.actOnStep(tenant, submitted.after.id, reviewer.actor, { action: WorkflowAction.REJECT, comment: 'Withdrawing.' })).rejects.toThrow(
      'another user must approve or reject it',
    );
    expect(await esignService.findForEntity(tenant, 'OwnedRecord', 'rec-own')).toHaveLength(0);
    // The refused approval did not burn the token.
    await expect(esignService.verifyAndConsumeSigningToken(token, reviewer.actor.userId)).resolves.toMatchObject({ userId: reviewer.actor.userId });

    // Not in the submitter's queue; in the deputy's.
    expect((await workflowService.myPendingTasks(tenant, reviewer.actor)).some((task) => task.id === submitted.after.id)).toBe(false);
    expect((await workflowService.myPendingTasks(tenant, deputy.actor)).some((task) => task.id === submitted.after.id)).toBe(true);

    // A reassignment cannot hand the step to them.
    await expect(
      workflowService.actOnStep(tenant, submitted.after.id, deputy.actor, { action: WorkflowAction.REASSIGN, userId: reviewer.actor.userId, reason: 'On leave.' }),
    ).rejects.toThrow('cannot be reassigned to them');

    // The deputy signs as normal; every lookup stayed in the tenant.
    const deputyToken = await signingTokenFor(tenant, deputy.actor, deputy.password);
    const approval = await workflowService.actOnStep(tenant, submitted.after.id, deputy.actor, { action: WorkflowAction.APPROVE, signingToken: deputyToken, entitySnapshot: {} });
    expect(approval.after.status).toBe(WorkflowInstanceStatus.APPROVED);
    expect(excludedFor.every((call) => call.tenantId === tenant && call.entityId === 'rec-own')).toBe(true);
  });

  it('PLT-4: a record type whose module names no excluded approvers keeps its existing rule — the step role decides', async () => {
    const tenant = tenantId();
    const { deptHead } = await seedTwoStepTemplate(tenant);
    // The dept head submits a 'Document' (no binding in this spec) and may still sign its review.
    const submitted = await workflowService.submit(tenant, 'Document', 'doc-unbound', deptHead.actor);
    const token = await signingTokenFor(tenant, deptHead.actor, deptHead.password);
    const approval = await workflowService.actOnStep(tenant, submitted.after.id, deptHead.actor, { action: WorkflowAction.APPROVE, signingToken: token, entitySnapshot: {} });
    expect(approval.after.currentStepIndex).toBe(1);
  });

  it('DOC-3 / PLT-4: withdraw takes an in-progress submission back to draft and announces it as a withdrawal; only while in progress; it can be submitted again', async () => {
    const tenant = tenantId();
    await seedTwoStepTemplate(tenant);
    const submitted = await workflowService.submit(tenant, 'Document', 'doc-withdrawn', author);
    const emitted: WorkflowStepChangedEvent[] = [];
    const emitter = moduleRef.get(EventEmitter2);
    const listener = (event: WorkflowStepChangedEvent) => emitted.push(event);
    emitter.on(WORKFLOW_STEP_CHANGED_EVENT, listener);

    const { before, after } = await workflowService.withdraw(tenant, 'Document', 'doc-withdrawn', author, 'Wrong attachment.');
    emitter.off(WORKFLOW_STEP_CHANGED_EVENT, listener);
    expect(before).toMatchObject({ status: WorkflowInstanceStatus.IN_PROGRESS, currentStepIndex: 0 });
    expect(after).toMatchObject({ id: submitted.after.id, status: WorkflowInstanceStatus.DRAFT, currentStepIndex: -1 });
    expect(emitted).toEqual([expect.objectContaining({ action: WorkflowAction.WITHDRAW, toStatus: WorkflowInstanceStatus.DRAFT, comment: 'Wrong attachment.' })]);

    await expect(workflowService.withdraw(tenant, 'Document', 'doc-withdrawn', author, 'Again.')).rejects.toThrow('Invalid workflow transition');
    await expect(workflowService.withdraw(tenant, 'Document', 'doc-never-submitted', author, 'x')).rejects.toThrow('Workflow instance not found.');
    expect((await workflowService.submit(tenant, 'Document', 'doc-withdrawn', author)).after.status).toBe(WorkflowInstanceStatus.IN_PROGRESS);
  });

  describe('PLT-4 record bindings (the record follows its workflow inside the approve/reject call)', () => {
    async function seedBoundTemplate(tenant: string, entityType: string) {
      const reviewer = await seedActor(tenant, `${entityType} Reviewer`);
      const approver = await seedActor(tenant, `${entityType} Approver`);
      await workflowService.createTemplate({
        tenantId: tenant,
        entityType,
        name: `${entityType} approval`,
        steps: [
          { name: 'Review', roleId: reviewer.actor.roleId, signatureMeaning: SignatureMeaning.REVIEWED_BY, rejectToStepIndex: null },
          { name: 'Approval', roleId: approver.actor.roleId, signatureMeaning: SignatureMeaning.APPROVED_BY, rejectToStepIndex: 0 },
        ],
      });
      return { reviewer, approver };
    }

    it('PLT-4: a binding that refuses a step stops it before the signing token is consumed, anything is signed or the instance moves', async () => {
      const tenant = tenantId();
      const { reviewer } = await seedBoundTemplate(tenant, 'RefusingRecord');
      const apply = jest.fn();
      moduleRef.get(WorkflowRecordBindingRegistry).register('RefusingRecord', {
        assertCanApply: async () => {
          throw new AppException(ErrorCode.VALIDATION_ERROR, 'The record is not awaiting approval.', HttpStatus.BAD_REQUEST);
        },
        apply,
        buildSignatureSnapshot: async () => ({}),
      });
      const submitted = await workflowService.submit(tenant, 'RefusingRecord', 'rec-refused', author);
      const token = await signingTokenFor(tenant, reviewer.actor, reviewer.password);

      await expect(
        workflowService.actOnStep(tenant, submitted.after.id, reviewer.actor, { action: WorkflowAction.APPROVE, signingToken: token, entitySnapshot: {} }),
      ).rejects.toThrow('The record is not awaiting approval.');
      await expect(
        workflowService.actOnStep(tenant, submitted.after.id, reviewer.actor, { action: WorkflowAction.REJECT, comment: 'Not ready.' }),
      ).rejects.toThrow('The record is not awaiting approval.');

      expect(apply).not.toHaveBeenCalled();
      expect(await esignService.findForEntity(tenant, 'RefusingRecord', 'rec-refused')).toHaveLength(0);
      const instance = await workflowService.getInstance(tenant, submitted.after.id);
      expect(instance).toMatchObject({ status: WorkflowInstanceStatus.IN_PROGRESS, currentStepIndex: 0 });
      // The refused approval did not burn the signer's one-time token.
      await expect(esignService.verifyAndConsumeSigningToken(token, reviewer.actor.userId)).resolves.toMatchObject({ userId: reviewer.actor.userId });
    });

    it('PLT-4: the binding checks each step as it will be, then applies it inside the call — after the instance is saved, before the step-changed event', async () => {
      const tenant = tenantId();
      const { reviewer, approver } = await seedBoundTemplate(tenant, 'BoundRecord');
      const calls: string[] = [];
      const checked: WorkflowRecordChange[] = [];
      moduleRef.get(WorkflowRecordBindingRegistry).register('BoundRecord', {
        assertCanApply: async (change) => {
          calls.push(`check:${change.action}`);
          checked.push(change);
        },
        apply: async (change) => {
          // The instance is already saved when the record follows it.
          const saved = await workflowService.getInstance(change.tenantId, (await workflowService.findInstanceForEntity(change.tenantId, change.entityType, change.entityId))!.id);
          calls.push(`apply:${change.action}:${saved.status}:${saved.currentStepIndex}`);
        },
        buildSignatureSnapshot: async () => ({}),
      });
      const emitter = moduleRef.get(EventEmitter2);
      const listener = (event: WorkflowStepChangedEvent) => calls.push(`event:${event.action}`);
      emitter.on(WORKFLOW_STEP_CHANGED_EVENT, listener);

      const submitted = await workflowService.submit(tenant, 'BoundRecord', 'rec-1', author);
      const reviewToken = await signingTokenFor(tenant, reviewer.actor, reviewer.password);
      await workflowService.actOnStep(tenant, submitted.after.id, reviewer.actor, { action: WorkflowAction.APPROVE, signingToken: reviewToken, entitySnapshot: {} });
      await workflowService.actOnStep(tenant, submitted.after.id, approver.actor, { action: WorkflowAction.REJECT, comment: 'Back to review.' });
      const approveToken = await signingTokenFor(tenant, reviewer.actor, reviewer.password);
      await workflowService.actOnStep(tenant, submitted.after.id, reviewer.actor, { action: WorkflowAction.APPROVE, signingToken: approveToken, entitySnapshot: {} });
      const finalToken = await signingTokenFor(tenant, approver.actor, approver.password);
      await workflowService.actOnStep(tenant, submitted.after.id, approver.actor, { action: WorkflowAction.APPROVE, signingToken: finalToken, entitySnapshot: {}, comment: 'Approved.' });
      emitter.off(WORKFLOW_STEP_CHANGED_EVENT, listener);

      expect(calls).toEqual([
        // Submission is the module's own business — the binding is not involved.
        'event:submit',
        'check:approve', 'apply:approve:in_progress:1', 'event:approve',
        'check:reject', 'apply:reject:in_progress:0', 'event:reject',
        'check:approve', 'apply:approve:in_progress:1', 'event:approve',
        'check:approve', 'apply:approve:approved:1', 'event:approve',
      ]);
      expect(checked.map(({ action, fromStatus, toStatus, fromStepIndex, toStepIndex, stepCount }) => ({ action, fromStatus, toStatus, fromStepIndex, toStepIndex, stepCount }))).toEqual([
        { action: WorkflowAction.APPROVE, fromStatus: WorkflowInstanceStatus.IN_PROGRESS, toStatus: WorkflowInstanceStatus.IN_PROGRESS, fromStepIndex: 0, toStepIndex: 1, stepCount: 2 },
        { action: WorkflowAction.REJECT, fromStatus: WorkflowInstanceStatus.IN_PROGRESS, toStatus: WorkflowInstanceStatus.IN_PROGRESS, fromStepIndex: 1, toStepIndex: 0, stepCount: 2 },
        { action: WorkflowAction.APPROVE, fromStatus: WorkflowInstanceStatus.IN_PROGRESS, toStatus: WorkflowInstanceStatus.IN_PROGRESS, fromStepIndex: 0, toStepIndex: 1, stepCount: 2 },
        { action: WorkflowAction.APPROVE, fromStatus: WorkflowInstanceStatus.IN_PROGRESS, toStatus: WorkflowInstanceStatus.APPROVED, fromStepIndex: 1, toStepIndex: 1, stepCount: 2 },
      ]);
      expect(checked[3]).toMatchObject({ tenantId: tenant, entityType: 'BoundRecord', entityId: 'rec-1', actor: { userId: approver.actor.userId, fullName: approver.actor.fullName }, comment: 'Approved.' });
      expect(checked[1].comment).toBe('Back to review.');
    });

    it('PLT-4: when the record cannot follow a saved step, the step is undone (audited) and the error reaches the caller; the approver can act again', async () => {
      const tenant = tenantId();
      const { reviewer } = await seedBoundTemplate(tenant, 'FailingRecord');
      let failuresLeft = 1;
      moduleRef.get(WorkflowRecordBindingRegistry).register('FailingRecord', {
        assertCanApply: async () => undefined,
        apply: async () => {
          if (failuresLeft > 0) {
            failuresLeft -= 1;
            throw new Error('Record store unavailable');
          }
        },
        buildSignatureSnapshot: async () => ({}),
      });
      const emitted: WorkflowStepChangedEvent[] = [];
      const emitter = moduleRef.get(EventEmitter2);
      const listener = (event: WorkflowStepChangedEvent) => emitted.push(event);

      const submitted = await workflowService.submit(tenant, 'FailingRecord', 'rec-failing', author);
      emitter.on(WORKFLOW_STEP_CHANGED_EVENT, listener);
      const token = await signingTokenFor(tenant, reviewer.actor, reviewer.password);
      await expect(
        workflowService.actOnStep(tenant, submitted.after.id, reviewer.actor, { action: WorkflowAction.APPROVE, signingToken: token, entitySnapshot: {} }),
      ).rejects.toThrow('Record store unavailable');
      emitter.off(WORKFLOW_STEP_CHANGED_EVENT, listener);

      // Nobody is told the step happened, and the instance is back where it was.
      expect(emitted).toHaveLength(0);
      const instance = await workflowService.getInstance(tenant, submitted.after.id);
      expect(instance).toMatchObject({ status: WorkflowInstanceStatus.IN_PROGRESS, currentStepIndex: 0 });
      const auditModel = moduleRef.get<Model<AuditEventDocument>>(getModelToken(AuditEvent.name));
      const undone = await auditModel.findOne({ tenantId: tenant, entityId: 'rec-failing', action: 'workflow_step_rolled_back' });
      expect(undone!.reason).toBe('The record could not follow this approve step, so the step was undone: Record store unavailable');

      // The approver can act again once the record can follow.
      const retry = await workflowService.actOnStep(tenant, submitted.after.id, reviewer.actor, {
        action: WorkflowAction.APPROVE,
        signingToken: await signingTokenFor(tenant, reviewer.actor, reviewer.password),
        entitySnapshot: {},
      });
      expect(retry.after.currentStepIndex).toBe(1);
    });

    it('PLT-3 / PLT-4 (Iron Rule 4): a bound record is signed over the snapshot its module builds on the server, never the one the caller sends', async () => {
      const tenant = tenantId();
      const { reviewer } = await seedBoundTemplate(tenant, 'SnapshotRecord');
      const serverSnapshot = { code: 'SR-001', content: { sha256: 'abc123' } };
      const requested: Array<{ tenantId: string; entityId: string }> = [];
      moduleRef.get(WorkflowRecordBindingRegistry).register('SnapshotRecord', {
        assertCanApply: async () => undefined,
        apply: async () => undefined,
        buildSignatureSnapshot: async (snapshotTenantId, entityId) => {
          requested.push({ tenantId: snapshotTenantId, entityId });
          return serverSnapshot;
        },
      });
      const submitted = await workflowService.submit(tenant, 'SnapshotRecord', 'rec-snap', author);
      const token = await signingTokenFor(tenant, reviewer.actor, reviewer.password);
      const forged = { code: 'SR-001', content: { sha256: 'something-else' } };
      await workflowService.actOnStep(tenant, submitted.after.id, reviewer.actor, { action: WorkflowAction.APPROVE, signingToken: token, entitySnapshot: forged });

      const [signature] = await esignService.findForEntity(tenant, 'SnapshotRecord', 'rec-snap');
      expect(signature.snapshotHash).toBe(hashEntitySnapshot(serverSnapshot));
      expect(signature.snapshotHash).not.toBe(hashEntitySnapshot(forged));
      expect(requested).toEqual([{ tenantId: tenant, entityId: 'rec-snap' }]);
    });

    it('PLT-4: an entity type can have only one binding', () => {
      const registry = moduleRef.get(WorkflowRecordBindingRegistry);
      const binding = { assertCanApply: async () => undefined, apply: async () => undefined, buildSignatureSnapshot: async () => ({}) };
      registry.register('OnceOnly', binding);
      expect(() => registry.register('OnceOnly', binding)).toThrow('already registered');
      expect(registry.get('OnceOnly')).toBe(binding);
      expect(registry.get('Unbound')).toBeNull();
    });
  });
});
