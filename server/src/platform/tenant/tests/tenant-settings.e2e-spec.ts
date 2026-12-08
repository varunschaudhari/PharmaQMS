import { HttpStatus, INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { AuditAction, PermissionModule } from '@pharmaqms/shared';
import bcrypt from 'bcryptjs';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Model } from 'mongoose';
import request from 'supertest';
import { AppModule } from '../../../app.module';
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';
import { AuditService } from '../../audit/audit.service';
import { NumberingService } from '../../numbering/numbering.service';
import { AuditEvent, AuditEventDocument } from '../../audit/schemas/audit-event.schema';
import { Role, RoleDocument } from '../../auth/schemas/role.schema';
import { User, UserDocument } from '../../auth/schemas/user.schema';
import { grantModulesToAdminRoles } from '../module-grant.util';
import { Tenant, TenantDocument } from '../schemas/tenant.schema';

const PASSWORD = 'Correct1!';

describe('PLT-8 DEV-3 tenant Settings screen API and PLT-1 new-module grant', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;
  let tenantId: string;
  let otherTenantId: string;
  let adminToken: string;
  let viewerToken: string;
  let otherAdminToken: string;
  let maintenanceRoleId: string;
  let otherTenantRoleId: string;
  let roleModel: Model<RoleDocument>;
  let auditModel: Model<AuditEventDocument>;
  let auditService: AuditService;

  const server = () => app.getHttpServer();

  async function login(tid: string, email: string): Promise<string> {
    const response = await request(server()).post('/api/v1/auth/login').send({ tenantId: tid, email, password: PASSWORD });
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

    roleModel = moduleFixture.get(getModelToken(Role.name));
    auditModel = moduleFixture.get(getModelToken(AuditEvent.name));
    auditService = moduleFixture.get(AuditService);
    const userModel = moduleFixture.get<Model<UserDocument>>(getModelToken(User.name));
    const tenantModel = moduleFixture.get<Model<TenantDocument>>(getModelToken(Tenant.name));
    const passwordHash = await bcrypt.hash(PASSWORD, 10);

    tenantId = (await tenantModel.create({ name: 'Settings Pharma', slug: 'settings-pharma' }))._id.toString();
    otherTenantId = (await tenantModel.create({ name: 'Other Pharma', slug: 'other-pharma-settings' }))._id.toString();

    const adminRole = await roleModel.create({ tenantId, name: 'Tenant Admin', permissions: ['admin:view', 'admin:edit', 'documents:view'] });
    const viewerRole = await roleModel.create({ tenantId, name: 'Auditor', permissions: ['admin:view'] });
    maintenanceRoleId = (await roleModel.create({ tenantId, name: 'Maintenance Engineer', permissions: ['equipment:edit'] }))._id.toString();
    const otherAdminRole = await roleModel.create({ tenantId: otherTenantId, name: 'Tenant Admin', permissions: ['admin:view', 'admin:edit'] });
    otherTenantRoleId = otherAdminRole._id.toString();

    await userModel.create({ tenantId, email: 'admin@example.com', fullName: 'Ada Admin', passwordHash, roleId: adminRole._id });
    await userModel.create({ tenantId, email: 'auditor@example.com', fullName: 'Avi Auditor', passwordHash, roleId: viewerRole._id });
    await userModel.create({ tenantId: otherTenantId, email: 'other@example.com', fullName: 'Other Admin', passwordHash, roleId: otherAdminRole._id });

    adminToken = await login(tenantId, 'admin@example.com');
    viewerToken = await login(tenantId, 'auditor@example.com');
    otherAdminToken = await login(otherTenantId, 'other@example.com');
  }, 120000);

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  it('DEV-3: settings show the deviation due-date defaults (15 / 30 / 45) to anyone with admin:view', async () => {
    const response = await request(server()).get('/api/v1/settings').set('Authorization', `Bearer ${viewerToken}`);
    expect(response.status).toBe(HttpStatus.OK);
    expect(response.body.data).toMatchObject({ deviationDueDaysCritical: 15, deviationDueDaysMajor: 30, deviationDueDaysMinor: 45, timezone: 'Asia/Kolkata' });
  });

  it('PLT-1: changing settings needs admin:edit', async () => {
    const response = await request(server())
      .patch('/api/v1/settings')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ settings: { deviationDueDaysMajor: 20 }, reason: 'Align with SOP-QA-012.' });
    expect(response.status).toBe(HttpStatus.FORBIDDEN);
  });

  it('SPEC §5.1: a change without a reason is rejected', async () => {
    const response = await request(server()).patch('/api/v1/settings').set('Authorization', `Bearer ${adminToken}`).send({ settings: { deviationDueDaysMajor: 20 } });
    expect(response.status).toBe(HttpStatus.BAD_REQUEST);
  });

  it('PLT-8: token lifetimes and notification providers stay with platform support', async () => {
    const response = await request(server())
      .patch('/api/v1/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ settings: { accessTokenTtlMinutes: 600 }, reason: 'Longer sessions.' });
    expect(response.status).toBe(HttpStatus.BAD_REQUEST);
  });

  it('DEV-3 / PLT-2: an admin changes the due-date defaults with a reason, and the change is audited field by field', async () => {
    const response = await request(server())
      .patch('/api/v1/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ settings: { deviationDueDaysMajor: 20, maintenanceRoleId }, reason: 'Align with SOP-QA-012.' });
    expect(response.status).toBe(HttpStatus.OK);
    expect(response.body.data.deviationDueDaysMajor).toBe(20);
    expect(response.body.data.maintenanceRoleId).toBe(maintenanceRoleId);

    const events = await auditModel.find({ tenantId, entityType: 'Tenant', action: AuditAction.UPDATE });
    expect(events).toHaveLength(1);
    expect(events[0].reason).toBe('Align with SOP-QA-012.');
    expect(events[0].actorName).toBe('Ada Admin');
    const changedFields = (events[0].changes as Array<{ field: string }>).map((change) => change.field);
    expect(changedFields).toEqual(expect.arrayContaining(['deviationDueDaysMajor', 'maintenanceRoleId']));
  });

  it('Iron Rule 5: a maintenance role from another tenant is refused, and each tenant only sees its own settings', async () => {
    const foreignRole = await request(server())
      .patch('/api/v1/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ settings: { maintenanceRoleId: otherTenantRoleId }, reason: 'Wrong role.' });
    expect(foreignRole.status).toBe(HttpStatus.BAD_REQUEST);

    const other = await request(server()).get('/api/v1/settings').set('Authorization', `Bearer ${otherAdminToken}`);
    expect(other.body.data.deviationDueDaysMajor).toBe(30);
  });

  it('TRN-6: the quiz pass mark and attempt limit are site settings — changed with a reason (audited), within range', async () => {
    const outOfRange = await request(server())
      .patch('/api/v1/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ settings: { trainingAssessmentPassMarkPercentage: 101 }, reason: 'Typo.' });
    expect(outOfRange.status).toBe(HttpStatus.BAD_REQUEST);

    const changed = await request(server())
      .patch('/api/v1/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ settings: { trainingAssessmentPassMarkPercentage: 70, trainingAssessmentMaxAttempts: 2 }, reason: 'Per SOP-QA-020 rev 3.' });
    expect(changed.status).toBe(HttpStatus.OK);
    expect(changed.body.data).toMatchObject({ trainingAssessmentPassMarkPercentage: 70, trainingAssessmentMaxAttempts: 2 });
    const event = await auditModel.findOne({ tenantId, entityType: 'Tenant', reason: 'Per SOP-QA-020 rev 3.' });
    expect((event!.changes as Array<{ field: string; oldValue: unknown; newValue: unknown }>)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'trainingAssessmentPassMarkPercentage', oldValue: 80, newValue: 70 }),
        expect.objectContaining({ field: 'trainingAssessmentMaxAttempts', oldValue: 3, newValue: 2 }),
      ]),
    );
  });

  it('PLT-5: the next number can be previewed (admin:view) without using it up; no endpoint takes a number by hand', async () => {
    await app.get(NumberingService).createScheme({ tenantId, entityType: 'PRV', prefix: 'PRV', useDepartmentToken: false, paddingWidth: 3, yearlyReset: false });
    for (let i = 0; i < 2; i += 1) {
      const preview = await request(server()).get('/api/v1/numbering/preview?entityType=PRV').set('Authorization', `Bearer ${viewerToken}`);
      expect(preview.status).toBe(HttpStatus.OK);
      expect(preview.body.data.code).toBe('PRV-001');
    }
    const manual = await request(server()).post('/api/v1/numbering/generate').set('Authorization', `Bearer ${adminToken}`).send({ entityType: 'PRV' });
    expect(manual.status).toBe(HttpStatus.NOT_FOUND);
    expect(await app.get(NumberingService).generateNumber(tenantId, 'PRV')).toBe('PRV-001');
  });

  it('PLT-1 / PLT-8: the release grant gives new modules only to roles that administer roles — audited, and idempotent', async () => {
    const reason = 'Phase 2 release: new permission modules granted to admin roles.';
    const first = await grantModulesToAdminRoles(roleModel, auditService, tenantId, [PermissionModule.DEVIATIONS, PermissionModule.CAPA], reason);
    expect(first.map((result) => result.roleName)).toEqual(['Tenant Admin']);
    expect(first[0].added).toHaveLength(12);

    const admin = await roleModel.findOne({ tenantId, name: 'Tenant Admin' });
    expect(admin?.permissions).toEqual(expect.arrayContaining(['deviations:view', 'deviations:approve', 'capa:admin']));
    const auditor = await roleModel.findOne({ tenantId, name: 'Auditor' });
    expect(auditor?.permissions).toEqual(['admin:view']);
    // The other tenant is untouched by this tenant's run.
    const otherAdmin = await roleModel.findById(otherTenantRoleId);
    expect(otherAdmin?.permissions).not.toContain('deviations:view');

    const audit = await auditModel.find({ tenantId, entityType: 'Role', entityId: admin?._id.toString() });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actorId: null, reason });

    const second = await grantModulesToAdminRoles(roleModel, auditService, tenantId, [PermissionModule.DEVIATIONS, PermissionModule.CAPA], reason);
    expect(second).toEqual([]);
    expect(await auditModel.countDocuments({ tenantId, entityType: 'Role' })).toBe(1);
  });
});
