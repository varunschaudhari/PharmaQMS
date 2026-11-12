import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { LogbookEntryType } from '@pharmaqms/shared';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Model } from 'mongoose';
import { AppException } from '../../../common/exceptions/app.exception';
import { EquipmentUtilizationService } from '../equipment-utilization.service';
import { Equipment, EquipmentDocument, EquipmentSchema } from '../schemas/equipment.schema';
import { LogbookEntry, LogbookEntryDocument, LogbookEntrySchema } from '../schemas/logbook-entry.schema';

describe('EQP-12 EquipmentUtilizationService', () => {
  let mongod: MongoMemoryServer;
  let moduleRef: TestingModule;
  let service: EquipmentUtilizationService;
  let equipmentModel: Model<EquipmentDocument>;
  let logbookEntryModel: Model<LogbookEntryDocument>;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    moduleRef = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(mongod.getUri()),
        MongooseModule.forFeature([
          { name: Equipment.name, schema: EquipmentSchema },
          { name: LogbookEntry.name, schema: LogbookEntrySchema },
        ]),
      ],
      providers: [EquipmentUtilizationService],
    }).compile();

    service = moduleRef.get(EquipmentUtilizationService);
    equipmentModel = moduleRef.get(getModelToken(Equipment.name));
    logbookEntryModel = moduleRef.get(getModelToken(LogbookEntry.name));
  });

  afterAll(async () => {
    await moduleRef.close();
    await mongod.stop();
  });

  function id(): string {
    return new mongoose.Types.ObjectId().toString();
  }

  async function seedEquipment(tenantId: string, name = 'Autoclave'): Promise<string> {
    const equipment = await equipmentModel.create({
      tenantId, equipmentCode: `EQP-${Math.floor(Math.random() * 100000)}`, name, location: 'QC Lab', departmentId: id(), isGmpCritical: true,
    });
    return equipment._id.toString();
  }

  async function logUsage(tenantId: string, equipmentId: string, entryType: LogbookEntryType, occurredAt: Date): Promise<void> {
    await logbookEntryModel.create({ tenantId, equipmentId, entryType, performedByUserId: id(), performedByUserFullName: 'Olive Operator', occurredAt });
  }

  it('EQP-12: computes total usage minutes/sessions for one equipment from its real logbook entries', async () => {
    const tenantId = id();
    const equipmentId = await seedEquipment(tenantId);
    await logUsage(tenantId, equipmentId, LogbookEntryType.USAGE_START, new Date('2026-08-01T09:00:00.000Z'));
    await logUsage(tenantId, equipmentId, LogbookEntryType.USAGE_STOP, new Date('2026-08-01T09:45:00.000Z'));

    const utilization = await service.getForEquipment(tenantId, equipmentId);
    expect(utilization.sessionCountAllTime).toBe(1);
    expect(utilization.totalUsageMinutesAllTime).toBe(45);
    expect(utilization.lastUsedAt).not.toBeNull();
  });

  it('EQP-12: an unknown equipment id 404s', async () => {
    const tenantId = id();
    await expect(service.getForEquipment(tenantId, id())).rejects.toThrow(AppException);
  });

  it('EQP-12: listAll groups usage entries by equipment without cross-contamination', async () => {
    const tenantId = id();
    const eqA = await seedEquipment(tenantId, 'Autoclave A');
    const eqB = await seedEquipment(tenantId, 'Autoclave B');
    await logUsage(tenantId, eqA, LogbookEntryType.USAGE_START, new Date('2026-08-01T09:00:00.000Z'));
    await logUsage(tenantId, eqA, LogbookEntryType.USAGE_STOP, new Date('2026-08-01T10:00:00.000Z'));
    // eqB never used — should still appear with zeroed-out totals, not be omitted.

    const all = await service.listAll(tenantId);
    const a = all.find((row) => row.equipmentId === eqA)!;
    const b = all.find((row) => row.equipmentId === eqB)!;
    expect(a.totalUsageMinutesAllTime).toBe(60);
    expect(a.sessionCountAllTime).toBe(1);
    expect(b.totalUsageMinutesAllTime).toBe(0);
    expect(b.sessionCountAllTime).toBe(0);
    expect(b.lastUsedAt).toBeNull();
  });

  it('Iron Rule 5: utilization is scoped per tenant', async () => {
    const tenantId = id();
    const equipmentId = await seedEquipment(tenantId);
    await logUsage(tenantId, equipmentId, LogbookEntryType.USAGE_START, new Date('2026-08-01T09:00:00.000Z'));
    await logUsage(tenantId, equipmentId, LogbookEntryType.USAGE_STOP, new Date('2026-08-01T10:00:00.000Z'));

    const otherTenant = id();
    await expect(service.getForEquipment(otherTenant, equipmentId)).rejects.toThrow(AppException);
    const otherTenantAll = await service.listAll(otherTenant);
    expect(otherTenantAll).toHaveLength(0);
  });
});
