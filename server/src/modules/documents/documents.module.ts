import { ChangeRequestDirectoryService } from './change-request-directory.service';
import { AuditAccessRegistry } from '../../platform/audit/audit-access.registry';
import { ChangeRequestMirror, ChangeRequestMirrorSchema } from './schemas/change-request-mirror.schema';
import { Module, OnModuleInit } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PdfModule } from '../../common/pdf/pdf.module';
import { StorageModule } from '../../common/storage/storage.module';
import { AuditModule } from '../../platform/audit/audit.module';
import { EsignModule } from '../../platform/esign/esign.module';
import { DueDateScannerRegistry } from '../../platform/notifications/due-date/due-date-scanner.registry';
import { ONCE_A_DAY_MINUTES, ScheduledTaskRegistry } from '../../platform/notifications/scheduled/scheduled-task.registry';
import { NumberingModule } from '../../platform/numbering/numbering.module';
import { QrModule } from '../../platform/qr/qr.module';
import { Department, DepartmentSchema } from '../../platform/tenant/schemas/department.schema';
import { Tenant, TenantSchema } from '../../platform/tenant/schemas/tenant.schema';
import { WorkflowEntityLabelRegistry } from '../../platform/workflow/workflow-entity-label.registry';
import { WorkflowRecordBindingRegistry } from '../../platform/workflow/workflow-record-binding.registry';
import { WorkflowExcludedApproversRegistry } from '../../platform/workflow/workflow-excluded-approvers.registry';
import { WorkflowModule } from '../../platform/workflow/workflow.module';
import { ControlledCopyService } from './controlled-copy.service';
import { DocCheckController } from './doc-check.controller';
import { DocumentReviewScanner } from './document-review.scanner';
import { DOCUMENT_VERSION_ENTITY_TYPE } from './document-entity-types';
import { DocumentWorkflowLabels } from './document-workflow-labels';
import { DocumentVersionWorkflowBinding } from './document-workflow.binding';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';
import { DocumentEntity, DocumentEntitySchema } from './schemas/document.schema';
import { DocumentVersion, DocumentVersionSchema } from './schemas/document-version.schema';

// DOC module (SPEC.md §7.1) — Phase 0 gate passed 2026-07-11 (validation-pack/docs/phase0-demo.md),
// so business modules may now exist. Depends only on platform services, never on other modules.
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: DocumentEntity.name, schema: DocumentEntitySchema },
      { name: DocumentVersion.name, schema: DocumentVersionSchema },
      // Department re-registered for the numbering department token; Mongoose dedupes.
      { name: Department.name, schema: DepartmentSchema },
      // Iron Rule 6: controlled copies print dates in the tenant's timezone.
      { name: Tenant.name, schema: TenantSchema },
      // CHG-6: local mirror of change requests (from the Quality module events).
      { name: ChangeRequestMirror.name, schema: ChangeRequestMirrorSchema },
    ]),
    NumberingModule,
    AuditModule,
    StorageModule,
    // DOC-3: version approval runs through PLT-4; DOC-7/DOC-6 sign through PLT-3.
    WorkflowModule,
    EsignModule,
    // DOC-4/DOC-5: controlled-copy QR identity + PDF stamping/cover sheets.
    QrModule,
    PdfModule,
  ],
  controllers: [DocumentsController, DocCheckController],
  providers: [ChangeRequestDirectoryService, DocumentsService, DocumentVersionWorkflowBinding, DocumentReviewScanner, ControlledCopyService, DocumentWorkflowLabels],
  exports: [DocumentsService, ControlledCopyService],
})
export class DocumentsModule implements OnModuleInit {
  constructor(
    private readonly auditAccess: AuditAccessRegistry,
    // PLT-6 NotificationsModule is global — the registry is injectable without re-importing
    // the dynamic module (which would re-register BullMQ).
    private readonly scannerRegistry: DueDateScannerRegistry,
    private readonly reviewScanner: DocumentReviewScanner,
    private readonly labelRegistry: WorkflowEntityLabelRegistry,
    private readonly workflowLabels: DocumentWorkflowLabels,
    private readonly recordBindings: WorkflowRecordBindingRegistry,
    private readonly versionWorkflowBinding: DocumentVersionWorkflowBinding,
    private readonly scheduledTasks: ScheduledTaskRegistry,
    private readonly documentsService: DocumentsService,
    private readonly excludedApprovers: WorkflowExcludedApproversRegistry,
  ) {}

  // DOC-6: register the periodic-review scanner into the PLT-6 daily-scan framework.
  onModuleInit(): void {
    // PLT-2: a document's audit trail is readable by those who can view documents.
    this.auditAccess.register('Document', 'documents:view');
    this.auditAccess.register('DocumentVersion', 'documents:view');
    this.scannerRegistry.register(this.reviewScanner);
    // PLT-4: approvers see which document version a pending approval is for.
    this.labelRegistry.register(DOCUMENT_VERSION_ENTITY_TYPE, (tenantId, ids) => this.workflowLabels.versionLabels(tenantId, ids));
    // DOC-3: approve/reject steps move the version's lifecycle state inside the same request.
    this.recordBindings.register(DOCUMENT_VERSION_ENTITY_TYPE, this.versionWorkflowBinding);
    // PLT-4 segregation of duties: a version's author and submitter never approve it.
    this.excludedApprovers.register(DOCUMENT_VERSION_ENTITY_TYPE, (tenantId, versionId, submittedByUserId) =>
      this.versionWorkflowBinding.excludedApprovers(tenantId, versionId, submittedByUserId),
    );
    // DOC-2: Approved versions become Effective on their effective date (checked every few minutes).
    this.scheduledTasks.register({
      key: 'documents.effective-date-release',
      run: async (now) => {
        await this.documentsService.releaseDueVersions(now);
      },
    });
    // PLT-6 repair: re-send documents' data to the modules that keep local copies (TRN-1/TRN-3
    // training targets, Quality's document-version mirror), in case an update was lost.
    this.scheduledTasks.register({
      key: 'documents.republish-for-mirrors',
      intervalMinutes: ONCE_A_DAY_MINUTES,
      runForTenant: async (tenantId) => {
        await this.documentsService.republishForMirrors(tenantId);
      },
    });
  }
}
