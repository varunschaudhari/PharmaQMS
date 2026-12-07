import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { formatVersionLabel } from '@pharmaqms/shared';
import { Model, Types } from 'mongoose';
import { DocumentEntity, DocumentEntityDocument } from './schemas/document.schema';
import { DocumentVersion, DocumentVersionDocument } from './schemas/document-version.schema';

// PLT-4 / DOC-3: how a document version awaiting approval is named in an approver's task list,
// e.g. "SOP-QA-001 v1.0 — Gowning Procedure". Registered into the platform
// WorkflowEntityLabelRegistry by DocumentsModule. Read-only; every query is tenant-scoped.
@Injectable()
export class DocumentWorkflowLabels {
  constructor(
    @InjectModel(DocumentEntity.name) private readonly documentModel: Model<DocumentEntityDocument>,
    @InjectModel(DocumentVersion.name) private readonly versionModel: Model<DocumentVersionDocument>,
  ) {}

  async versionLabels(tenantId: string, versionIds: string[]): Promise<Map<string, string>> {
    const ids = versionIds.filter((id) => Types.ObjectId.isValid(id));
    if (ids.length === 0) return new Map();
    const versions = await this.versionModel
      .find({ tenantId, _id: { $in: ids } }, { documentId: 1, majorVersion: 1, minorVersion: 1, title: 1 })
      .lean();
    const documentIds = [...new Set(versions.map((version) => version.documentId.toString()))];
    const documents = await this.documentModel.find({ tenantId, _id: { $in: documentIds } }, { docNumber: 1, title: 1 }).lean();
    const documentsById = new Map(documents.map((document) => [document._id.toString(), document]));

    const labels = new Map<string, string>();
    for (const version of versions) {
      const document = documentsById.get(version.documentId.toString());
      if (!document) continue;
      labels.set(
        version._id.toString(),
        // The title the version carries (a revision may bring a new one).
        `${document.docNumber} v${formatVersionLabel(version.majorVersion, version.minorVersion)} — ${version.title ?? document.title}`,
      );
    }
    return labels;
  }
}
