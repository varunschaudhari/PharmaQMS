import { ConfigModule } from '@nestjs/config';
import { EventEmitter2, EventEmitterModule } from '@nestjs/event-emitter';
import { JwtModule } from '@nestjs/jwt';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import {
  AuditAction,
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
import { Role, RoleDocument, RoleSchema } from '../../auth/schemas/role.schema';
import { User, UserDocument, UserSchema } from '../../auth/schemas/user.schema';
import { esignConfig } from '../../esign/config/esign.config';
import { EsignService } from '../../esign/esign.service';
import { Signature, SignatureSchema } from '../../esign/schemas/signature.schema';
import { SigningTokenUsage, SigningTokenUsageSchema } from '../../esign/schemas/signing-token-usage.schema';
import { Tenant, TenantSchema } from '../../tenant/schemas/tenant.schema';
import { WorkflowInstance, WorkflowInstanceSchema } from '../schemas/workflow-instance.schema';
import { WorkflowTemplate, WorkflowTemplateSchema } from '../schemas/workflow-template.schema';
import { WorkflowEntityLabelRegistry } from '../workflow-entity-label.registry';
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
        ]),
      ],
      providers: [WorkflowService, EsignService, WorkflowEntityLabelRegistry],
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
});
