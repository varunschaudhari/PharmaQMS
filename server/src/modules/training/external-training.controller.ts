import { Body, Controller, Get, HttpStatus, Param, Post, Res, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { ErrorCode, PermissionAction, PermissionModule, type AuthenticatedUser } from '@pharmaqms/shared';
import type { Response } from 'express';
import { CurrentTenant } from '../../common/decorators/current-tenant.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { AppException } from '../../common/exceptions/app.exception';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { createExternalTrainingRecordRequestSchema, type CreateExternalTrainingRecordRequest } from './dto/training.dto';
import { ExternalTrainingService, type UploadedCertificateFile } from './external-training.service';
import { contentDisposition } from '../../common/http/content-disposition';

const TRAINING_VIEW_PERMISSION = `${PermissionModule.TRAINING}:${PermissionAction.VIEW}`;

// TRN-7: classroom/external training records. Recording is a plain training:edit-gated manual
// entry (SPEC's one-line requirement never mentions an e-signature, same reading applied to
// EQP-8's qualification recording); viewing follows TRN-4's existing "own record, or training:view
// for someone else's" pattern.
@Controller('training')
export class ExternalTrainingController {
  constructor(private readonly externalTrainingService: ExternalTrainingService) {}

  @RequirePermission(PermissionModule.TRAINING, PermissionAction.EDIT)
  @UseInterceptors(FileFieldsInterceptor([{ name: 'certificate', maxCount: 1 }]))
  @Post('employees/:userId/external-records')
  async record(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('userId') userId: string,
    @Body(new ZodValidationPipe(createExternalTrainingRecordRequestSchema)) dto: CreateExternalTrainingRecordRequest,
    @UploadedFiles() files: { certificate?: UploadedCertificateFile[] },
  ) {
    const data = await this.externalTrainingService.recordExternalTraining(
      tenantId,
      userId,
      { userId: user.userId, fullName: user.fullName },
      dto,
      files.certificate?.[0] as UploadedCertificateFile,
    );
    return { data };
  }

  @Get('employees/:userId/external-records')
  async list(@CurrentTenant() tenantId: string, @CurrentUser() user: AuthenticatedUser, @Param('userId') userId: string) {
    this.assertCanViewRecord(user, userId);
    const data = await this.externalTrainingService.listForUser(tenantId, userId);
    return { data };
  }

  @Get('employees/:userId/external-records/:recordId/certificate')
  async certificate(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('userId') userId: string,
    @Param('recordId') recordId: string,
    @Res() res: Response,
  ): Promise<void> {
    this.assertCanViewRecord(user, userId);
    const file = await this.externalTrainingService.getCertificate(tenantId, userId, recordId);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', contentDisposition('inline', file.fileName));
    res.send(file.buffer);
  }

  private assertCanViewRecord(user: AuthenticatedUser, targetUserId: string): void {
    if (user.userId === targetUserId) {
      return;
    }
    if (!user.permissions.includes(TRAINING_VIEW_PERMISSION)) {
      throw new AppException(ErrorCode.PERMISSION_DENIED, 'You do not have permission to view this training record.', HttpStatus.FORBIDDEN);
    }
  }
}
