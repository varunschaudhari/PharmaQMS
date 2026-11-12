import { Controller, Get, Param } from '@nestjs/common';
import { PermissionAction, PermissionModule } from '@pharmaqms/shared';
import { CurrentTenant } from '../../common/decorators/current-tenant.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { EquipmentUtilizationService } from './equipment-utilization.service';

// EQP-12 (SPEC.md §7.3): usage-based utilization analytics — a read-only report, equipment:view
// gated same as every other equipment report (history/due lists). No signature, nothing audited:
// this derives entirely from EQP-6's own already-audited logbook entries.
@Controller('equipment')
export class EquipmentUtilizationController {
  constructor(private readonly utilizationService: EquipmentUtilizationService) {}

  // Registered ahead of `:id/utilization` below is unnecessary here (different literal first
  // segment — 'utilization' vs an id — so there's no route-ordering ambiguity), but kept in this
  // order to read top-down as "the cross-equipment report, then the single-equipment one".
  @RequirePermission(PermissionModule.EQUIPMENT, PermissionAction.VIEW)
  @Get('utilization')
  async listAll(@CurrentTenant() tenantId: string) {
    const data = await this.utilizationService.listAll(tenantId);
    return { data };
  }

  @RequirePermission(PermissionModule.EQUIPMENT, PermissionAction.VIEW)
  @Get(':id/utilization')
  async get(@CurrentTenant() tenantId: string, @Param('id') id: string) {
    const data = await this.utilizationService.getForEquipment(tenantId, id);
    return { data };
  }
}
