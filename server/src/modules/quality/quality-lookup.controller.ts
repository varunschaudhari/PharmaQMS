import { Controller, Get, Query } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import {
  PermissionAction,
  PermissionModule,
  type AuthenticatedUser,
  type PermissionKey,
  type QualityDocumentVersionData,
  type QualityLookupsData,
} from '@pharmaqms/shared';
import { Model } from 'mongoose';
import { CurrentTenant } from '../../common/decorators/current-tenant.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { User, UserDocument } from '../../platform/auth/schemas/user.schema';
import { Department, DepartmentDocument } from '../../platform/tenant/schemas/department.schema';
import { DocumentDirectoryService } from './mirrors/document-directory.service';

// Holders of these may assign investigators (DEV-3), CAPA owners (CAPA-1) and action owners (CAPA-2).
const ASSIGNING_PERMISSIONS: PermissionKey[] = ['deviations:edit', 'deviations:approve', 'capa:create', 'capa:edit', 'capa:approve'];

// DEV-1 / DEV-3 / CAPA-1 / CAPA-2: picker data for the quality forms. Every signed-in user can
// report a deviation (DEV-1), so departments are open to all; the active-user directory is only
// returned to people who assign work. Read-only — nothing here changes a regulated record.
@Controller('quality/lookups')
export class QualityLookupController {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Department.name) private readonly departmentModel: Model<DepartmentDocument>,
    private readonly documentDirectory: DocumentDirectoryService,
  ) {}

  // DEV-1 / CHG-1 / CAPA-6: current (Effective) document versions to link — for people who can
  // already see documents.
  @RequirePermission(PermissionModule.DOCUMENTS, PermissionAction.VIEW)
  @Get('document-versions')
  async documentVersions(@CurrentTenant() tenantId: string, @Query('search') search?: string): Promise<{ data: QualityDocumentVersionData[] }> {
    return { data: await this.documentDirectory.searchEffective(tenantId, typeof search === 'string' ? search.slice(0, 100) : undefined) };
  }

  @Get()
  async lookups(@CurrentTenant() tenantId: string, @CurrentUser() user: AuthenticatedUser): Promise<{ data: QualityLookupsData }> {
    const canAssign = ASSIGNING_PERMISSIONS.some((permission) => user.permissions.includes(permission));
    const [departments, users] = await Promise.all([
      this.departmentModel.find({ tenantId }).sort({ name: 1 }),
      canAssign ? this.userModel.find({ tenantId, isActive: true }).sort({ fullName: 1 }) : Promise.resolve([]),
    ]);
    return {
      data: {
        departments: departments.map((department) => ({ id: department._id.toString(), name: department.name, code: department.code })),
        users: users.map((entry) => ({ id: entry._id.toString(), fullName: entry.fullName })),
      },
    };
  }
}
