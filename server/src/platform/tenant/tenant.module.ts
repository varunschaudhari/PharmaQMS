import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { MongooseModule } from '@nestjs/mongoose';
import { Role, RoleSchema } from '../auth/schemas/role.schema';
import { User, UserSchema } from '../auth/schemas/user.schema';
import { DepartmentController } from './department.controller';
import { DepartmentService } from './department.service';
import { Department, DepartmentSchema } from './schemas/department.schema';
import { Tenant, TenantSchema } from './schemas/tenant.schema';
import { TenantController } from './tenant.controller';
import { TenantSettingsController } from './tenant-settings.controller';
import { TenantService } from './tenant.service';
import { RoleAdminController } from './role-admin.controller';
import { RoleAdminService } from './role-admin.service';
import { UserAdminController } from './user-admin.controller';
import { UserAdminService } from './user-admin.service';

@Module({
  imports: [
    // PLT-2: provisioning and platform-support settings changes are recorded in the affected
    // tenant's own audit trail (TenantController), not the platform administrator's.
    AuditModule,
    MongooseModule.forFeature([
      { name: Tenant.name, schema: TenantSchema },
      { name: Department.name, schema: DepartmentSchema },
      // User/Role are re-registered here (not imported from AuthModule) to keep platform
      // modules independent of one another; Mongoose dedupes model registration per connection.
      { name: User.name, schema: UserSchema },
      { name: Role.name, schema: RoleSchema },
    ]),
  ],
  // PLT-1/PLT-8 (SPEC §5.3): RoleAdminController = the tenant-configurable permission matrix.
  controllers: [TenantController, TenantSettingsController, DepartmentController, UserAdminController, RoleAdminController],
  providers: [TenantService, DepartmentService, UserAdminService, RoleAdminService],
  exports: [TenantService, DepartmentService, UserAdminService, RoleAdminService],
})
export class TenantModule {}
