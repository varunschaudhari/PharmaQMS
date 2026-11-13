import { HttpStatus, INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { ALL_PERMISSION_KEYS, AuditAction } from '@pharmaqms/shared';
import bcrypt from 'bcryptjs';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Model } from 'mongoose';
import request from 'supertest';
import { AppModule } from '../../../app.module';
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';
import { AuditEvent, AuditEventDocument } from '../../../platform/audit/schemas/audit-event.schema';
import { Role, RoleDocument } from '../../../platform/auth/schemas/role.schema';
import { User, UserDocument } from '../../../platform/auth/schemas/user.schema';
import { Department, DepartmentDocument } from '../../../platform/tenant/schemas/department.schema';
import { NumberingScheme, NumberingSchemeDocument } from '../../../platform/numbering/schemas/numbering-scheme.schema';

describe('EQP-12 Spare Parts + Utilization HTTP surface', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;
  let auditEventModel: Model<AuditEventDocument>;
  let tenantId: string;
  let departmentId: string;
  let engineerToken: string;
  let operatorToken: string;
  let viewerToken: string;
  let equipmentId: string;

  const server = () => app.getHttpServer();

  async function login(email: string): Promise<string> {
    const response = await request(server()).post('/api/v1/auth/login').send({ tenantId, email, password: 'Correct1!' });
    return response.body.data.tokens.accessToken as string;
  }

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri();

    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();

    auditEventModel = moduleFixture.get<Model<AuditEventDocument>>(getModelToken(AuditEvent.name));
    const roleModel = moduleFixture.get<Model<RoleDocument>>(getModelToken(Role.name));
    const userModel = moduleFixture.get<Model<UserDocument>>(getModelToken(User.name));
    const departmentModel = moduleFixture.get<Model<DepartmentDocument>>(getModelToken(Department.name));
    const schemeModel = moduleFixture.get<Model<NumberingSchemeDocument>>(getModelToken(NumberingScheme.name));

    tenantId = new mongoose.Types.ObjectId().toString();
    const passwordHash = await bcrypt.hash('Correct1!', 10);

    const engineerRole = await roleModel.create({ tenantId, name: 'QA Executive', permissions: ALL_PERMISSION_KEYS });
    await userModel.create({ tenantId, email: 'engineer@example.com', fullName: 'Eddie Engineer', passwordHash, roleId: engineerRole._id });
    const operatorRole = await roleModel.create({ tenantId, name: 'Operator', permissions: [] });
    await userModel.create({ tenantId, email: 'operator@example.com', fullName: 'Olive Operator', passwordHash, roleId: operatorRole._id });
    // view-only role — distinct from the zero-permission operator above, to prove the
    // view/edit permission split actually gates independently, not just "any non-admin is denied".
    const viewerRole = await roleModel.create({ tenantId, name: 'Viewer', permissions: ['equipment:view'] });
    await userModel.create({ tenantId, email: 'viewer@example.com', fullName: 'Vera Viewer', passwordHash, roleId: viewerRole._id });

    const department = await departmentModel.create({ tenantId, name: 'Quality Control', code: 'QC' });
    departmentId = department._id.toString();
    await schemeModel.create({ tenantId, entityType: 'EQUIPMENT', prefix: 'EQP', useDepartmentToken: false, paddingWidth: 4, yearlyReset: false });

    engineerToken = await login('engineer@example.com');
    operatorToken = await login('operator@example.com');
    viewerToken = await login('viewer@example.com');

    const created = await request(server())
      .post('/api/v1/equipment')
      .set('Authorization', `Bearer ${engineerToken}`)
      .send({ name: 'Autoclave', location: 'Sterile Suite', departmentId, isGmpCritical: true });
    equipmentId = created.body.data.id;
  });

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  let sparePartId: string;

  it('EQP-12: creates a spare part linked to real equipment (audited)', async () => {
    const response = await request(server())
      .post('/api/v1/equipment/spare-parts')
      .set('Authorization', `Bearer ${engineerToken}`)
      .send({ partNumber: 'SKF-6205-2RS', name: 'Ball bearing', supplier: 'SKF Industries', linkedEquipmentIds: [equipmentId] });

    expect(response.status).toBe(HttpStatus.CREATED);
    expect(response.body.data.partNumber).toBe('SKF-6205-2RS');
    sparePartId = response.body.data.id;

    const auditEvents = await auditEventModel.find({ tenantId, entityType: 'SparePart', action: AuditAction.CREATE });
    expect(auditEvents.length).toBe(1);
  });

  it('EQP-12: rejects linking a spare part to an unknown equipment id', async () => {
    const response = await request(server())
      .post('/api/v1/equipment/spare-parts')
      .set('Authorization', `Bearer ${engineerToken}`)
      .send({ partNumber: 'X-1', name: 'Widget', linkedEquipmentIds: [new mongoose.Types.ObjectId().toString()] });

    expect(response.status).toBe(HttpStatus.BAD_REQUEST);
  });

  it('EQP-12: an operator without equipment:edit cannot create a spare part', async () => {
    const createAttempt = await request(server())
      .post('/api/v1/equipment/spare-parts')
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({ partNumber: 'Y-1', name: 'Unauthorized part' });
    expect(createAttempt.status).toBe(HttpStatus.FORBIDDEN);
  });

  it('EQP-12: a viewer with equipment:view (but not edit) can see the catalog but not create in it', async () => {
    const list = await request(server()).get('/api/v1/equipment/spare-parts').set('Authorization', `Bearer ${viewerToken}`);
    expect(list.status).toBe(HttpStatus.OK);
    expect(list.body.data.some((p: { id: string }) => p.id === sparePartId)).toBe(true);

    const createAttempt = await request(server())
      .post('/api/v1/equipment/spare-parts')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ partNumber: 'Z-1', name: 'Should be denied' });
    expect(createAttempt.status).toBe(HttpStatus.FORBIDDEN);
  });

  it('EQP-12: the catalog is filterable by linked equipment', async () => {
    const response = await request(server())
      .get('/api/v1/equipment/spare-parts')
      .query({ linkedEquipmentId: equipmentId })
      .set('Authorization', `Bearer ${engineerToken}`);
    expect(response.status).toBe(HttpStatus.OK);
    expect(response.body.data).toHaveLength(1);
    expect(response.body.data[0].id).toBe(sparePartId);
  });

  it('EQP-12: transitions the spare part Active -> Discontinued -> Active (reversible, not terminal)', async () => {
    const discontinue = await request(server())
      .post(`/api/v1/equipment/spare-parts/${sparePartId}/status`)
      .set('Authorization', `Bearer ${engineerToken}`)
      .send({ status: 'discontinued', reason: 'Supplier stopped making it.' });
    expect(discontinue.status).toBe(HttpStatus.CREATED);
    expect(discontinue.body.data.status).toBe('discontinued');

    const reactivate = await request(server())
      .post(`/api/v1/equipment/spare-parts/${sparePartId}/status`)
      .set('Authorization', `Bearer ${engineerToken}`)
      .send({ status: 'active', reason: 'Supplier resumed production.' });
    expect(reactivate.status).toBe(HttpStatus.CREATED);
    expect(reactivate.body.data.status).toBe('active');
  });

  it('EQP-12: utilization reflects real usage_start/usage_stop logbook entries for the equipment', async () => {
    await request(server()).post(`/api/v1/equipment/${equipmentId}/logbook/usage-start`).set('Authorization', `Bearer ${operatorToken}`).send({ productBatchRef: 'BATCH-1' });
    await request(server()).post(`/api/v1/equipment/${equipmentId}/logbook/usage-stop`).set('Authorization', `Bearer ${operatorToken}`).send({});

    const single = await request(server()).get(`/api/v1/equipment/${equipmentId}/utilization`).set('Authorization', `Bearer ${engineerToken}`);
    expect(single.status).toBe(HttpStatus.OK);
    expect(single.body.data.sessionCountAllTime).toBe(1);
    expect(single.body.data.totalUsageMinutesAllTime).toBeGreaterThanOrEqual(0);

    const all = await request(server()).get('/api/v1/equipment/utilization').set('Authorization', `Bearer ${engineerToken}`);
    expect(all.status).toBe(HttpStatus.OK);
    const row = all.body.data.find((r: { equipmentId: string }) => r.equipmentId === equipmentId);
    expect(row).toBeDefined();
    expect(row.sessionCountAllTime).toBe(1);
  });

  it('Iron Rule 5: spare parts and utilization are invisible across tenants', async () => {
    const otherTenant = new mongoose.Types.ObjectId().toString();
    const roleModel = app.get<Model<RoleDocument>>(getModelToken(Role.name));
    const userModel = app.get<Model<UserDocument>>(getModelToken(User.name));
    const passwordHash = await bcrypt.hash('Correct1!', 10);
    const outsiderRole = await roleModel.create({ tenantId: otherTenant, name: 'Outsider', permissions: ALL_PERMISSION_KEYS });
    await userModel.create({ tenantId: otherTenant, email: 'outsider@else.example', fullName: 'Outsider', passwordHash, roleId: outsiderRole._id });
    const outsiderToken = (
      await request(server()).post('/api/v1/auth/login').send({ tenantId: otherTenant, email: 'outsider@else.example', password: 'Correct1!' })
    ).body.data.tokens.accessToken;

    const getAttempt = await request(server()).get(`/api/v1/equipment/spare-parts/${sparePartId}`).set('Authorization', `Bearer ${outsiderToken}`);
    expect(getAttempt.status).toBe(HttpStatus.NOT_FOUND);

    const utilizationAttempt = await request(server()).get(`/api/v1/equipment/${equipmentId}/utilization`).set('Authorization', `Bearer ${outsiderToken}`);
    expect(utilizationAttempt.status).toBe(HttpStatus.NOT_FOUND);

    const allUtilization = await request(server()).get('/api/v1/equipment/utilization').set('Authorization', `Bearer ${outsiderToken}`);
    expect(allUtilization.body.data).toHaveLength(0);
  });
});
