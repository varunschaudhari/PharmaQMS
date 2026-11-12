import { ConfigModule } from '@nestjs/config';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Model } from 'mongoose';
import { AppException } from '../../../common/exceptions/app.exception';
import { PdfRenderService } from '../../../common/pdf/pdf-render.service';
import { AuditService } from '../../../platform/audit/audit.service';
import { AuditEvent, AuditEventSchema } from '../../../platform/audit/schemas/audit-event.schema';
import { User, UserDocument, UserSchema } from '../../../platform/auth/schemas/user.schema';
import { NumberingService } from '../../../platform/numbering/numbering.service';
import { NumberingCounter, NumberingCounterSchema } from '../../../platform/numbering/schemas/numbering-counter.schema';
import { NumberingScheme, NumberingSchemeSchema } from '../../../platform/numbering/schemas/numbering-scheme.schema';
import { qrConfig } from '../../../platform/qr/config/qr.config';
import { QrService } from '../../../platform/qr/qr.service';
import { QrCode, QrCodeSchema } from '../../../platform/qr/schemas/qr-code.schema';
import { TRAINING_SESSION_NUMBERING_TYPE } from '../training-entity-types';
import { TrainingSessionService } from '../training-session.service';
import { TrainingSessionAttendance, TrainingSessionAttendanceSchema } from '../schemas/training-session-attendance.schema';
import { TrainingSession, TrainingSessionSchema } from '../schemas/training-session.schema';

describe('TRN-8 TrainingSessionService', () => {
  let mongod: MongoMemoryServer;
  let moduleRef: TestingModule;
  let service: TrainingSessionService;
  let numberingService: NumberingService;
  let userModel: Model<UserDocument>;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.APP_BASE_URL = 'https://qms.example.com';
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [qrConfig] }),
        MongooseModule.forRoot(mongod.getUri()),
        MongooseModule.forFeature([
          { name: TrainingSession.name, schema: TrainingSessionSchema },
          { name: TrainingSessionAttendance.name, schema: TrainingSessionAttendanceSchema },
          { name: User.name, schema: UserSchema },
          { name: NumberingScheme.name, schema: NumberingSchemeSchema },
          { name: NumberingCounter.name, schema: NumberingCounterSchema },
          { name: QrCode.name, schema: QrCodeSchema },
          { name: AuditEvent.name, schema: AuditEventSchema },
        ]),
      ],
      providers: [TrainingSessionService, NumberingService, QrService, PdfRenderService, AuditService],
    }).compile();

    service = moduleRef.get(TrainingSessionService);
    numberingService = moduleRef.get(NumberingService);
    userModel = moduleRef.get(getModelToken(User.name));
  });

  afterAll(async () => {
    await moduleRef.close();
    await mongod.stop();
  });

  function id(): string {
    return new mongoose.Types.ObjectId().toString();
  }

  const trainer = { userId: id(), fullName: 'Quinn QA' };

  async function seedTenant(): Promise<string> {
    const tenantId = id();
    await numberingService.createScheme({ tenantId, entityType: TRAINING_SESSION_NUMBERING_TYPE, prefix: 'TRS', useDepartmentToken: false, paddingWidth: 4, yearlyReset: false });
    return tenantId;
  }

  async function seedEmployee(tenantId: string, fullName: string): Promise<{ userId: string; fullName: string }> {
    const user = await userModel.create({ tenantId, email: `${fullName.toLowerCase().replace(/\s+/g, '.')}@example.com`, fullName, passwordHash: 'x', roleId: id(), isActive: true });
    return { userId: user._id.toString(), fullName };
  }

  it('TRN-8: schedules a session with a PLT-5 code and a QR code', async () => {
    const tenantId = await seedTenant();
    const session = await service.create(tenantId, trainer, { title: 'GMP Awareness Refresher', trainerName: 'Quinn QA', scheduledAt: '2026-08-05T10:00:00.000Z', location: 'Training Room A' });

    expect(session.sessionCode).toBe('TRS-0001');
    expect(session.attendeeCount).toBe(0);
    expect(session.qr).not.toBeNull();
    expect(session.qr!.scanUrl).toContain(session.qr!.code);
  });

  it('TRN-8: an attendee marking presence is idempotent — a re-scan does not duplicate or error', async () => {
    const tenantId = await seedTenant();
    const session = await service.create(tenantId, trainer, { title: 'Fire Safety Induction', trainerName: 'Quinn QA', scheduledAt: '2026-08-06T09:00:00.000Z' });
    const attendee = await seedEmployee(tenantId, 'Eve Employee');

    const first = await service.markAttendance(tenantId, session.id, attendee);
    const second = await service.markAttendance(tenantId, session.id, attendee);

    expect(first.id).toBe(second.id);
    const updated = await service.get(tenantId, session.id);
    expect(updated.attendeeCount).toBe(1);
  });

  it('TRN-8: the attendee list resolves full names and the scan-view reflects hasCheckedIn per viewer', async () => {
    const tenantId = await seedTenant();
    const session = await service.create(tenantId, trainer, { title: 'GMP Awareness Refresher', trainerName: 'Quinn QA', scheduledAt: '2026-08-05T10:00:00.000Z' });
    const alice = await seedEmployee(tenantId, 'Alice Attendee');
    const bob = await seedEmployee(tenantId, 'Bob Bystander');

    await service.markAttendance(tenantId, session.id, alice);

    const attendees = await service.listAttendees(tenantId, session.id);
    expect(attendees).toHaveLength(1);
    expect(attendees[0].userFullName).toBe('Alice Attendee');

    const aliceView = await service.getScanView(tenantId, session.id, alice.userId);
    expect(aliceView.hasCheckedIn).toBe(true);
    expect(aliceView.attendeeCount).toBe(1);

    const bobView = await service.getScanView(tenantId, session.id, bob.userId);
    expect(bobView.hasCheckedIn).toBe(false);
  });

  it('TRN-8: search filters the session list by title, trainer, or code', async () => {
    const tenantId = await seedTenant();
    await service.create(tenantId, trainer, { title: 'GMP Awareness Refresher', trainerName: 'Quinn QA', scheduledAt: '2026-08-05T10:00:00.000Z' });
    await service.create(tenantId, trainer, { title: 'Fire Safety Induction', trainerName: 'Frank Firewarden', scheduledAt: '2026-08-06T09:00:00.000Z' });

    const bySearch = await service.list(tenantId, { page: 1, limit: 20, search: 'fire' });
    expect(bySearch.total).toBe(1);
    expect(bySearch.items[0].title).toBe('Fire Safety Induction');
  });

  it('Iron Rule 5: training sessions and their attendance are invisible across tenants', async () => {
    const tenantId = await seedTenant();
    const session = await service.create(tenantId, trainer, { title: 'GMP Awareness Refresher', trainerName: 'Quinn QA', scheduledAt: '2026-08-05T10:00:00.000Z' });

    const otherTenant = id();
    await expect(service.get(otherTenant, session.id)).rejects.toThrow(AppException);
    await expect(service.markAttendance(otherTenant, session.id, trainer)).rejects.toThrow(AppException);
  });
});
