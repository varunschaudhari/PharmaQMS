import { Controller, Get, Query } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import {
  PermissionAction,
  PermissionModule,
  type AuthenticatedUser,
  type PermissionKey,
  searchQualityEntitiesQuerySchema,
  type QualityDocumentVersionData,
  type QualityEntityOptionData,
  type QualityLookupsData,
  type SearchQualityEntitiesQuery,
} from '@pharmaqms/shared';
import { Model } from 'mongoose';
import { CurrentTenant } from '../../common/decorators/current-tenant.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { Role, RoleDocument } from '../../platform/auth/schemas/role.schema';
import { User, UserDocument } from '../../platform/auth/schemas/user.schema';
import { Department, DepartmentDocument } from '../../platform/tenant/schemas/department.schema';
import { QrService } from '../../platform/qr/qr.service';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { forbidden } from './quality-support';
import { DocumentDirectoryService, toDocumentVersionData } from './mirrors/document-directory.service';

// Holders of these may assign investigators (DEV-3), CAPA owners (CAPA-1) and action owners (CAPA-2).
const ASSIGNING_PERMISSIONS: PermissionKey[] = [
  'deviations:edit',
  'deviations:approve',
  'capa:create',
  'capa:edit',
  'capa:approve',
  // CHG-2 / CHG-4: assessors and task owners.
  'change_control:create',
  'change_control:edit',
  'change_control:review',
];
// CHG-1: linking equipment / rooms / lots to a change request.
const LINKING_PERMISSIONS: PermissionKey[] = ['change_control:create', 'change_control:edit'];

// DEV-1 / DEV-3 / CAPA-1 / CAPA-2: picker data for the quality forms. Every signed-in user can
// report a deviation (DEV-1), so departments are open to all; the active-user directory is only
// returned to people who assign work. Read-only — nothing here changes a regulated record.
@Controller('quality/lookups')
export class QualityLookupController {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Department.name) private readonly departmentModel: Model<DepartmentDocument>,
    @InjectModel(Role.name) private readonly roleModel: Model<RoleDocument>,
    private readonly documentDirectory: DocumentDirectoryService,
    private readonly qrService: QrService,
  ) {}

  // CHG-1: equipment / rooms / lots from the PLT-7 registry, for people raising or editing changes.
  @Get('entities')
  async entities(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(searchQualityEntitiesQuerySchema)) query: SearchQualityEntitiesQuery,
  ): Promise<{ data: QualityEntityOptionData[] }> {
    if (!LINKING_PERMISSIONS.some((permission) => user.permissions.includes(permission))) throw forbidden('You do not have permission to link records.');
    const codes = await this.qrService.searchEntities(tenantId, query.entityType, query.search);
    return { data: codes.map((code) => ({ entityType: code.entityType, entityId: code.entityId, entityCode: code.entityCode, entityName: code.entityName })) };
  }

  // DEV-1 / CHG-1 / CAPA-6: current (Effective) document versions to link — for people who can
  // already see documents.
  @RequirePermission(PermissionModule.DOCUMENTS, PermissionAction.VIEW)
  @Get('document-versions')
  async documentVersions(
    @CurrentTenant() tenantId: string,
    @Query('search') search?: string,
    @Query('documentId') documentId?: string,
  ): Promise<{ data: QualityDocumentVersionData[] }> {
    // CAPA-7: every version of one document (to link the revision that implements an action).
    if (typeof documentId === 'string' && documentId) {
      return { data: (await this.documentDirectory.findForDocument(tenantId, documentId)).map(toDocumentVersionData) };
    }
    return { data: await this.documentDirectory.searchEffective(tenantId, typeof search === 'string' ? search.slice(0, 100) : undefined) };
  }

  @Get()
  async lookups(@CurrentTenant() tenantId: string, @CurrentUser() user: AuthenticatedUser): Promise<{ data: QualityLookupsData }> {
    const canAssign = ASSIGNING_PERMISSIONS.some((permission) => user.permissions.includes(permission));
    const [departments, users] = await Promise.all([
      this.departmentModel.find({ tenantId }).sort({ name: 1 }),
      canAssign ? this.userModel.find({ tenantId, isActive: true }).sort({ fullName: 1 }) : Promise.resolve([]),
    ]);
    const roles = canAssign ? await this.roleModel.find({ tenantId }).sort({ name: 1 }) : [];
    return {
      data: {
        departments: departments.map((department) => ({ id: department._id.toString(), name: department.name, code: department.code })),
        users: users.map((entry) => ({ id: entry._id.toString(), fullName: entry.fullName })),
        roles: roles.map((role) => ({ id: role._id.toString(), name: role.name })),
      },
    };
  }
}
