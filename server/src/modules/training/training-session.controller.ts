import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { PermissionAction, PermissionModule, type AuthenticatedUser } from '@pharmaqms/shared';
import { CurrentTenant } from '../../common/decorators/current-tenant.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import {
  createTrainingSessionRequestSchema,
  listTrainingSessionsQuerySchema,
  type CreateTrainingSessionRequest,
  type ListTrainingSessionsQuery,
} from './dto/training.dto';
import { TrainingSessionService } from './training-session.service';

// TRN-8: trainer-led sessions + QR attendance capture. Scheduling/viewing the roster follow the
// same training:create/training:view tiers Room/Equipment/MaterialLot use for their own master
// entities; marking attendance needs only authentication — the scan itself is the access gate.
@Controller('training')
export class TrainingSessionController {
  constructor(private readonly sessionService: TrainingSessionService) {}

  @RequirePermission(PermissionModule.TRAINING, PermissionAction.CREATE)
  @Post('sessions')
  async create(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(createTrainingSessionRequestSchema)) dto: CreateTrainingSessionRequest,
  ) {
    const data = await this.sessionService.create(tenantId, { userId: user.userId, fullName: user.fullName }, dto);
    return { data };
  }

  @RequirePermission(PermissionModule.TRAINING, PermissionAction.VIEW)
  @Get('sessions')
  async list(@CurrentTenant() tenantId: string, @Query(new ZodValidationPipe(listTrainingSessionsQuerySchema)) query: ListTrainingSessionsQuery) {
    const { items, total } = await this.sessionService.list(tenantId, query);
    return { data: items, meta: { page: query.page, limit: query.limit, total } };
  }

  @RequirePermission(PermissionModule.TRAINING, PermissionAction.VIEW)
  @Get('sessions/:id')
  async get(@CurrentTenant() tenantId: string, @Param('id') id: string) {
    const data = await this.sessionService.get(tenantId, id);
    return { data };
  }

  @RequirePermission(PermissionModule.TRAINING, PermissionAction.VIEW)
  @Get('sessions/:id/attendees')
  async attendees(@CurrentTenant() tenantId: string, @Param('id') id: string) {
    const data = await this.sessionService.listAttendees(tenantId, id);
    return { data };
  }

  // TRN-8: reached by the mobile scan flow — any authenticated tenant user.
  @Get('sessions/:id/scan-view')
  async scanView(@CurrentTenant() tenantId: string, @CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    const data = await this.sessionService.getScanView(tenantId, id, user.userId);
    return { data };
  }

  @Post('sessions/:id/attendance')
  async markAttendance(@CurrentTenant() tenantId: string, @CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    const data = await this.sessionService.markAttendance(tenantId, id, { userId: user.userId, fullName: user.fullName });
    return { data };
  }
}
