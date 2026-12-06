// Phase 2 (SPEC.md §7.5–7.7) one-time data migration. Safe to re-run (both steps are idempotent).
//
// 1. PLT-1 / PLT-8: existing roles hold none of the new permission modules. Roles that can
//    administer roles (admin:edit) receive every action on them — no other role changes; tenant
//    administrators then grant the rest deliberately on the Roles page. Each role change is
//    audited (no human actor, release reason). New tenants are unaffected: their first admin role
//    is provisioned with every permission.
// 2. DEV-1 / CHG-1 / CHG-5: back-fills the Quality module's local mirror of document versions from
//    the Documents module, so versions created before this release can be linked.
//
// Usage: `npm run migrate:phase2 -w server`. Requires Mongo running (docker compose up -d).
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { getModelToken } from '@nestjs/mongoose';
import { PermissionModule } from '@pharmaqms/shared';
import type { Model } from 'mongoose';
import { AppModule } from '../app.module';
import { DocumentsService } from '../modules/documents/documents.service';
import { DocumentDirectoryService } from '../modules/quality/mirrors/document-directory.service';
import { AuditService } from '../platform/audit/audit.service';
import { Role, RoleDocument } from '../platform/auth/schemas/role.schema';
import { grantModulesToAdminRoles } from '../platform/tenant/module-grant.util';
import { Tenant, TenantDocument } from '../platform/tenant/schemas/tenant.schema';

// Permission modules introduced by Phase 2.
const PHASE2_PERMISSION_MODULES: PermissionModule[] = [PermissionModule.DEVIATIONS, PermissionModule.CAPA, PermissionModule.CHANGE_CONTROL];
const GRANT_REASON = 'Phase 2 release: new permission modules (Deviations, CAPA, Change Control) granted to roles that administer roles (admin:edit).';

async function migrate(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const tenantModel = app.get<Model<TenantDocument>>(getModelToken(Tenant.name));
    const roleModel = app.get<Model<RoleDocument>>(getModelToken(Role.name));
    const auditService = app.get(AuditService);
    const documentsService = app.get(DocumentsService);
    const documentDirectory = app.get(DocumentDirectoryService);

    for (const tenant of await tenantModel.find()) {
      const tenantId = tenant._id.toString();
      const granted = await grantModulesToAdminRoles(roleModel, auditService, tenantId, PHASE2_PERMISSION_MODULES, GRANT_REASON);
      for (const result of granted) {
        console.log(`✓ ${tenant.name}: role "${result.roleName}" granted ${result.added.length} permissions`);
      }

      const events = await documentsService.buildVersionEvents(tenantId);
      for (const event of events) await documentDirectory.apply(event);
      console.log(`✓ ${tenant.name}: ${events.length} document versions mirrored`);
    }
  } finally {
    await app.close();
  }
}

migrate().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
