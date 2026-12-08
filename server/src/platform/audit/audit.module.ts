import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditTrailInterceptor } from '../../common/interceptors/audit-trail.interceptor';
import { PdfModule } from '../../common/pdf/pdf.module';
import { Tenant, TenantSchema } from '../tenant/schemas/tenant.schema';
import { AuditAccessRegistry } from './audit-access.registry';
import { AuditExportService } from './audit-export.service';
import { AuditController } from './audit.controller';
import { AuditService } from './audit.service';
import { AuditEvent, AuditEventSchema } from './schemas/audit-event.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: AuditEvent.name, schema: AuditEventSchema },
      // PLT-2 PDF export: dates are rendered in the tenant's timezone (Iron Rule 6).
      { name: Tenant.name, schema: TenantSchema },
    ]),
    PdfModule,
  ],
  controllers: [AuditController],
  providers: [AuditService, AuditExportService, AuditAccessRegistry, { provide: APP_INTERCEPTOR, useClass: AuditTrailInterceptor }],
  exports: [AuditService, AuditAccessRegistry],
})
export class AuditModule {}
