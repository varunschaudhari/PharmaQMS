import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD, APP_PIPE } from '@nestjs/core';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { MongooseModule } from '@nestjs/mongoose';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { SessionActivityGuard } from './common/guards/session-activity.guard';
import { TestRecordModule } from './demo/test-record/test-record.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { ObjectIdParamsGuard } from './common/guards/object-id-params.guard';
import { Utf8FileNamesPipe } from './common/pipes/utf8-file-names.pipe';
import { DatabaseReadinessService, usesRestrictedDatabaseAccount } from './common/database/database-readiness.service';
import { PermissionsGuard } from './common/guards/permissions.guard';
import { TenantGuard } from './common/guards/tenant.guard';
import { authConfig } from './platform/auth/config/auth.config';
import { AuthModule } from './platform/auth/auth.module';
import { AuditModule } from './platform/audit/audit.module';
import { esignConfig } from './platform/esign/config/esign.config';
import { EsignModule } from './platform/esign/esign.module';
import { notificationsConfig } from './platform/notifications/config/notifications.config';
import { NotificationsModule } from './platform/notifications/notifications.module';
import { NumberingModule } from './platform/numbering/numbering.module';
import { qrConfig } from './platform/qr/config/qr.config';
import { QrModule } from './platform/qr/qr.module';
import { TenantModule } from './platform/tenant/tenant.module';
import { WorkflowModule } from './platform/workflow/workflow.module';
import { TrainingModule } from './modules/training/training.module';
import { EquipmentModule } from './modules/equipment/equipment.module';
import { RoomsModule } from './modules/rooms/room.module';
import { MaterialsModule } from './modules/materials/material-lot.module';
import { QualityModule } from './modules/quality/quality.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
      load: [authConfig, esignConfig, notificationsConfig, qrConfig],
    }),
    // PLT-4: WorkflowService emits 'workflow.step-changed' on every step change;
    // PLT-6's WorkflowNotificationListener subscribes.
    EventEmitterModule.forRoot(),
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        uri: configService.get<string>('MONGODB_URI', 'mongodb://localhost:27017/pharmaqms'),
        // SPEC §5.1: the restricted account (staging, production) cannot create collections or
        // indexes — the db-indexes step does, as the database administrator, before the release
        // starts; DatabaseReadinessService checks it did.
        autoCreate: !usesRestrictedDatabaseAccount(),
        autoIndex: !usesRestrictedDatabaseAccount(),
      }),
    }),
    AuthModule,
    AuditModule,
    EsignModule,
    NumberingModule,
    TenantModule,
    WorkflowModule,
    NotificationsModule.forRoot(),
    QrModule,
    // Phase 0 gate demo (SPEC.md §8) — throwaway; remove once DOC/TRN/EQP cover the same
    // integrations.
    TestRecordModule,
    // Phase 1 business modules (gate passed — see validation-pack/docs/phase0-demo.md).
    DocumentsModule,
    TrainingModule,
    EquipmentModule,
    RoomsModule,
    MaterialsModule,
    QualityModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    DatabaseReadinessService,
    // Global guard order matters: authenticate -> establish tenant context -> check permission.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    // PLT-1 (SPEC §5.3/§7.3): server-side idle logout / lock, right after authentication.
    { provide: APP_GUARD, useClass: SessionActivityGuard },
    { provide: APP_GUARD, useClass: TenantGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    // Iron Rule 7: malformed record ids in the URL are a 404, never a Mongoose CastError (500).
    { provide: APP_GUARD, useClass: ObjectIdParamsGuard },
    // SPEC §5.4 (ALCOA+ original/accurate): uploaded file names keep their real UTF-8 spelling.
    { provide: APP_PIPE, useClass: Utf8FileNamesPipe },
  ],
})
export class AppModule {}
