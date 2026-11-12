import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Model } from 'mongoose';
import { AppException } from '../../../common/exceptions/app.exception';
import { FILE_STORAGE, type FileStorage, type StoredFile } from '../../../common/storage/file-storage.interface';
import { AuditService } from '../../../platform/audit/audit.service';
import { AuditEvent, AuditEventSchema } from '../../../platform/audit/schemas/audit-event.schema';
import { User, UserDocument, UserSchema } from '../../../platform/auth/schemas/user.schema';
import { ExternalTrainingService } from '../external-training.service';
import { ExternalTrainingRecord, ExternalTrainingRecordSchema } from '../schemas/external-training-record.schema';

class MemoryFileStorage implements FileStorage {
  private readonly files = new Map<string, StoredFile>();
  async put(key: string, buffer: Buffer, contentType: string): Promise<void> {
    this.files.set(key, { buffer, contentType });
  }
  async get(key: string): Promise<StoredFile> {
    const file = this.files.get(key);
    if (!file) throw new Error(`Not found: ${key}`);
    return file;
  }
}

describe('TRN-7 ExternalTrainingService', () => {
  let mongod: MongoMemoryServer;
  let moduleRef: TestingModule;
  let service: ExternalTrainingService;
  let userModel: Model<UserDocument>;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    moduleRef = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(mongod.getUri()),
        MongooseModule.forFeature([
          { name: ExternalTrainingRecord.name, schema: ExternalTrainingRecordSchema },
          { name: User.name, schema: UserSchema },
          { name: AuditEvent.name, schema: AuditEventSchema },
        ]),
      ],
      providers: [ExternalTrainingService, AuditService, { provide: FILE_STORAGE, useValue: new MemoryFileStorage() }],
    }).compile();

    service = moduleRef.get(ExternalTrainingService);
    userModel = moduleRef.get(getModelToken(User.name));
  });

  afterAll(async () => {
    await moduleRef.close();
    await mongod.stop();
  });

  function id(): string {
    return new mongoose.Types.ObjectId().toString();
  }

  const actor = { userId: id(), fullName: 'Quinn QA' };

  async function seedEmployee(tenantId: string): Promise<string> {
    const user = await userModel.create({
      tenantId,
      email: `employee-${id()}@example.com`,
      fullName: 'Eve Employee',
      passwordHash: 'x',
      roleId: id(),
      isActive: true,
    });
    return user._id.toString();
  }

  function certificateFile() {
    return { originalname: 'induction-certificate.pdf', mimetype: 'application/pdf', size: 1024, buffer: Buffer.from('CERTIFICATE') };
  }

  it('TRN-7: records a classroom/external training event with a required certificate', async () => {
    const tenantId = id();
    const userId = await seedEmployee(tenantId);

    const record = await service.recordExternalTraining(
      tenantId,
      userId,
      actor,
      { title: 'GMP Induction Training', trainingProvider: 'ABC Training Institute', trainingDate: '2026-01-15', notes: 'New joiner induction' },
      certificateFile(),
    );

    expect(record.title).toBe('GMP Induction Training');
    expect(record.trainingProvider).toBe('ABC Training Institute');
    expect(record.certificateFileName).toBe('induction-certificate.pdf');
    expect(record.recordedByUserId).toBe(actor.userId);

    const listed = await service.listForUser(tenantId, userId);
    expect(listed).toHaveLength(1);
    expect(listed[0].id).toBe(record.id);
  });

  it('TRN-7: rejects an unrecognized employee', async () => {
    const tenantId = id();
    await expect(
      service.recordExternalTraining(tenantId, id(), actor, { title: 'x', trainingProvider: 'y', trainingDate: '2026-01-01' }, certificateFile()),
    ).rejects.toThrow(/Employee not found/);
  });

  it('TRN-7: rejects a certificate with a disallowed content type', async () => {
    const tenantId = id();
    const userId = await seedEmployee(tenantId);
    await expect(
      service.recordExternalTraining(
        tenantId,
        userId,
        actor,
        { title: 'GMP Induction Training', trainingProvider: 'ABC Training Institute', trainingDate: '2026-01-15' },
        { originalname: 'x.exe', mimetype: 'application/x-msdownload', size: 10, buffer: Buffer.from('x') },
      ),
    ).rejects.toThrow(/Only PDF, JPEG, or PNG/);
  });

  it('TRN-7: certificate download round-trips the uploaded bytes', async () => {
    const tenantId = id();
    const userId = await seedEmployee(tenantId);
    const record = await service.recordExternalTraining(
      tenantId,
      userId,
      actor,
      { title: 'External GMP Refresher', trainingProvider: 'XYZ Academy', trainingDate: '2026-02-01' },
      certificateFile(),
    );

    const file = await service.getCertificate(tenantId, userId, record.id);
    expect(file.fileName).toBe('induction-certificate.pdf');
    expect(file.buffer.toString()).toBe('CERTIFICATE');
  });

  it('TRN-7: a missing record 404s', async () => {
    const tenantId = id();
    const userId = await seedEmployee(tenantId);
    await expect(service.getCertificate(tenantId, userId, id())).rejects.toThrow(AppException);
  });

  it('Iron Rule 5: external training records are invisible across tenants', async () => {
    const tenantId = id();
    const userId = await seedEmployee(tenantId);
    await service.recordExternalTraining(
      tenantId,
      userId,
      actor,
      { title: 'GMP Induction Training', trainingProvider: 'ABC Training Institute', trainingDate: '2026-01-15' },
      certificateFile(),
    );

    const otherTenant = id();
    await expect(service.listForUser(otherTenant, userId)).rejects.toThrow(/Employee not found/);
  });
});
