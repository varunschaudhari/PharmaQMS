import { MongooseModule } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { TrainingAssignmentStatus } from '@pharmaqms/shared';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { QualificationMirror, QualificationMirrorSchema } from '../mirrors/qualification-mirror.schema';
import { RecordDirectoryService } from '../mirrors/record-directory.service';
import { TrainingAssignmentMirror, TrainingAssignmentMirrorSchema } from '../mirrors/training-assignment-mirror.schema';

describe('CHG-7 RecordDirectoryService training counts', () => {
  let mongod: MongoMemoryServer;
  let moduleRef: TestingModule;
  let directory: RecordDirectoryService;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    moduleRef = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(mongod.getUri()),
        MongooseModule.forFeature([
          { name: TrainingAssignmentMirror.name, schema: TrainingAssignmentMirrorSchema },
          { name: QualificationMirror.name, schema: QualificationMirrorSchema },
        ]),
      ],
      providers: [RecordDirectoryService],
    }).compile();
    directory = moduleRef.get(RecordDirectoryService);
  });

  afterAll(async () => {
    await moduleRef.close();
    await mongod.stop();
  });

  const id = () => new mongoose.Types.ObjectId().toString();

  it('CHG-7 / TRN-1: training closed as not required counts as neither assigned nor completed', async () => {
    const tenantId = id();
    const versionId = id();
    const statuses = [TrainingAssignmentStatus.COMPLETED, TrainingAssignmentStatus.PENDING, TrainingAssignmentStatus.NOT_REQUIRED];
    for (const status of statuses) {
      await directory.applyAssignment({
        tenantId,
        assignmentId: id(),
        userId: id(),
        documentId: id(),
        versionId,
        status,
        assignedAt: '2026-12-01T00:00:00.000Z',
        completedAt: status === TrainingAssignmentStatus.COMPLETED ? '2026-12-02T00:00:00.000Z' : null,
      });
    }

    const counts = await directory.trainingCounts(tenantId, [versionId]);
    expect(counts.get(versionId)).toEqual({ assigned: 2, completed: 1 });
    // Iron Rule 5: another tenant sees nothing.
    expect((await directory.trainingCounts(id(), [versionId])).size).toBe(0);
  });
});
