import { Module, OnModuleInit } from '@nestjs/common';
import { AuditAccessRegistry } from '../../platform/audit/audit-access.registry';
import { MongooseModule } from '@nestjs/mongoose';
import { PdfModule } from '../../common/pdf/pdf.module';
import { StorageModule } from '../../common/storage/storage.module';
import { AuditModule } from '../../platform/audit/audit.module';
import { User, UserSchema } from '../../platform/auth/schemas/user.schema';
import { EsignModule } from '../../platform/esign/esign.module';
import { DueDateScannerRegistry } from '../../platform/notifications/due-date/due-date-scanner.registry';
import { ONCE_A_DAY_MINUTES, ScheduledTaskRegistry } from '../../platform/notifications/scheduled/scheduled-task.registry';
import { NumberingModule } from '../../platform/numbering/numbering.module';
import { QrModule } from '../../platform/qr/qr.module';
import { Department, DepartmentSchema } from '../../platform/tenant/schemas/department.schema';
import { Tenant, TenantSchema } from '../../platform/tenant/schemas/tenant.schema';
import { WorkflowEntityLabelRegistry } from '../../platform/workflow/workflow-entity-label.registry';
import { WorkflowExcludedApproversRegistry } from '../../platform/workflow/workflow-excluded-approvers.registry';
import { WorkflowRecordBindingRegistry } from '../../platform/workflow/workflow-record-binding.registry';
import { WorkflowModule } from '../../platform/workflow/workflow.module';
import { CapaController } from './capa.controller';
import { CapaOverdueScanner } from './capa-overdue.scanner';
import { CapaService } from './capa.service';
import { DeviationOverdueScanner } from './deviation-overdue.scanner';
import { DeviationService } from './deviation.service';
import { DeviationsController } from './deviations.controller';
import { QualityLookupController } from './quality-lookup.controller';
import { QualityReportService } from './quality-report.service';
import { CAPA_ENTITY_TYPE, CHANGE_REQUEST_ENTITY_TYPE, DEVIATION_ENTITY_TYPE } from './quality-entity-types';
import { QualityWorkflowLabels } from './quality-workflow-labels';
import { QualityWorkflowOriginators } from './quality-workflow-originators';
import { CapaWorkflowBinding, ChangeRequestWorkflowBinding, DeviationWorkflowBinding } from './quality-workflow.bindings';
import { ChangeRequestService } from './change-request.service';
import { ChangeRequestsController } from './change-requests.controller';
import { ChangeTaskScanner } from './change-task.scanner';
import { DocumentDirectoryService } from './mirrors/document-directory.service';
import { QualificationMirror, QualificationMirrorSchema } from './mirrors/qualification-mirror.schema';
import { RecordDirectoryService } from './mirrors/record-directory.service';
import { TrainingAssignmentMirror, TrainingAssignmentMirrorSchema } from './mirrors/training-assignment-mirror.schema';
import { ChangeRequest, ChangeRequestSchema } from './schemas/change-request.schema';
import { Role, RoleSchema } from '../../platform/auth/schemas/role.schema';
import { DocumentVersionMirror, DocumentVersionMirrorSchema } from './mirrors/document-version-mirror.schema';
import { Capa, CapaSchema } from './schemas/capa.schema';
import { Deviation, DeviationSchema } from './schemas/deviation.schema';

// Quality module — DEV (SPEC.md §7.5), CAPA (§7.6) and CHG (§7.7). One business module because DEV-5 links
// deviations and CAPAs directly. Depends only on platform services; links to equipment, rooms
// and lots are resolved through the PLT-7 QR registry, never by reading another module.
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Deviation.name, schema: DeviationSchema },
      { name: Capa.name, schema: CapaSchema },
      { name: Department.name, schema: DepartmentSchema },
      { name: Tenant.name, schema: TenantSchema },
      { name: User.name, schema: UserSchema },
      { name: DocumentVersionMirror.name, schema: DocumentVersionMirrorSchema },
      { name: ChangeRequest.name, schema: ChangeRequestSchema },
      { name: TrainingAssignmentMirror.name, schema: TrainingAssignmentMirrorSchema },
      { name: QualificationMirror.name, schema: QualificationMirrorSchema },
      // CAPA-6: retraining by role.
      { name: Role.name, schema: RoleSchema },
    ]),
    AuditModule,
    EsignModule,
    NumberingModule,
    QrModule,
    WorkflowModule,
    StorageModule,
    PdfModule,
  ],
  controllers: [DeviationsController, CapaController, ChangeRequestsController, QualityLookupController],
  providers: [DocumentDirectoryService, RecordDirectoryService, ChangeRequestService, ChangeTaskScanner, DeviationService, CapaService, QualityReportService, DeviationWorkflowBinding, CapaWorkflowBinding, ChangeRequestWorkflowBinding, QualityWorkflowLabels, QualityWorkflowOriginators, DeviationOverdueScanner, CapaOverdueScanner],
  exports: [DeviationService, CapaService, ChangeRequestService, DocumentDirectoryService, RecordDirectoryService],
})
export class QualityModule implements OnModuleInit {
  constructor(
    private readonly auditAccess: AuditAccessRegistry,
    // PLT-6 NotificationsModule is global — injectable without importing the dynamic module.
    private readonly scannerRegistry: DueDateScannerRegistry,
    private readonly deviationScanner: DeviationOverdueScanner,
    private readonly capaScanner: CapaOverdueScanner,
    private readonly changeTaskScanner: ChangeTaskScanner,
    private readonly labelRegistry: WorkflowEntityLabelRegistry,
    private readonly workflowLabels: QualityWorkflowLabels,
    private readonly excludedApprovers: WorkflowExcludedApproversRegistry,
    private readonly originators: QualityWorkflowOriginators,
    private readonly recordBindings: WorkflowRecordBindingRegistry,
    private readonly deviationBinding: DeviationWorkflowBinding,
    private readonly capaBinding: CapaWorkflowBinding,
    private readonly changeRequestBinding: ChangeRequestWorkflowBinding,
    private readonly scheduledTasks: ScheduledTaskRegistry,
    private readonly changeService: ChangeRequestService,
    private readonly capaService: CapaService,
  ) {}

  // DEV-7 / CAPA-5: register the overdue scanners into the PLT-6 daily-scan framework.
  onModuleInit(): void {
    // PLT-2: each quality record's audit trail is readable by those who can view that kind of record.
    this.auditAccess.register('Deviation', 'deviations:view');
    this.auditAccess.register('Capa', 'capa:view');
    this.auditAccess.register('ChangeRequest', 'change_control:view');
    this.scannerRegistry.register(this.deviationScanner);
    this.scannerRegistry.register(this.capaScanner);
    this.scannerRegistry.register(this.changeTaskScanner);
    // PLT-4: approvers see which deviation / CAPA / change request a pending approval is for.
    this.labelRegistry.register(DEVIATION_ENTITY_TYPE, (tenantId, ids) => this.workflowLabels.deviationLabels(tenantId, ids));
    this.labelRegistry.register(CAPA_ENTITY_TYPE, (tenantId, ids) => this.workflowLabels.capaLabels(tenantId, ids));
    this.labelRegistry.register(CHANGE_REQUEST_ENTITY_TYPE, (tenantId, ids) => this.workflowLabels.changeRequestLabels(tenantId, ids));
    // PLT-4 segregation of duties: a record's originator never approves it (see QualityWorkflowOriginators).
    this.excludedApprovers.register(DEVIATION_ENTITY_TYPE, (tenantId, id) => this.originators.deviationInvestigator(tenantId, id));
    this.excludedApprovers.register(CAPA_ENTITY_TYPE, (tenantId, id) => this.originators.capaOwner(tenantId, id));
    this.excludedApprovers.register(CHANGE_REQUEST_ENTITY_TYPE, (tenantId, id) => this.originators.changeInitiator(tenantId, id));
    // DEV-6 / CAPA-3 / CHG-3: approve/reject steps move the record inside the same request, and
    // approvers sign a server-built snapshot (replaces the fire-and-forget event listener).
    this.recordBindings.register(DEVIATION_ENTITY_TYPE, this.deviationBinding);
    this.recordBindings.register(CAPA_ENTITY_TYPE, this.capaBinding);
    this.recordBindings.register(CHANGE_REQUEST_ENTITY_TYPE, this.changeRequestBinding);
    // PLT-6 repair: re-send change requests to Documents' local copy (CHG-6) and open CAPA
    // retraining requests to Training (CAPA-6), in case an update was lost.
    this.scheduledTasks.register({
      key: 'quality.republish-change-requests',
      intervalMinutes: ONCE_A_DAY_MINUTES,
      runForTenant: async (tenantId) => {
        await this.changeService.republishChangeRequests(tenantId);
      },
    });
    this.scheduledTasks.register({
      key: 'quality.republish-retraining-requests',
      intervalMinutes: ONCE_A_DAY_MINUTES,
      runForTenant: async (tenantId) => {
        await this.capaService.republishRetrainingRequests(tenantId);
      },
    });
  }
}
