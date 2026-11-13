import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { SparePartStatus } from '@pharmaqms/shared';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Model } from 'mongoose';
import { AppException } from '../../../common/exceptions/app.exception';
import { AuditService } from '../../../platform/audit/audit.service';
import { AuditEvent, AuditEventSchema } from '../../../platform/audit/schemas/audit-event.schema';
import { Equipment, EquipmentDocument, EquipmentSchema } from '../schemas/equipment.schema';
import { SparePart, SparePartSchema } from '../schemas/spare-part.schema';
import { SparePartService } from '../spare-part.service';

describe('EQP-12 SparePartService', () => {
  let mongod: MongoMemoryServer;
  let moduleRef: TestingModule;
  let service: SparePartService;
  let equipmentModel: Model<EquipmentDocument>;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    moduleRef = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(mongod.getUri()),
        MongooseModule.forFeature([
          { name: SparePart.name, schema: SparePartSchema },
          { name: Equipment.name, schema: EquipmentSchema },
          { name: AuditEvent.name, schema: AuditEventSchema },
        ]),
      ],
      providers: [SparePartService, AuditService],
    }).compile();

    service = moduleRef.get(SparePartService);
    equipmentModel = moduleRef.get(getModelToken(Equipment.name));
  });

  afterAll(async () => {
    await moduleRef.close();
    await mongod.stop();
  });

  function id(): string {
    return new mongoose.Types.ObjectId().toString();
  }

  const actor = { userId: id(), fullName: 'Eddie Engineer' };

  async function seedEquipment(tenantId: string, name = 'Autoclave'): Promise<string> {
    const equipment = await equipmentModel.create({
      tenantId, equipmentCode: `EQP-${Math.floor(Math.random() * 100000)}`, name, location: 'QC Lab', departmentId: id(), isGmpCritical: true,
    });
    return equipment._id.toString();
  }

  it('EQP-12: creates a spare part linked to real equipment', async () => {
    const tenantId = id();
    const equipmentId = await seedEquipment(tenantId);

    const part = await service.create(tenantId, { partNumber: 'SKF-6205-2RS', name: 'Ball bearing', supplier: 'SKF', linkedEquipmentIds: [equipmentId] }, actor);

    expect(part.partNumber).toBe('SKF-6205-2RS');
    expect(part.status).toBe(SparePartStatus.ACTIVE);
    expect(part.linkedEquipmentIds).toEqual([equipmentId]);
  });

  it('EQP-12: rejects linkage to an unknown equipment id', async () => {
    const tenantId = id();
    await expect(
      service.create(tenantId, { partNumber: 'X-1', name: 'Widget', linkedEquipmentIds: [id()] }, actor),
    ).rejects.toThrow(/were not found/);
  });

  it('EQP-12: filters the catalog by linked equipment', async () => {
    const tenantId = id();
    const eqA = await seedEquipment(tenantId, 'Autoclave A');
    const eqB = await seedEquipment(tenantId, 'Autoclave B');
    await service.create(tenantId, { partNumber: 'A-1', name: 'Gasket A', linkedEquipmentIds: [eqA] }, actor);
    await service.create(tenantId, { partNumber: 'B-1', name: 'Gasket B', linkedEquipmentIds: [eqB] }, actor);

    const { items, total } = await service.list(tenantId, { page: 1, limit: 20, linkedEquipmentId: eqA });
    expect(total).toBe(1);
    expect(items[0].partNumber).toBe('A-1');
  });

  it('EQP-12: transitions Active <-> Discontinued (bidirectional, not terminal)', async () => {
    const tenantId = id();
    const part = await service.create(tenantId, { partNumber: 'C-1', name: 'Filter', linkedEquipmentIds: [] }, actor);

    const discontinued = await service.transitionStatus(tenantId, part.id, SparePartStatus.DISCONTINUED, actor, 'Supplier stopped making it.');
    expect(discontinued.after.status).toBe(SparePartStatus.DISCONTINUED);

    const reactivated = await service.transitionStatus(tenantId, part.id, SparePartStatus.ACTIVE, actor, 'Supplier resumed production.');
    expect(reactivated.after.status).toBe(SparePartStatus.ACTIVE);
  });

  it('EQP-12: an invalid transition (Active -> Active) is rejected and changes nothing', async () => {
    const tenantId = id();
    const part = await service.create(tenantId, { partNumber: 'C-2', name: 'Gasket', linkedEquipmentIds: [] }, actor);

    await expect(service.transitionStatus(tenantId, part.id, SparePartStatus.ACTIVE, actor, 'No-op attempt.')).rejects.toThrow(
      /Invalid spare part status transition/,
    );
    expect((await service.get(tenantId, part.id)).status).toBe(SparePartStatus.ACTIVE);
  });

  it('EQP-12: updating linkedEquipmentIds re-validates equipment existence', async () => {
    const tenantId = id();
    const part = await service.create(tenantId, { partNumber: 'D-1', name: 'Valve', linkedEquipmentIds: [] }, actor);

    await expect(service.update(tenantId, part.id, { linkedEquipmentIds: [id()], reason: 'Fits a new press.' }, actor)).rejects.toThrow(
      /were not found/,
    );

    const validEquipmentId = await seedEquipment(tenantId);
    const { after } = await service.update(tenantId, part.id, { linkedEquipmentIds: [validEquipmentId], reason: 'Fits a new press.' }, actor);
    expect(after.linkedEquipmentIds).toEqual([validEquipmentId]);
  });

  it('Iron Rule 5: spare parts are invisible across tenants', async () => {
    const tenantId = id();
    const part = await service.create(tenantId, { partNumber: 'E-1', name: 'Seal', linkedEquipmentIds: [] }, actor);

    const otherTenant = id();
    await expect(service.get(otherTenant, part.id)).rejects.toThrow(AppException);
  });
});
