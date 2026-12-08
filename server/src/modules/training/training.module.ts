import { Module, OnModuleInit } from '@nestjs/common';
import { AuditAccessRegistry } from '../../platform/audit/audit-access.registry';
import { MongooseModule } from '@nestjs/mongoose';
import { PdfModule } from '../../common/pdf/pdf.module';
import { StorageModule } from '../../common/storage/storage.module';
import { AuditModule } from '../../platform/audit/audit.module';
import { User, UserSchema } from '../../platform/auth/schemas/user.schema';
import { EsignModule } from '../../platform/esign/esign.module';
import { NumberingModule } from '../../platform/numbering/numbering.module';
import { DueDateScannerRegistry } from '../../platform/notifications/due-date/due-date-scanner.registry';
import { ONCE_A_DAY_MINUTES, ScheduledTaskRegistry } from '../../platform/notifications/scheduled/scheduled-task.registry';
import { QrModule } from '../../platform/qr/qr.module';
import { Department, DepartmentSchema } from '../../platform/tenant/schemas/department.schema';
import { Tenant, TenantSchema } from '../../platform/tenant/schemas/tenant.schema';
import {
  DocumentTrainingTarget,
  DocumentTrainingTargetSchema,
} from './schemas/document-training-target.schema';
import { ExternalTrainingRecord, ExternalTrainingRecordSchema } from './schemas/external-training-record.schema';
import { TrainingAssessmentAttempt, TrainingAssessmentAttemptSchema } from './schemas/training-assessment-attempt.schema';
import { TrainingAssessment, TrainingAssessmentSchema } from './schemas/training-assessment.schema';
import { TrainingAssignment, TrainingAssignmentSchema } from './schemas/training-assignment.schema';
import { TrainingSession, TrainingSessionSchema } from './schemas/training-session.schema';
import { TrainingSessionAttendance, TrainingSessionAttendanceSchema } from './schemas/training-session-attendance.schema';
import { ExternalTrainingController } from './external-training.controller';
import { ExternalTrainingService } from './external-training.service';
import { TrainingAssessmentController } from './training-assessment.controller';
import { TrainingAssessmentService } from './training-assessment.service';
import { TrainingController } from './training.controller';
import { TrainingOverdueScanner } from './training-overdue.scanner';
import { TrainingService } from './training.service';
import { TrainingSessionController } from './training-session.controller';
import { TrainingSessionService } from './training-session.service';
import { TrainingSyncListener } from './training-sync.listener';

// TRN module (SPEC.md §7.2) — depends only on platform services (User/Tenant/Department
// re-registered per the established cross-module convention) plus the event contracts DOC-9/
// PLT-8 broadcast; never imports the Documents module directly (CLAUDE.md). TRN-6's
// TrainingAssessmentService is a sub-concern of this SAME module (not a separate top-level
// business module), so TrainingService may depend on it directly — see that service's header
// comment for how the circular-DI risk is avoided (model-only injection, same EQP/QRX precedent).
// TRN-7's ExternalTrainingService is also a same-module sub-concern, but — unlike
// TrainingAssessmentService — has no document/version linkage at all and no dependency on
// TrainingService, so it needs only its own model + User (StorageModule imported for its
// certificate uploads, the one new infra dependency this module didn't already need).
// TRN-8's TrainingSessionService is likewise independent of TrainingService (no document/version
// linkage), but — unlike ExternalTrainingService — its sessions are PLT-5 numbered and PLT-7
// QR-minted (same "master entity, scannable from birth" precedent as Room/Equipment), hence the
// NumberingModule/QrModule imports.
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: TrainingAssignment.name, schema: TrainingAssignmentSchema },
      { name: DocumentTrainingTarget.name, schema: DocumentTrainingTargetSchema },
      { name: TrainingAssessment.name, schema: TrainingAssessmentSchema },
      { name: TrainingAssessmentAttempt.name, schema: TrainingAssessmentAttemptSchema },
      { name: ExternalTrainingRecord.name, schema: ExternalTrainingRecordSchema },
      { name: TrainingSession.name, schema: TrainingSessionSchema },
      { name: TrainingSessionAttendance.name, schema: TrainingSessionAttendanceSchema },
      { name: User.name, schema: UserSchema },
      { name: Tenant.name, schema: TenantSchema },
      { name: Department.name, schema: DepartmentSchema },
    ]),
    AuditModule,
    EsignModule,
    PdfModule,
    StorageModule,
    NumberingModule,
    QrModule,
  ],
  controllers: [TrainingController, TrainingAssessmentController, ExternalTrainingController, TrainingSessionController],
  providers: [
    TrainingService,
    TrainingAssessmentService,
    ExternalTrainingService,
    TrainingSessionService,
    TrainingSyncListener,
    TrainingOverdueScanner,
  ],
  exports: [TrainingService, TrainingAssessmentService, ExternalTrainingService, TrainingSessionService],
})
export class TrainingModule implements OnModuleInit {
  constructor(
    private readonly auditAccess: AuditAccessRegistry,
    // PLT-6 NotificationsModule is global — injectable without importing the dynamic module.
    private readonly scannerRegistry: DueDateScannerRegistry,
    private readonly overdueScanner: TrainingOverdueScanner,
    private readonly scheduledTasks: ScheduledTaskRegistry,
    private readonly trainingService: TrainingService,
  ) {}

  // TRN-5: register the overdue-training scanner into the PLT-6 daily-scan framework.
  onModuleInit(): void {
    // PLT-2: training audit trails are readable by those who can view training.
    for (const entityType of ['TrainingAssignment', 'TrainingAssessment', 'TrainingSession', 'ExternalTrainingRecord']) {
      this.auditAccess.register(entityType, 'training:view');
    }
    this.scannerRegistry.register(this.overdueScanner);
    // PLT-6 repair: re-send training assignments to Quality's local copy (CAPA-6, CHG-7).
    this.scheduledTasks.register({
      key: 'training.republish-assignments',
      intervalMinutes: ONCE_A_DAY_MINUTES,
      runForTenant: async (tenantId) => {
        await this.trainingService.republishAssignments(tenantId);
      },
    });
    // TRN-1/TRN-5: close pending training nobody needs any more — this is how a deactivated
    // employee's open training leaves the overdue list (the other causes are handled as they happen).
    this.scheduledTasks.register({
      key: 'training.close-not-required',
      intervalMinutes: ONCE_A_DAY_MINUTES,
      runForTenant: async (tenantId) => {
        await this.trainingService.closeNoLongerRequired(tenantId);
      },
    });
  }
}
