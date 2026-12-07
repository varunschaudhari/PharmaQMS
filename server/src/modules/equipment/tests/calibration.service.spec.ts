import { createHash } from 'node:crypto';
import { ConfigModule } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import {
  AuditAction,
  CalibrationDispositionOutcome,
  CalibrationRecordStatus,
  CalibrationResult,
  EquipmentStatus,
} from '@pharmaqms/shared';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Model } from 'mongoose';
import { AppException } from '../../../common/exceptions/app.exception';
import { PdfRenderService } from '../../../common/pdf/pdf-render.service';
import { FILE_STORAGE, type FileStorage, type StoredFile } from '../../../common/storage/file-storage.interface';
import { AuditService } from '../../../platform/audit/audit.service';
import { AuditEvent, AuditEventDocument, AuditEventSchema } from '../../../platform/audit/schemas/audit-event.schema';
import { esignConfig } from '../../../platform/esign/config/esign.config';
import { EsignService } from '../../../platform/esign/esign.service';
import { hashEntitySnapshot } from '../../../platform/esign/snapshot-hash.util';
import { Signature, SignatureSchema } from '../../../platform/esign/schemas/signature.schema';
import { SigningTokenUsage, SigningTokenUsageSchema } from '../../../platform/esign/schemas/signing-token-usage.schema';
import { NumberingService } from '../../../platform/numbering/numbering.service';
import { NumberingCounter, NumberingCounterSchema } from '../../../platform/numbering/schemas/numbering-counter.schema';
import { NumberingScheme, NumberingSchemeSchema } from '../../../platform/numbering/schemas/numbering-scheme.schema';
import { qrConfig } from '../../../platform/qr/config/qr.config';
import { QrService } from '../../../platform/qr/qr.service';
import { QrCode, QrCodeSchema } from '../../../platform/qr/schemas/qr-code.schema';
import { User, UserSchema } from '../../../platform/auth/schemas/user.schema';
import { Department, DepartmentDocument, DepartmentSchema } from '../../../platform/tenant/schemas/department.schema';
import { Tenant, TenantDocument, TenantSchema } from '../../../platform/tenant/schemas/tenant.schema';
import { CalibrationService } from '../calibration.service';
import { formatDateInTimezone } from '../../../platform/notifications/due-date/due-date-scan.service';
import { EquipmentService } from '../equipment.service';
import { CalibrationAgency, CalibrationAgencySchema } from '../schemas/calibration-agency.schema';
import { CalibrationRecord, CalibrationRecordDocument, CalibrationRecordSchema } from '../schemas/calibration-record.schema';
import { CalibrationSchedule, CalibrationScheduleDocument, CalibrationScheduleSchema } from '../schemas/calibration-schedule.schema';
import { MaintenanceTask, MaintenanceTaskSchema } from '../schemas/maintenance-task.schema';
import { Equipment, EquipmentSchema } from '../schemas/equipment.schema';
import { LogbookEntry, LogbookEntrySchema } from '../schemas/logbook-entry.schema';
import { PmPlan, PmPlanSchema } from '../schemas/pm-plan.schema';
import { QualificationRecord, QualificationRecordSchema } from '../schemas/qualification-record.schema';
import { ReauthenticationModule } from '../../../platform/auth/reauthentication.module';

class MemoryFileStorage implements FileStorage {
  readonly files = new Map<string, StoredFile>();
  async put(key: string, buffer: Buffer, contentType: string): Promise<void> {
    this.files.set(key, { buffer, contentType });
  }
  async get(key: string): Promise<StoredFile> {
    const file = this.files.get(key);
    if (!file) throw new Error(`Not found: ${key}`);
    return file;
  }
}

describe('EQP-4 EQP-5 CalibrationService', () => {
  let mongod: MongoMemoryServer;
  let moduleRef: TestingModule;
  let calibrationService: CalibrationService;
  let equipmentService: EquipmentService;
  let numberingService: NumberingService;
  let departmentModel: Model<DepartmentDocument>;
  let scheduleModel: Model<CalibrationScheduleDocument>;
  let recordModel: Model<CalibrationRecordDocument>;
  let tenantModel: Model<TenantDocument>;
  let auditEventModel: Model<AuditEventDocument>;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.APP_BASE_URL = 'https://qms.example.com';
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [qrConfig, esignConfig] }),
        JwtModule.register({}),
        MongooseModule.forRoot(mongod.getUri()),
        ReauthenticationModule,
        MongooseModule.forFeature([
          { name: Equipment.name, schema: EquipmentSchema },
          // EQP-7: EquipmentService checks for open maintenance tasks.
          { name: MaintenanceTask.name, schema: MaintenanceTaskSchema },
          { name: Department.name, schema: DepartmentSchema },
          { name: Tenant.name, schema: TenantSchema },
          { name: User.name, schema: UserSchema },
          { name: CalibrationSchedule.name, schema: CalibrationScheduleSchema },
          { name: CalibrationRecord.name, schema: CalibrationRecordSchema },
          { name: LogbookEntry.name, schema: LogbookEntrySchema },
          { name: QualificationRecord.name, schema: QualificationRecordSchema },
          { name: PmPlan.name, schema: PmPlanSchema },
          { name: NumberingScheme.name, schema: NumberingSchemeSchema },
          { name: NumberingCounter.name, schema: NumberingCounterSchema },
          { name: QrCode.name, schema: QrCodeSchema },
          { name: AuditEvent.name, schema: AuditEventSchema },
          { name: Signature.name, schema: SignatureSchema },
          { name: SigningTokenUsage.name, schema: SigningTokenUsageSchema },
          { name: CalibrationAgency.name, schema: CalibrationAgencySchema },
        ]),
      ],
      providers: [
        CalibrationService,
        EquipmentService,
        NumberingService,
        QrService,
        PdfRenderService,
        AuditService,
        EsignService,
        { provide: FILE_STORAGE, useValue: new MemoryFileStorage() },
      ],
    }).compile();

    calibrationService = moduleRef.get(CalibrationService);
    equipmentService = moduleRef.get(EquipmentService);
    numberingService = moduleRef.get(NumberingService);
    departmentModel = moduleRef.get(getModelToken(Department.name));
    scheduleModel = moduleRef.get(getModelToken(CalibrationSchedule.name));
    recordModel = moduleRef.get(getModelToken(CalibrationRecord.name));
    tenantModel = moduleRef.get(getModelToken(Tenant.name));
    auditEventModel = moduleRef.get(getModelToken(AuditEvent.name));
  });

  afterAll(async () => {
    await moduleRef.close();
    await mongod.stop();
  });

  function id(): string {
    return new mongoose.Types.ObjectId().toString();
  }

  const actor = { userId: id(), fullName: 'Eddie Engineer' };
  const qa = { userId: id(), tenantId: '', fullName: 'Quinn Qahead' };

  async function seedEquipment(): Promise<{ tenantId: string; departmentId: string; equipmentId: string }> {
    const tenantId = id();
    await tenantModel.create({ _id: tenantId, name: 'Acme Pharma', slug: `acme-${tenantId}` });
    const department = await departmentModel.create({ tenantId, name: 'Quality Control', code: 'QC' });
    await numberingService.createScheme({ tenantId, entityType: 'EQUIPMENT', prefix: 'EQP', useDepartmentToken: false, paddingWidth: 4, yearlyReset: false });
    const equipment = await equipmentService.create(tenantId, {
      name: 'pH Meter',
      location: 'QC Lab',
      departmentId: department._id.toString(),
      isGmpCritical: true,
    });
    return { tenantId, departmentId: department._id.toString(), equipmentId: equipment.id };
  }

  function certificate() {
    return { originalname: 'cert.pdf', mimetype: 'application/pdf', size: 1024, buffer: Buffer.from('PDF') };
  }

  it('EQP-4: creates a calibration schedule and reports it back', async () => {
    const { tenantId, equipmentId } = await seedEquipment();
    const { after } = await calibrationService.upsertSchedule(tenantId, equipmentId, actor, {
      frequencyMonths: 12,
      parameters: 'pH 4/7/10 buffers',
      toleranceClass: 'Class A',
      agencyType: 'external',
      agencyName: 'Cal-Labs Inc',
      nextDueDate: '2026-01-01',
    });
    expect(after.frequencyMonths).toBe(12);
    expect(after.agencyName).toBe('Cal-Labs Inc');

    const schedule = await scheduleModel.findOne({ tenantId, equipmentId });
    expect(schedule).not.toBeNull();
  });

  it('EQP-4: recording a result requires an existing schedule', async () => {
    const { tenantId, equipmentId } = await seedEquipment();
    await expect(
      calibrationService.recordResult(tenantId, equipmentId, actor, '2026-01-01', CalibrationResult.PASS, null, null, certificate()),
    ).rejects.toThrow(/No calibration schedule/);
  });

  it('EQP-4: a PASS result can be QA-verified and advances the schedule nextDueDate', async () => {
    const { tenantId, equipmentId } = await seedEquipment();
    await calibrationService.upsertSchedule(tenantId, equipmentId, actor, {
      frequencyMonths: 6,
      parameters: 'Weight set 1-200g',
      toleranceClass: 'Class F1',
      agencyType: 'internal',
      nextDueDate: '2026-01-01',
    });

    const record = await calibrationService.recordResult(
      tenantId,
      equipmentId,
      actor,
      '2026-01-01',
      CalibrationResult.PASS,
      'All within tolerance.',
      null,
      certificate(),
    );
    expect(record.status).toBe(CalibrationRecordStatus.PENDING_QA_VERIFICATION);

    const verified = await calibrationService.verify(tenantId, equipmentId, record.id, {
      userId: qa.userId,
      tenantId,
      fullName: qa.fullName,
    });
    expect(verified.status).toBe(CalibrationRecordStatus.VERIFIED);

    const schedule = await scheduleModel.findOne({ tenantId, equipmentId });
    expect(schedule!.nextDueDate.getTime()).toBeGreaterThan(new Date('2026-01-01').getTime());

    const equipment = await equipmentService.get(tenantId, equipmentId);
    expect(equipment.status).toBe(EquipmentStatus.ACTIVE);

    const signatures = await moduleRef.get(EsignService).findForEntity(tenantId, 'Equipment', equipmentId);
    expect(signatures).toHaveLength(1);
    expect(signatures[0].meaning).toBe('verified_by');
  });

  it('EQP-5: a FAIL/OOT result immediately quarantines the equipment (Do Not Use), before any QA action', async () => {
    const { tenantId, equipmentId } = await seedEquipment();
    await calibrationService.upsertSchedule(tenantId, equipmentId, actor, {
      frequencyMonths: 6,
      parameters: 'Weight set 1-200g',
      toleranceClass: 'Class F1',
      agencyType: 'internal',
      nextDueDate: '2026-01-01',
    });

    await expect(
      calibrationService.recordResult(tenantId, equipmentId, actor, '2026-01-01', CalibrationResult.FAIL, null, null, certificate()),
    ).rejects.toThrow(/impact-assessment note is required/);

    const record = await calibrationService.recordResult(
      tenantId,
      equipmentId,
      actor,
      '2026-01-01',
      CalibrationResult.FAIL,
      null,
      'Reading drifted 8% beyond tolerance — assessing impact on recent batches.',
      certificate(),
    );
    expect(record.status).toBe(CalibrationRecordStatus.PENDING_QA_VERIFICATION);
    expect(record.impactAssessmentNote).toMatch(/drifted/);

    const equipment = await equipmentService.get(tenantId, equipmentId);
    expect(equipment.status).toBe(EquipmentStatus.DO_NOT_USE);

    // EQP-1: the generic status endpoint may not release Do Not Use (only retire it).
    await expect(
      equipmentService.transitionStatus(tenantId, equipmentId, EquipmentStatus.UNDER_MAINTENANCE),
    ).rejects.toThrow(AppException);
    await expect(equipmentService.transitionStatus(tenantId, equipmentId, EquipmentStatus.ACTIVE)).rejects.toThrow('cleared only by QA');

    // Verifying a FAIL result is rejected — only disposition applies to it.
    await expect(
      calibrationService.verify(tenantId, equipmentId, record.id, { userId: qa.userId, tenantId, fullName: qa.fullName }),
    ).rejects.toThrow(/Only a PASS/);
  });

  it('EQP-5: QA disposition "release" returns the equipment to Active; nextDueDate is untouched', async () => {
    const { tenantId, equipmentId } = await seedEquipment();
    await calibrationService.upsertSchedule(tenantId, equipmentId, actor, {
      frequencyMonths: 6,
      parameters: 'Weight set 1-200g',
      toleranceClass: 'Class F1',
      agencyType: 'internal',
      nextDueDate: '2026-01-01',
    });
    const before = await scheduleModel.findOne({ tenantId, equipmentId });

    const record = await calibrationService.recordResult(
      tenantId,
      equipmentId,
      actor,
      '2026-01-01',
      CalibrationResult.FAIL,
      null,
      'Impact assessed as low risk — batches unaffected.',
      certificate(),
    );

    const dispositioned = await calibrationService.disposition(
      tenantId,
      equipmentId,
      record.id,
      { userId: qa.userId, tenantId, fullName: qa.fullName },
      { signingToken: 'unused-in-unit-test', outcome: CalibrationDispositionOutcome.RELEASE, note: 'Risk assessed as acceptable; releasing.' },
    );
    expect(dispositioned.status).toBe(CalibrationRecordStatus.DISPOSITIONED);

    const equipment = await equipmentService.get(tenantId, equipmentId);
    expect(equipment.status).toBe(EquipmentStatus.ACTIVE);

    const after = await scheduleModel.findOne({ tenantId, equipmentId });
    expect(after!.nextDueDate.getTime()).toBe(before!.nextDueDate.getTime());

    const signatures = await moduleRef.get(EsignService).findForEntity(tenantId, 'Equipment', equipmentId);
    expect(signatures.some((s) => s.meaning === 'qa_disposition')).toBe(true);

    const auditEvents = await auditEventModel.find({ tenantId, entityType: 'Equipment', action: 'calibration_dispositioned' });
    expect(auditEvents).toHaveLength(1);
  });

  it('EQP-5: QA disposition "retain_do_not_use" keeps the equipment quarantined', async () => {
    const { tenantId, equipmentId } = await seedEquipment();
    await calibrationService.upsertSchedule(tenantId, equipmentId, actor, {
      frequencyMonths: 6,
      parameters: 'Weight set 1-200g',
      toleranceClass: 'Class F1',
      agencyType: 'internal',
      nextDueDate: '2026-01-01',
    });
    const record = await calibrationService.recordResult(
      tenantId,
      equipmentId,
      actor,
      '2026-01-01',
      CalibrationResult.FAIL,
      null,
      'Severe drift — retaining quarantine pending deviation investigation.',
      certificate(),
    );

    await calibrationService.disposition(
      tenantId,
      equipmentId,
      record.id,
      { userId: qa.userId, tenantId, fullName: qa.fullName },
      {
        signingToken: 'unused-in-unit-test',
        outcome: CalibrationDispositionOutcome.RETAIN_DO_NOT_USE,
        note: 'Retaining quarantine pending investigation.',
        deviationRef: 'DEV-0001',
      },
    );

    const equipment = await equipmentService.get(tenantId, equipmentId);
    expect(equipment.status).toBe(EquipmentStatus.DO_NOT_USE);

    const stored = await recordModel.findById(record.id);
    expect(stored!.deviationRef).toBe('DEV-0001');

    // Dispositioning twice is rejected.
    await expect(
      calibrationService.disposition(
        tenantId,
        equipmentId,
        record.id,
        { userId: qa.userId, tenantId, fullName: qa.fullName },
        { signingToken: 'unused-in-unit-test', outcome: CalibrationDispositionOutcome.RELEASE, note: 'Second attempt.' },
      ),
    ).rejects.toThrow(/already been dispositioned/);
  });

  it('EQP-4: the calibration-due dashboard lists only DUE_SOON/OVERDUE schedules', async () => {
    const { tenantId, departmentId, equipmentId } = await seedEquipment();
    await calibrationService.upsertSchedule(tenantId, equipmentId, actor, {
      frequencyMonths: 12,
      parameters: 'pH buffers',
      toleranceClass: 'Class A',
      agencyType: 'internal',
      nextDueDate: '2000-01-01',
    });
    const farFutureEquipment = await equipmentService.create(tenantId, {
      name: 'Balance',
      location: 'QC Lab',
      departmentId,
      isGmpCritical: false,
    });
    const farFutureEquipmentId = farFutureEquipment.id;
    await calibrationService.upsertSchedule(tenantId, farFutureEquipmentId, actor, {
      frequencyMonths: 12,
      parameters: 'pH buffers',
      toleranceClass: 'Class A',
      agencyType: 'internal',
      nextDueDate: '2099-01-01',
    });

    const due = await calibrationService.listDue(tenantId);
    expect(due).toHaveLength(1);
    expect(due[0].equipmentId).toBe(equipmentId);
    expect(due[0].calibrationStatus).toBe('overdue');
  });

  it('Iron Rule 5: calibration schedules/records are invisible across tenants', async () => {
    const { tenantId, equipmentId } = await seedEquipment();
    await calibrationService.upsertSchedule(tenantId, equipmentId, actor, {
      frequencyMonths: 12,
      parameters: 'pH buffers',
      toleranceClass: 'Class A',
      agencyType: 'internal',
      nextDueDate: '2026-01-01',
    });
    const otherTenant = id();
    await expect(calibrationService.getSchedule(otherTenant, equipmentId)).rejects.toThrow(AppException);
    const due = await calibrationService.listDue(otherTenant);
    expect(due).toHaveLength(0);
  });
  describe('EQP-5 leaving quarantine', () => {
    async function scheduled() {
      const seeded = await seedEquipment();
      await calibrationService.upsertSchedule(seeded.tenantId, seeded.equipmentId, actor, {
        frequencyMonths: 12, parameters: 'pH 4/7/10', toleranceClass: 'Class A', agencyType: 'internal', nextDueDate: '2026-01-01',
      });
      return seeded;
    }
    const fail = (tenantId: string, equipmentId: string, date: string) =>
      calibrationService.recordResult(tenantId, equipmentId, actor, date, CalibrationResult.FAIL, null, 'Drift beyond tolerance.', certificate());
    const pass = (tenantId: string, equipmentId: string, date: string) =>
      calibrationService.recordResult(tenantId, equipmentId, actor, date, CalibrationResult.PASS, null, null, certificate());
    const dispose = (tenantId: string, equipmentId: string, recordId: string, outcome: CalibrationDispositionOutcome) =>
      calibrationService.disposition(tenantId, equipmentId, recordId, { userId: qa.userId, tenantId, fullName: qa.fullName }, {
        signingToken: 'unused-in-unit-test', outcome, note: 'QA decision.',
      });
    const status = async (tenantId: string, equipmentId: string) => (await equipmentService.get(tenantId, equipmentId)).status;

    it('EQP-5: equipment QA kept in Do Not Use returns to service when QA verifies a later passing calibration (audited)', async () => {
      const { tenantId, equipmentId } = await scheduled();
      const failed = await fail(tenantId, equipmentId, '2026-01-01');
      await dispose(tenantId, equipmentId, failed.id, CalibrationDispositionOutcome.RETAIN_DO_NOT_USE);
      expect(await status(tenantId, equipmentId)).toBe(EquipmentStatus.DO_NOT_USE);

      // Repaired and recalibrated.
      const passed = await pass(tenantId, equipmentId, '2026-01-10');
      await calibrationService.verify(tenantId, equipmentId, passed.id, { userId: qa.userId, tenantId, fullName: qa.fullName });

      expect(await status(tenantId, equipmentId)).toBe(EquipmentStatus.ACTIVE);
      const release = await auditEventModel.findOne({ tenantId, entityId: equipmentId, reason: 'A passing calibration was verified by QA — released from Do Not Use.' }).lean();
      expect(release).toMatchObject({ action: AuditAction.STATUS_CHANGE, actorName: qa.fullName });
    });

    it('EQP-5: one release does not clear two failures — the equipment stays Do Not Use while another failed result waits, even after a verified pass', async () => {
      const { tenantId, equipmentId } = await scheduled();
      const first = await fail(tenantId, equipmentId, '2026-01-01');
      const second = await fail(tenantId, equipmentId, '2026-01-02');

      await dispose(tenantId, equipmentId, first.id, CalibrationDispositionOutcome.RELEASE);
      expect(await status(tenantId, equipmentId)).toBe(EquipmentStatus.DO_NOT_USE);

      const passed = await pass(tenantId, equipmentId, '2026-01-10');
      await calibrationService.verify(tenantId, equipmentId, passed.id, { userId: qa.userId, tenantId, fullName: qa.fullName });
      expect(await status(tenantId, equipmentId)).toBe(EquipmentStatus.DO_NOT_USE);

      await dispose(tenantId, equipmentId, second.id, CalibrationDispositionOutcome.RELEASE);
      expect(await status(tenantId, equipmentId)).toBe(EquipmentStatus.ACTIVE);
    });

    it('EQP-1 / EQP-5: quarantined equipment can be retired by hand (it never returns to use) but not released by hand', async () => {
      const { tenantId, equipmentId } = await scheduled();
      await fail(tenantId, equipmentId, '2026-01-01');
      await expect(equipmentService.transitionStatus(tenantId, equipmentId, EquipmentStatus.ACTIVE)).rejects.toThrow(AppException);
      const { after } = await equipmentService.transitionStatus(tenantId, equipmentId, EquipmentStatus.RETIRED);
      expect(after.status).toBe(EquipmentStatus.RETIRED);
    });
  });
  it('EQP-4: a calibration dated after today at the plant is refused — it would push the next due date past reality; today is accepted', async () => {
    const { tenantId, equipmentId } = await seedEquipment();
    await calibrationService.upsertSchedule(tenantId, equipmentId, actor, {
      frequencyMonths: 12, parameters: 'pH 4/7/10', toleranceClass: 'Class A', agencyType: 'internal', nextDueDate: '2026-01-01',
    });
    const plantDay = (offsetDays: number) => formatDateInTimezone(new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000), 'Asia/Kolkata');

    await expect(
      calibrationService.recordResult(tenantId, equipmentId, actor, plantDay(1), CalibrationResult.PASS, null, null, certificate()),
    ).rejects.toThrow('The calibration date cannot be in the future');
    expect(await recordModel.countDocuments({ tenantId, equipmentId })).toBe(0);

    const today = await calibrationService.recordResult(tenantId, equipmentId, actor, plantDay(0), CalibrationResult.PASS, null, null, certificate());
    expect(today.result).toBe(CalibrationResult.PASS);
  });
  it('EQP-5 / EQP-7: QA\'s release keeps the equipment Under Maintenance while a breakdown\'s maintenance task is still open', async () => {
    const { tenantId, equipmentId } = await seedEquipment();
    await calibrationService.upsertSchedule(tenantId, equipmentId, actor, {
      frequencyMonths: 12, parameters: 'pH 4/7/10', toleranceClass: 'Class A', agencyType: 'internal', nextDueDate: '2026-01-01',
    });
    await moduleRef.get(getModelToken(MaintenanceTask.name)).create({
      tenantId, equipmentId, equipmentCode: 'EQP-0001', equipmentName: 'pH Meter', sourceLogbookEntryId: id(), status: 'open', verificationRequired: true,
    });
    const failed = await calibrationService.recordResult(tenantId, equipmentId, actor, '2026-01-01', CalibrationResult.FAIL, null, 'Drift.', certificate());
    await calibrationService.disposition(tenantId, equipmentId, failed.id, { userId: qa.userId, tenantId, fullName: qa.fullName }, {
      signingToken: 'unused-in-unit-test', outcome: CalibrationDispositionOutcome.RELEASE, note: 'Within acceptable risk.',
    });
    expect((await equipmentService.get(tenantId, equipmentId)).status).toBe(EquipmentStatus.UNDER_MAINTENANCE);
  });
  it('EQP-4 / EQP-5 segregation of duties: whoever recorded a calibration can neither verify nor disposition it; another QA user can', async () => {
    const { tenantId, equipmentId } = await seedEquipment();
    await calibrationService.upsertSchedule(tenantId, equipmentId, actor, {
      frequencyMonths: 12, parameters: 'pH 4/7/10', toleranceClass: 'Class A', agencyType: 'internal', nextDueDate: '2026-01-01',
    });
    const recorder = { userId: actor.userId, tenantId, fullName: actor.fullName };
    const passed = await calibrationService.recordResult(tenantId, equipmentId, actor, '2026-01-05', CalibrationResult.PASS, null, null, certificate());
    const failed = await calibrationService.recordResult(tenantId, equipmentId, actor, '2026-01-06', CalibrationResult.FAIL, null, 'Drift.', certificate());

    const ownVerify = calibrationService.verify(tenantId, equipmentId, passed.id, recorder);
    await expect(ownVerify).rejects.toThrow('You recorded this calibration, so another user must verify or disposition it.');
    await expect(ownVerify).rejects.toMatchObject({ status: 403 });
    await expect(
      calibrationService.disposition(tenantId, equipmentId, failed.id, recorder, { signingToken: 'unused-in-unit-test', outcome: CalibrationDispositionOutcome.RELEASE, note: 'Mine.' }),
    ).rejects.toThrow('another user must verify or disposition it');
    expect((await recordModel.findById(passed.id))!.status).toBe(CalibrationRecordStatus.PENDING_QA_VERIFICATION);

    const verified = await calibrationService.verify(tenantId, equipmentId, passed.id, { userId: qa.userId, tenantId, fullName: qa.fullName });
    expect(verified.status).toBe(CalibrationRecordStatus.VERIFIED);
  });
  it('EQP-4: a verified calibration is next due the same calendar day a frequency later (12 months after 15 Jan 2026 is 15 Jan 2027)', async () => {
    const { tenantId, equipmentId } = await seedEquipment();
    await calibrationService.upsertSchedule(tenantId, equipmentId, actor, {
      frequencyMonths: 12, parameters: 'pH 4/7/10', toleranceClass: 'Class A', agencyType: 'internal', nextDueDate: '2026-01-15',
    });
    const passed = await calibrationService.recordResult(tenantId, equipmentId, actor, '2026-01-15', CalibrationResult.PASS, null, null, certificate());
    await calibrationService.verify(tenantId, equipmentId, passed.id, { userId: qa.userId, tenantId, fullName: qa.fullName });
    expect((await scheduleModel.findOne({ tenantId, equipmentId }))!.nextDueDate.toISOString()).toBe('2027-01-15T00:00:00.000Z');
  });
  describe('PLT-3 (Iron Rule 4) QA signatures on a calibration cover the result and its certificate', () => {
    const sha256 = (buffer: Buffer) => createHash('sha256').update(buffer).digest('hex');
    async function recorded(result: CalibrationResult) {
      const seeded = await seedEquipment();
      await calibrationService.upsertSchedule(seeded.tenantId, seeded.equipmentId, actor, {
        frequencyMonths: 12, parameters: 'pH 4/7/10 buffers', toleranceClass: 'Class A', agencyType: 'internal', nextDueDate: '2026-01-01',
      });
      const record = await calibrationService.recordResult(
        seeded.tenantId, seeded.equipmentId, actor, '2026-02-01', result, 'Max deviation 0.02 pH',
        result === CalibrationResult.FAIL ? 'Drift beyond tolerance.' : null, certificate(),
      );
      return { ...seeded, record };
    }
    const expectedCalibration = (equipmentId: string, recordId: string, result: CalibrationResult) => ({
      recordId,
      equipmentId,
      performedDate: '2026-02-01T00:00:00.000Z',
      result,
      toleranceNotes: 'Max deviation 0.02 pH',
      impactAssessmentNote: result === CalibrationResult.FAIL ? 'Drift beyond tolerance.' : null,
      recordedByUserId: actor.userId,
      parameters: 'pH 4/7/10 buffers',
      toleranceClass: 'Class A',
      certificate: { name: 'cert.pdf', contentType: 'application/pdf', sha256: sha256(certificate().buffer) },
    });

    it('PLT-3 / EQP-4: the certificate hash is recorded at upload, and QA verification signs the readings, notes, recorder, schedule and certificate hash', async () => {
      const { tenantId, equipmentId, record } = await recorded(CalibrationResult.PASS);
      expect((await recordModel.findById(record.id))!.certificateSha256).toBe(sha256(certificate().buffer));

      await calibrationService.verify(tenantId, equipmentId, record.id, { userId: qa.userId, tenantId, fullName: qa.fullName });
      const [signature] = await moduleRef.get(EsignService).findForEntity(tenantId, 'Equipment', equipmentId);
      expect(signature.snapshotHash).toBe(hashEntitySnapshot({ action: 'verify', calibration: expectedCalibration(equipmentId, record.id, CalibrationResult.PASS) }));
    });

    it('PLT-3 / EQP-5: a QA disposition signs the decision and the failed result it was made on', async () => {
      const { tenantId, equipmentId, record } = await recorded(CalibrationResult.FAIL);
      await calibrationService.disposition(tenantId, equipmentId, record.id, { userId: qa.userId, tenantId, fullName: qa.fullName }, {
        signingToken: 'unused-in-unit-test', outcome: CalibrationDispositionOutcome.RETAIN_DO_NOT_USE, note: 'Keep quarantined.', deviationRef: 'DEV-0007',
      });
      const [signature] = await moduleRef.get(EsignService).findForEntity(tenantId, 'Equipment', equipmentId);
      expect(signature.snapshotHash).toBe(hashEntitySnapshot({
        action: 'disposition',
        outcome: CalibrationDispositionOutcome.RETAIN_DO_NOT_USE,
        note: 'Keep quarantined.',
        deviationRef: 'DEV-0007',
        calibration: expectedCalibration(equipmentId, record.id, CalibrationResult.FAIL),
      }));
    });

    it('PLT-3 (Iron Rule 4): a calibration whose stored certificate no longer matches the upload cannot be signed', async () => {
      const { tenantId, equipmentId, record } = await recorded(CalibrationResult.PASS);
      const stored = await recordModel.findById(record.id);
      const storage = moduleRef.get<MemoryFileStorage>(FILE_STORAGE);
      storage.files.set(stored!.certificateFileKey, { buffer: Buffer.from('ALTERED'), contentType: 'application/pdf' });

      await expect(
        calibrationService.verify(tenantId, equipmentId, record.id, { userId: qa.userId, tenantId, fullName: qa.fullName }),
      ).rejects.toThrow('The stored calibration certificate no longer matches the file that was uploaded');
      expect((await recordModel.findById(record.id))!.status).toBe(CalibrationRecordStatus.PENDING_QA_VERIFICATION);
    });
  });
});
