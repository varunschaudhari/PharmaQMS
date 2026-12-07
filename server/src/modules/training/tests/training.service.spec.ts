import { ConfigModule } from '@nestjs/config';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { JwtModule } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { TrainingAssignmentStatus } from '@pharmaqms/shared';
import bcrypt from 'bcryptjs';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Model } from 'mongoose';
import { AppException } from '../../../common/exceptions/app.exception';
import { AuditService } from '../../../platform/audit/audit.service';
import { AuditEvent, AuditEventDocument, AuditEventSchema } from '../../../platform/audit/schemas/audit-event.schema';
import { Role, RoleSchema } from '../../../platform/auth/schemas/role.schema';
import { User, UserDocument, UserSchema } from '../../../platform/auth/schemas/user.schema';
import { esignConfig } from '../../../platform/esign/config/esign.config';
import { EsignService } from '../../../platform/esign/esign.service';
import { hashEntitySnapshot } from '../../../platform/esign/snapshot-hash.util';
import { Signature, SignatureSchema } from '../../../platform/esign/schemas/signature.schema';
import { SigningTokenUsage, SigningTokenUsageSchema } from '../../../platform/esign/schemas/signing-token-usage.schema';
import { PdfRenderService } from '../../../common/pdf/pdf-render.service';
import { NOTIFICATION_JOBS } from '../../../platform/notifications/jobs/notification-jobs.interface';
import { NotificationsService } from '../../../platform/notifications/notifications.service';
import { Notification, NotificationSchema } from '../../../platform/notifications/schemas/notification.schema';
import { Department, DepartmentDocument, DepartmentSchema } from '../../../platform/tenant/schemas/department.schema';
import { Tenant, TenantDocument, TenantSchema } from '../../../platform/tenant/schemas/tenant.schema';
import {
  DocumentTrainingTarget,
  DocumentTrainingTargetDocument,
  DocumentTrainingTargetSchema,
} from '../schemas/document-training-target.schema';
import { ExternalTrainingRecord, ExternalTrainingRecordSchema } from '../schemas/external-training-record.schema';
import { TrainingAssessmentAttempt, TrainingAssessmentAttemptSchema } from '../schemas/training-assessment-attempt.schema';
import { TrainingAssessment, TrainingAssessmentSchema } from '../schemas/training-assessment.schema';
import { TrainingAssignment, TrainingAssignmentDocument, TrainingAssignmentSchema } from '../schemas/training-assignment.schema';
import { TrainingAssessmentService } from '../training-assessment.service';
import { TrainingService } from '../training.service';
import { ReauthenticationModule } from '../../../platform/auth/reauthentication.module';

describe('TRN-1 TRN-2 TRN-3 TRN-5 TrainingService', () => {
  let mongod: MongoMemoryServer;
  let moduleRef: TestingModule;
  let trainingService: TrainingService;
  let assignmentModel: Model<TrainingAssignmentDocument>;
  let targetModel: Model<DocumentTrainingTargetDocument>;
  let userModel: Model<UserDocument>;
  let departmentModel: Model<DepartmentDocument>;
  let tenantModel: Model<TenantDocument>;
  let auditEventModel: Model<AuditEventDocument>;
  let esignService: EsignService;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [esignConfig] }),
        JwtModule.register({}),
        MongooseModule.forRoot(mongod.getUri()),
        ReauthenticationModule,
        MongooseModule.forFeature([
          { name: TrainingAssignment.name, schema: TrainingAssignmentSchema },
          { name: DocumentTrainingTarget.name, schema: DocumentTrainingTargetSchema },
          { name: TrainingAssessment.name, schema: TrainingAssessmentSchema },
          { name: TrainingAssessmentAttempt.name, schema: TrainingAssessmentAttemptSchema },
          { name: ExternalTrainingRecord.name, schema: ExternalTrainingRecordSchema },
          { name: User.name, schema: UserSchema },
          { name: Role.name, schema: RoleSchema },
          { name: Department.name, schema: DepartmentSchema },
          { name: Tenant.name, schema: TenantSchema },
          { name: Signature.name, schema: SignatureSchema },
          { name: SigningTokenUsage.name, schema: SigningTokenUsageSchema },
          { name: AuditEvent.name, schema: AuditEventSchema },
          { name: Notification.name, schema: NotificationSchema },
        ]),
      ],
      providers: [
        TrainingService,
        TrainingAssessmentService,
        EsignService,
        AuditService,
        PdfRenderService,
        NotificationsService,
        { provide: NOTIFICATION_JOBS, useValue: { enqueueEmail: jest.fn() } },
      ],
    }).compile();

    trainingService = moduleRef.get(TrainingService);
    assignmentModel = moduleRef.get(getModelToken(TrainingAssignment.name));
    targetModel = moduleRef.get(getModelToken(DocumentTrainingTarget.name));
    userModel = moduleRef.get(getModelToken(User.name));
    departmentModel = moduleRef.get(getModelToken(Department.name));
    tenantModel = moduleRef.get(getModelToken(Tenant.name));
    auditEventModel = moduleRef.get(getModelToken(AuditEvent.name));
    esignService = moduleRef.get(EsignService);
    await assignmentModel.init();
    await targetModel.init();
  });

  afterAll(async () => {
    await moduleRef.close();
    await mongod.stop();
  });

  function id(): string {
    return new mongoose.Types.ObjectId().toString();
  }

  async function seedUser(tenantId: string, roleId: string, departmentId: string | null, fullName = 'Employee'): Promise<UserDocument> {
    const passwordHash = await bcrypt.hash('Correct1!', 10);
    return userModel.create({
      tenantId,
      email: `${fullName.toLowerCase().replace(/\s+/g, '.')}.${id()}@example.com`,
      fullName,
      passwordHash,
      roleId,
      departmentId,
    });
  }

  // TRN-2: what Documents reports when it serves this assignment's version file to the user.
  async function openAs(tenantId: string, actor: { userId: string; fullName?: string }, assignmentId: string) {
    const assignment = await assignmentModel.findById(assignmentId);
    await trainingService.recordDocumentOpened({
      tenantId,
      documentId: assignment!.documentId,
      versionId: assignment!.versionId,
      userId: actor.userId,
      userFullName: actor.fullName ?? 'Employee',
      openedAt: new Date().toISOString(),
    });
    return (await trainingService.listForUser(tenantId, assignment!.userId)).find((a) => a.id === assignmentId)!;
  }

  function trainingTargetEvent(
    tenantId: string,
    documentId: string,
    overrides: Partial<{
      docNumber: string;
      title: string;
      effectiveVersionId: string | null;
      effectiveVersionLabel: string | null;
      effectiveVersionFileSha256: string | null;
      distributionRoleIds: string[];
      distributionDepartmentIds: string[];
    }> = {},
  ) {
    return {
      tenantId,
      documentId,
      docNumber: overrides.docNumber ?? 'SOP-QA-001',
      title: overrides.title ?? 'Cleaning of pH meters',
      effectiveVersionId: overrides.effectiveVersionId !== undefined ? overrides.effectiveVersionId : id(),
      effectiveVersionLabel: overrides.effectiveVersionLabel !== undefined ? overrides.effectiveVersionLabel : '1.0',
      effectiveVersionFileSha256: overrides.effectiveVersionFileSha256 !== undefined ? overrides.effectiveVersionFileSha256 : null,
      distributionRoleIds: overrides.distributionRoleIds ?? [],
      distributionDepartmentIds: overrides.distributionDepartmentIds ?? [],
    };
  }

  it('TRN-1: a distribution-list edit with an Effective version auto-generates pending assignments for every mapped user (role + department)', async () => {
    const tenantId = id();
    const roleId = id();
    const department = await departmentModel.create({ tenantId, name: 'Quality Assurance', code: 'QA' });
    const roleUser = await seedUser(tenantId, roleId, null, 'Role Match');
    const deptUser = await seedUser(tenantId, id(), department._id.toString(), 'Dept Match');
    const unrelatedUser = await seedUser(tenantId, id(), null, 'Unrelated');
    const documentId = id();

    await trainingService.upsertTrainingTarget(
      trainingTargetEvent(tenantId, documentId, {
        distributionRoleIds: [roleId],
        distributionDepartmentIds: [department._id.toString()],
      }),
    );

    const roleUserAssignments = await trainingService.listForUser(tenantId, roleUser._id.toString());
    const deptUserAssignments = await trainingService.listForUser(tenantId, deptUser._id.toString());
    const unrelatedAssignments = await trainingService.listForUser(tenantId, unrelatedUser._id.toString());

    expect(roleUserAssignments).toHaveLength(1);
    expect(roleUserAssignments[0].status).toBe(TrainingAssignmentStatus.PENDING);
    expect(roleUserAssignments[0].docNumber).toBe('SOP-QA-001');
    expect(deptUserAssignments).toHaveLength(1);
    expect(unrelatedAssignments).toHaveLength(0);

    const auditEvents = await auditEventModel.find({ tenantId, entityType: 'TrainingAssignment' });
    expect(auditEvents.length).toBeGreaterThanOrEqual(2);
  });

  it('TRN-1: "adding a user to a role" (syncAssignmentsForUser) auto-generates their pending items for already-configured documents', async () => {
    const tenantId = id();
    const roleId = id();
    const documentId = id();
    await trainingService.upsertTrainingTarget(
      trainingTargetEvent(tenantId, documentId, { distributionRoleIds: [roleId] }),
    );

    const newUser = await seedUser(tenantId, roleId, null, 'New Hire');
    // Nothing yet — the target was configured before this user existed.
    expect(await trainingService.listForUser(tenantId, newUser._id.toString())).toHaveLength(0);

    await trainingService.syncAssignmentsForUser({ tenantId, userId: newUser._id.toString(), roleId, departmentId: null });

    const assignments = await trainingService.listForUser(tenantId, newUser._id.toString());
    expect(assignments).toHaveLength(1);
    expect(assignments[0].status).toBe(TrainingAssignmentStatus.PENDING);
  });

  it('TRN-2: completing an assignment requires the server to have served the trainee that version (audited once), then e-signs "Trained — read and understood"', async () => {
    const tenantId = id();
    const roleId = id();
    const documentId = id();
    const user = await seedUser(tenantId, roleId, null);
    await trainingService.upsertTrainingTarget(
      trainingTargetEvent(tenantId, documentId, { distributionRoleIds: [roleId] }),
    );
    const [assignment] = await trainingService.listForUser(tenantId, user._id.toString());
    const trainee = { userId: user._id.toString(), tenantId, fullName: user.fullName };
    expect(assignment.openedAt).toBeNull();

    // TRN-2: "employee opens assigned document, confirms reading, e-signs" — not before opening it.
    await expect(trainingService.completeAssignment(tenantId, trainee, assignment.id)).rejects.toThrow(
      'Open the document before signing that you have read and understood it.',
    );
    // A download by someone else, or of another version, is not the trainee opening it.
    const other = await seedUser(tenantId, roleId, null, 'Someone Else');
    await openAs(tenantId, { userId: other._id.toString() }, assignment.id);
    await trainingService.recordDocumentOpened({
      tenantId, documentId, versionId: id(), userId: trainee.userId, userFullName: trainee.fullName, openedAt: new Date().toISOString(),
    });
    await expect(trainingService.completeAssignment(tenantId, trainee, assignment.id)).rejects.toThrow(/Open the document/);

    const opened = await openAs(tenantId, trainee, assignment.id);
    expect(opened.openedAt).not.toBeNull();
    await openAs(tenantId, trainee, assignment.id);
    const openedEvents = await auditEventModel.find({ tenantId, entityId: assignment.id, action: 'training_document_opened' });
    expect(openedEvents).toHaveLength(1); // the first opening of this version only

    const completed = await trainingService.completeAssignment(tenantId, trainee, assignment.id);

    expect(completed.status).toBe(TrainingAssignmentStatus.COMPLETED);
    expect(completed.completedAt).not.toBeNull();
    expect(completed.dueDate).toBeNull();

    const signatures = await esignService.findForEntity(tenantId, 'TrainingAssignment', assignment.id);
    expect(signatures).toHaveLength(1);
    expect(signatures[0].meaning).toBe('trained_read_and_understood');
  });

  it('TRN-2: a user cannot complete someone else\'s training assignment', async () => {
    const tenantId = id();
    const roleId = id();
    const documentId = id();
    const owner = await seedUser(tenantId, roleId, null, 'Owner');
    const outsider = await seedUser(tenantId, roleId, null, 'Outsider');
    await trainingService.upsertTrainingTarget(
      trainingTargetEvent(tenantId, documentId, { distributionRoleIds: [roleId] }),
    );
    const [assignment] = await trainingService.listForUser(tenantId, owner._id.toString());

    await expect(
      trainingService.completeAssignment(
        tenantId,
        { userId: outsider._id.toString(), tenantId, fullName: outsider.fullName },
        assignment.id,
      ),
    ).rejects.toThrow(AppException);
  });

  it('TRN-2: an already-completed assignment cannot be completed again', async () => {
    const tenantId = id();
    const roleId = id();
    const documentId = id();
    const user = await seedUser(tenantId, roleId, null);
    await trainingService.upsertTrainingTarget(
      trainingTargetEvent(tenantId, documentId, { distributionRoleIds: [roleId] }),
    );
    const [assignment] = await trainingService.listForUser(tenantId, user._id.toString());
    const signer = { userId: user._id.toString(), tenantId, fullName: user.fullName };
    await openAs(tenantId, signer, assignment.id);
    await trainingService.completeAssignment(tenantId, signer, assignment.id);

    await expect(trainingService.completeAssignment(tenantId, signer, assignment.id)).rejects.toThrow(
      /already been completed/,
    );
  });

  it('TRN-3: a new Effective version retargets an OPEN pending assignment in place — no duplicate row', async () => {
    const tenantId = id();
    const roleId = id();
    const documentId = id();
    const user = await seedUser(tenantId, roleId, null);
    const v1Id = id();
    await trainingService.upsertTrainingTarget(
      trainingTargetEvent(tenantId, documentId, { distributionRoleIds: [roleId], effectiveVersionId: v1Id, effectiveVersionLabel: '1.0' }),
    );

    const v2Id = id();
    await trainingService.upsertTrainingTarget(
      trainingTargetEvent(tenantId, documentId, { distributionRoleIds: [roleId], effectiveVersionId: v2Id, effectiveVersionLabel: '2.0' }),
    );

    const assignments = await trainingService.listForUser(tenantId, user._id.toString());
    expect(assignments).toHaveLength(1); // retargeted, not duplicated
    expect(assignments[0].versionLabel).toBe('2.0');
    expect(assignments[0].status).toBe(TrainingAssignmentStatus.PENDING);
  });

  it('TRN-2 / TRN-3: opening version 1 does not count once the assignment has moved to version 2 — the trainee opens it again before signing', async () => {
    const tenantId = id();
    const roleId = id();
    const documentId = id();
    const user = await seedUser(tenantId, roleId, null);
    const trainee = { userId: user._id.toString(), tenantId, fullName: user.fullName };
    await trainingService.upsertTrainingTarget(
      trainingTargetEvent(tenantId, documentId, { distributionRoleIds: [roleId], effectiveVersionId: id(), effectiveVersionLabel: '1.0' }),
    );
    const [onV1] = await trainingService.listForUser(tenantId, trainee.userId);
    await openAs(tenantId, trainee, onV1.id);

    await trainingService.upsertTrainingTarget(
      trainingTargetEvent(tenantId, documentId, { distributionRoleIds: [roleId], effectiveVersionId: id(), effectiveVersionLabel: '2.0' }),
    );
    const [onV2] = await trainingService.listForUser(tenantId, trainee.userId);
    expect(onV2.id).toBe(onV1.id);
    expect(onV2.openedAt).toBeNull();
    await expect(trainingService.completeAssignment(tenantId, trainee, onV2.id)).rejects.toThrow(/Open the document/);

    await openAs(tenantId, trainee, onV2.id);
    const completed = await trainingService.completeAssignment(tenantId, trainee, onV2.id);
    expect(completed.status).toBe(TrainingAssignmentStatus.COMPLETED);
    const opens = await auditEventModel.find({ tenantId, entityId: onV1.id, action: 'training_document_opened' });
    expect(opens).toHaveLength(2); // once per version
    // Opening it again after completion records nothing.
    await openAs(tenantId, trainee, onV2.id);
    expect(await auditEventModel.countDocuments({ tenantId, entityId: onV1.id, action: 'training_document_opened' })).toBe(2);
  });

  it('TRN-3: "status flips to training due" — a user already COMPLETED on the old version gets a fresh PENDING row for the new version', async () => {
    const tenantId = id();
    const roleId = id();
    const documentId = id();
    const user = await seedUser(tenantId, roleId, null);
    const v1Id = id();
    await trainingService.upsertTrainingTarget(
      trainingTargetEvent(tenantId, documentId, { distributionRoleIds: [roleId], effectiveVersionId: v1Id, effectiveVersionLabel: '1.0' }),
    );
    const [v1Assignment] = await trainingService.listForUser(tenantId, user._id.toString());
    await openAs(tenantId, { userId: user._id.toString(), fullName: user.fullName }, v1Assignment.id);
    await trainingService.completeAssignment(tenantId, { userId: user._id.toString(), tenantId, fullName: user.fullName }, v1Assignment.id);

    const v2Id = id();
    await trainingService.upsertTrainingTarget(
      trainingTargetEvent(tenantId, documentId, { distributionRoleIds: [roleId], effectiveVersionId: v2Id, effectiveVersionLabel: '2.0' }),
    );

    const assignments = await trainingService.listForUser(tenantId, user._id.toString());
    expect(assignments).toHaveLength(2);
    const v1Row = assignments.find((a) => a.versionLabel === '1.0')!;
    const v2Row = assignments.find((a) => a.versionLabel === '2.0')!;
    expect(v1Row.status).toBe(TrainingAssignmentStatus.COMPLETED); // untouched history
    expect(v2Row.status).toBe(TrainingAssignmentStatus.PENDING); // training due again
  });

  it('TRN-5: listOverdue only returns PENDING assignments past the tenant grace period', async () => {
    const tenantObjectId = new mongoose.Types.ObjectId();
    const tenantId = tenantObjectId.toString();
    await tenantModel.create({
      _id: tenantObjectId,
      name: 'Grace Co',
      slug: `grace-${id()}`,
      settings: { trainingGracePeriodDays: 3 },
    });
    const roleId = id();
    const documentId = id();
    const user = await seedUser(tenantId, roleId, null, 'Grace Employee');
    await trainingService.upsertTrainingTarget(
      trainingTargetEvent(tenantId, documentId, { distributionRoleIds: [roleId] }),
    );
    const [assignment] = await trainingService.listForUser(tenantId, user._id.toString());
    // Force assignedAt into the past so it is overdue against the 3-day grace period.
    await assignmentModel.updateOne({ _id: assignment.id }, { $set: { assignedAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000) } });

    const overdue = await trainingService.listOverdue(tenantId);
    expect(overdue).toHaveLength(1);
    expect(overdue[0].isOverdue).toBe(true);
    expect(overdue[0].userFullName).toBe('Grace Employee');
  });

  it('TRN-5: an assignment still within the grace period is not overdue', async () => {
    const tenantId = id();
    const roleId = id();
    const documentId = id();
    await seedUser(tenantId, roleId, null);
    await trainingService.upsertTrainingTarget(
      trainingTargetEvent(tenantId, documentId, { distributionRoleIds: [roleId] }),
    );

    expect(await trainingService.listOverdue(tenantId)).toHaveLength(0);
  });

  it('TRN-1: getMatrix reports assigned/completed/overdue counts per document', async () => {
    const tenantId = id();
    const roleId = id();
    const documentId = id();
    const user1 = await seedUser(tenantId, roleId, null, 'Matrix One');
    const user2 = await seedUser(tenantId, roleId, null, 'Matrix Two');
    await trainingService.upsertTrainingTarget(
      trainingTargetEvent(tenantId, documentId, { distributionRoleIds: [roleId] }),
    );
    const [a1] = await trainingService.listForUser(tenantId, user1._id.toString());
    await openAs(tenantId, { userId: user1._id.toString(), fullName: user1.fullName }, a1.id);
    await trainingService.completeAssignment(tenantId, { userId: user1._id.toString(), tenantId, fullName: user1.fullName }, a1.id);
    void user2;

    const matrix = await trainingService.getMatrix(tenantId);
    const entry = matrix.find((m) => m.documentId === documentId)!;
    expect(entry.totalAssigned).toBe(2);
    expect(entry.totalCompleted).toBe(1);
    expect(entry.hasEffectiveVersion).toBe(true);
  });

  it('Iron Rule 5: assignments and targets are invisible across tenants', async () => {
    const tenantA = id();
    const tenantB = id();
    const roleId = id();
    const documentId = id();
    const user = await seedUser(tenantA, roleId, null);
    await trainingService.upsertTrainingTarget(
      trainingTargetEvent(tenantA, documentId, { distributionRoleIds: [roleId] }),
    );

    expect(await trainingService.listForUser(tenantA, user._id.toString())).toHaveLength(1);
    await expect(trainingService.listForUser(tenantB, user._id.toString())).rejects.toThrow('Employee not found.');
    expect(await trainingService.getMatrix(tenantB)).toHaveLength(0);
  });
  describe('TRN-1 / TRN-3 / TRN-5: training nobody needs any more closes as "No longer required"', () => {
    async function notRequiredEvents(tenantId: string, assignmentId: string) {
      return auditEventModel.find({ tenantId, entityId: assignmentId, action: 'training_not_required' });
    }

    it('TRN-3: making the document obsolete closes its pending training (audited with the reason) and keeps completed training', async () => {
      const tenantId = id();
      const roleId = id();
      const documentId = id();
      const done = await seedUser(tenantId, roleId, null, 'Done Already');
      const waiting = await seedUser(tenantId, roleId, null, 'Still Waiting');
      await trainingService.upsertTrainingTarget(trainingTargetEvent(tenantId, documentId, { distributionRoleIds: [roleId] }));
      const [doneAssignment] = await trainingService.listForUser(tenantId, done._id.toString());
      await openAs(tenantId, { userId: done._id.toString(), fullName: done.fullName }, doneAssignment.id);
      await trainingService.completeAssignment(tenantId, { userId: done._id.toString(), tenantId, fullName: done.fullName }, doneAssignment.id);

      // DOC-7: obsolete — nothing Effective any more.
      await trainingService.upsertTrainingTarget(
        trainingTargetEvent(tenantId, documentId, { distributionRoleIds: [roleId], effectiveVersionId: null, effectiveVersionLabel: null }),
      );

      const [closed] = await trainingService.listForUser(tenantId, waiting._id.toString());
      expect(closed.status).toBe(TrainingAssignmentStatus.NOT_REQUIRED);
      expect(closed.closedReason).toBe('The document is no longer Effective (made obsolete).');
      expect(closed.closedAt).not.toBeNull();
      expect(closed.isOverdue).toBe(false);
      const events = await notRequiredEvents(tenantId, closed.id);
      expect(events).toHaveLength(1);
      expect(events[0].actorId).toBeNull();
      expect(events[0].reason).toBe('The document is no longer Effective (made obsolete).');
      const [stillCompleted] = await trainingService.listForUser(tenantId, done._id.toString());
      expect(stillCompleted.status).toBe(TrainingAssignmentStatus.COMPLETED);

      // Not overdue, not counted in the matrix, and cannot be signed any more.
      const farFuture = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
      expect((await trainingService.listOverdue(tenantId, farFuture)).map((a) => a.id)).not.toContain(closed.id);
      const entry = (await trainingService.getMatrix(tenantId)).find((m) => m.documentId === documentId)!;
      expect(entry).toMatchObject({ totalAssigned: 1, totalCompleted: 1 });
      await expect(
        trainingService.completeAssignment(tenantId, { userId: waiting._id.toString(), tenantId, fullName: waiting.fullName }, closed.id),
      ).rejects.toThrow('This training is no longer required.');
    });

    it("TRN-1: a role taken off the distribution list closes that role's distribution training, but not CAPA retraining", async () => {
      const tenantId = id();
      const roleId = id();
      const documentId = id();
      const versionId = id();
      const listed = await seedUser(tenantId, roleId, null, 'Listed Only');
      const named = await seedUser(tenantId, id(), null, 'Named By Capa');
      await trainingService.upsertTrainingTarget(trainingTargetEvent(tenantId, documentId, { distributionRoleIds: [roleId], effectiveVersionId: versionId }));
      await trainingService.handleRetrainingRequested({
        tenantId, documentId, docNumber: 'SOP-QA-001', title: 'Cleaning of pH meters', versionId, versionLabel: '1.0',
        userIds: [named._id.toString()], reason: 'Retraining required by CAPA-2026-0001', requestedAt: new Date().toISOString(),
      });

      await trainingService.upsertTrainingTarget(trainingTargetEvent(tenantId, documentId, { distributionRoleIds: [], effectiveVersionId: versionId }));

      const [listedRow] = await trainingService.listForUser(tenantId, listed._id.toString());
      expect(listedRow.status).toBe(TrainingAssignmentStatus.NOT_REQUIRED);
      expect(listedRow.closedReason).toBe("The employee's role and department are no longer on the document's distribution list.");
      const [namedRow] = await trainingService.listForUser(tenantId, named._id.toString());
      expect(namedRow.status).toBe(TrainingAssignmentStatus.PENDING);
    });

    it('TRN-1: an employee moved to a role off the list has that training closed and gets the new role\'s training', async () => {
      const tenantId = id();
      const oldRoleId = id();
      const newRoleId = id();
      const oldDoc = id();
      const newDoc = id();
      const user = await seedUser(tenantId, oldRoleId, null, 'Role Mover');
      await trainingService.upsertTrainingTarget(trainingTargetEvent(tenantId, oldDoc, { docNumber: 'SOP-OLD-001', distributionRoleIds: [oldRoleId] }));
      await trainingService.upsertTrainingTarget(trainingTargetEvent(tenantId, newDoc, { docNumber: 'SOP-NEW-001', distributionRoleIds: [newRoleId] }));

      await userModel.updateOne({ _id: user._id }, { $set: { roleId: newRoleId } });
      await trainingService.syncAssignmentsForUser({ tenantId, userId: user._id.toString(), roleId: newRoleId, departmentId: null });

      const rows = await trainingService.listForUser(tenantId, user._id.toString());
      expect(rows.find((r) => r.docNumber === 'SOP-OLD-001')!.status).toBe(TrainingAssignmentStatus.NOT_REQUIRED);
      expect(rows.find((r) => r.docNumber === 'SOP-NEW-001')!.status).toBe(TrainingAssignmentStatus.PENDING);
    });

    it('TRN-5: the daily check closes a deactivated employee\'s pending training (any source); reactivated, the next re-send assigns it again', async () => {
      const tenantId = id();
      const roleId = id();
      const documentId = id();
      const versionId = id();
      const user = await seedUser(tenantId, roleId, null, 'Leaver');
      await trainingService.upsertTrainingTarget(trainingTargetEvent(tenantId, documentId, { distributionRoleIds: [roleId], effectiveVersionId: versionId }));
      // An assignment from before the source was recorded (legacy): only deactivation or obsolescence closes it.
      const legacy = await assignmentModel.create({
        tenantId, userId: user._id.toString(), documentId: id(), docNumber: 'SOP-LEG-001', documentTitle: 'Legacy',
        versionId: id(), versionLabel: '1.0', status: TrainingAssignmentStatus.PENDING, assignedAt: new Date(),
      });
      expect(await trainingService.closeNoLongerRequired(tenantId)).toBe(0);

      await userModel.updateOne({ _id: user._id }, { $set: { isActive: false } });
      expect(await trainingService.closeNoLongerRequired(tenantId)).toBe(2);
      const rows = await trainingService.listForUser(tenantId, user._id.toString());
      expect(rows.map((r) => [r.status, r.closedReason])).toEqual([
        [TrainingAssignmentStatus.NOT_REQUIRED, 'The employee was deactivated.'],
        [TrainingAssignmentStatus.NOT_REQUIRED, 'The employee was deactivated.'],
      ]);
      expect(await notRequiredEvents(tenantId, legacy._id.toString())).toHaveLength(1);
      expect(await trainingService.closeNoLongerRequired(tenantId)).toBe(0); // nothing left to close

      await userModel.updateOne({ _id: user._id }, { $set: { isActive: true } });
      await trainingService.upsertTrainingTarget(trainingTargetEvent(tenantId, documentId, { distributionRoleIds: [roleId], effectiveVersionId: versionId }));
      const after = await trainingService.listForUser(tenantId, user._id.toString());
      expect(after.filter((r) => r.status === TrainingAssignmentStatus.PENDING && r.documentId === documentId)).toHaveLength(1);
    });

    it('TRN-1: a legacy assignment (no recorded source) is not closed when the employee leaves the list', async () => {
      const tenantId = id();
      const roleId = id();
      const documentId = id();
      const versionId = id();
      const user = await seedUser(tenantId, roleId, null, 'Legacy Holder');
      await trainingService.upsertTrainingTarget(trainingTargetEvent(tenantId, documentId, { distributionRoleIds: [roleId], effectiveVersionId: versionId }));
      await assignmentModel.updateMany({ tenantId }, { $set: { source: null } });

      await trainingService.upsertTrainingTarget(trainingTargetEvent(tenantId, documentId, { distributionRoleIds: [], effectiveVersionId: versionId }));
      const [row] = await trainingService.listForUser(tenantId, user._id.toString());
      expect(row.status).toBe(TrainingAssignmentStatus.PENDING);
    });

    it('Iron Rule 5: the check for one tenant never closes another tenant\'s training', async () => {
      const tenantId = id();
      const roleId = id();
      const user = await seedUser(tenantId, roleId, null, 'Other Tenant Leaver');
      await trainingService.upsertTrainingTarget(trainingTargetEvent(tenantId, id(), { distributionRoleIds: [roleId] }));
      await userModel.updateOne({ _id: user._id }, { $set: { isActive: false } });

      expect(await trainingService.closeNoLongerRequired(id())).toBe(0);
      const [row] = await trainingService.listForUser(tenantId, user._id.toString());
      expect(row.status).toBe(TrainingAssignmentStatus.PENDING);
    });
  });

  describe('PLT-6 repair: training events are safe to deliver again', () => {
    async function seedAssignment(tenantId: string, userId: string, documentId: string, versionId: string, status: TrainingAssignmentStatus, at: Date) {
      return assignmentModel.create({
        tenantId,
        userId,
        documentId,
        docNumber: 'SOP-QA-001',
        documentTitle: 'Cleaning of pH meters',
        versionId,
        versionLabel: versionId === 'v2' ? '2.0' : '1.0',
        status,
        assignedAt: at,
        completedAt: status === TrainingAssignmentStatus.COMPLETED ? at : null,
      });
    }

    it('CAPA-6: a first retraining request retrains everyone asked; delivered again it asks nobody twice — people (re)assigned or trained on the version since the request are left alone', async () => {
      const tenantId = id();
      const roleId = id();
      const documentId = id();
      const trainedBefore = await seedUser(tenantId, roleId, null, 'Trained Before');
      const untrained = await seedUser(tenantId, roleId, null, 'Never Trained');
      const onOldVersion = await seedUser(tenantId, roleId, null, 'Pending Old Version');
      const longAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      await seedAssignment(tenantId, trainedBefore._id.toString(), documentId, 'v2', TrainingAssignmentStatus.COMPLETED, longAgo);
      await seedAssignment(tenantId, onOldVersion._id.toString(), documentId, 'v1', TrainingAssignmentStatus.PENDING, longAgo);
      const event = {
        tenantId,
        documentId,
        docNumber: 'SOP-QA-001',
        title: 'Cleaning of pH meters',
        versionId: 'v2',
        versionLabel: '2.0',
        userIds: [trainedBefore, untrained, onOldVersion].map((user) => user._id.toString()),
        reason: 'Retraining required by CAPA-2026-0001.',
        requestedAt: new Date(Date.now() - 1000).toISOString(),
      };

      await trainingService.handleRetrainingRequested(event);
      const pendingAfterFirst = await assignmentModel.find({ tenantId, documentId, status: TrainingAssignmentStatus.PENDING }).lean();
      // Everyone asked now has a pending v2 task — including the person trained on v2 before the request.
      expect(pendingAfterFirst.map((a) => a.versionId).sort()).toEqual(['v2', 'v2', 'v2']);

      // The one trained before the request retrains now.
      await assignmentModel.updateOne(
        { tenantId, userId: trainedBefore._id.toString(), status: TrainingAssignmentStatus.PENDING },
        { $set: { status: TrainingAssignmentStatus.COMPLETED, completedAt: new Date() } },
      );
      const before = await assignmentModel.countDocuments({ tenantId, documentId });

      await trainingService.handleRetrainingRequested(event);
      expect(await assignmentModel.countDocuments({ tenantId, documentId })).toBe(before);
      expect(await assignmentModel.countDocuments({ tenantId, documentId, status: TrainingAssignmentStatus.PENDING })).toBe(2);
    });

    it('CAPA-6: a re-sent request for a version that is no longer Effective (superseded or obsolete) assigns nothing', async () => {
      const tenantId = id();
      const roleId = id();
      const documentId = id();
      const user = await seedUser(tenantId, roleId, null, 'Retrain Me');
      const request = {
        tenantId, documentId, docNumber: 'SOP-QA-001', title: 'Cleaning of pH meters', versionId: 'v2', versionLabel: '2.0',
        userIds: [user._id.toString()], reason: 'Retraining required by CAPA-2026-0002.', requestedAt: new Date(Date.now() - 1000).toISOString(),
      };
      // v3 has taken over since the CAPA asked for v2.
      await trainingService.upsertTrainingTarget(trainingTargetEvent(tenantId, documentId, { effectiveVersionId: 'v3', effectiveVersionLabel: '3.0' }));
      await trainingService.handleRetrainingRequested(request);
      expect(await assignmentModel.countDocuments({ tenantId, documentId })).toBe(0);

      // The document is made obsolete: still nothing, delivered any number of times.
      await trainingService.upsertTrainingTarget(trainingTargetEvent(tenantId, documentId, { effectiveVersionId: null, effectiveVersionLabel: null }));
      await trainingService.handleRetrainingRequested(request);
      await trainingService.handleRetrainingRequested(request);
      expect(await assignmentModel.countDocuments({ tenantId, documentId })).toBe(0);
      expect(await auditEventModel.countDocuments({ tenantId, action: 'training_not_required' })).toBe(0);
    });

    it("CAPA-6 / TRN-1: someone already training on the version from the distribution list is marked CAPA-required, so a role change does not close it", async () => {
      const tenantId = id();
      const roleId = id();
      const documentId = id();
      const user = await seedUser(tenantId, roleId, null, 'Listed And Named');
      await trainingService.upsertTrainingTarget(trainingTargetEvent(tenantId, documentId, { distributionRoleIds: [roleId], effectiveVersionId: 'v2', effectiveVersionLabel: '2.0' }));
      const [pending] = await trainingService.listForUser(tenantId, user._id.toString());

      await trainingService.handleRetrainingRequested({
        tenantId, documentId, docNumber: 'SOP-QA-001', title: 'Cleaning of pH meters', versionId: 'v2', versionLabel: '2.0',
        userIds: [user._id.toString()], reason: 'Retraining required by CAPA-2026-0003.', requestedAt: new Date().toISOString(),
      });
      expect((await assignmentModel.findById(pending.id))!.source).toBe('retraining');
      const marked = await auditEventModel.findOne({ tenantId, entityId: pending.id, action: 'training_assigned', reason: 'Retraining required by CAPA-2026-0003.' });
      expect(marked).not.toBeNull();

      const newRoleId = id();
      await userModel.updateOne({ _id: user._id }, { $set: { roleId: newRoleId } });
      await trainingService.syncAssignmentsForUser({ tenantId, userId: user._id.toString(), roleId: newRoleId, departmentId: null });
      const [still] = await trainingService.listForUser(tenantId, user._id.toString());
      expect(still.status).toBe(TrainingAssignmentStatus.PENDING);
    });

    it('TRN-1 / TRN-3: the same training target delivered again creates nothing new', async () => {
      const tenantId = id();
      const roleId = id();
      await seedUser(tenantId, roleId, null, 'Mapped One');
      await seedUser(tenantId, roleId, null, 'Mapped Two');
      const event = trainingTargetEvent(tenantId, id(), { distributionRoleIds: [roleId] });

      await trainingService.upsertTrainingTarget(event);
      const first = await assignmentModel.countDocuments({ tenantId });
      expect(first).toBe(2);
      await trainingService.upsertTrainingTarget(event);
      await trainingService.upsertTrainingTarget(event);
      expect(await assignmentModel.countDocuments({ tenantId })).toBe(first);
    });
  });
  it('PLT-3 / TRN-2 (Iron Rule 4): read and understood signs the document version by id and by its file’s SHA-256', async () => {
    const tenantId = id();
    const roleId = id();
    const documentId = id();
    const versionId = id();
    const fileSha256 = 'a'.repeat(64);
    const user = await seedUser(tenantId, roleId, null, 'Reader');
    await trainingService.upsertTrainingTarget(
      trainingTargetEvent(tenantId, documentId, { distributionRoleIds: [roleId], effectiveVersionId: versionId, effectiveVersionLabel: '2.0', effectiveVersionFileSha256: fileSha256 }),
    );
    const [assignment] = await trainingService.listForUser(tenantId, user._id.toString());

    await openAs(tenantId, { userId: user._id.toString(), fullName: user.fullName }, assignment.id);

    await trainingService.completeAssignment(tenantId, { userId: user._id.toString(), tenantId, fullName: user.fullName }, assignment.id);

    const [signature] = await esignService.findForEntity(tenantId, 'TrainingAssignment', assignment.id);
    expect(signature.snapshotHash).toBe(hashEntitySnapshot({
      assignmentId: assignment.id,
      documentId,
      docNumber: 'SOP-QA-001',
      title: 'Cleaning of pH meters',
      versionId,
      versionLabel: '2.0',
      fileSha256,
    }));
  });
});
