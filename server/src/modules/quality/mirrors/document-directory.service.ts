import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectModel } from '@nestjs/mongoose';
import {
  DOCUMENT_VERSION_CHANGED_EVENT,
  DocumentVersionState,
  type DocumentVersionChangedEvent,
  type QualityDocumentVersionData,
} from '@pharmaqms/shared';
import { Model } from 'mongoose';
import { escapeRegex } from '../quality-support';
import { DocumentVersionMirror, DocumentVersionMirrorDocument } from './document-version-mirror.schema';

// The Quality module's view of document versions (see DocumentVersionMirror).
@Injectable()
export class DocumentDirectoryService {
  private readonly logger = new Logger(DocumentDirectoryService.name);

  constructor(@InjectModel(DocumentVersionMirror.name) private readonly mirrorModel: Model<DocumentVersionMirrorDocument>) {}

  @OnEvent(DOCUMENT_VERSION_CHANGED_EVENT)
  async handleVersionChanged(event: DocumentVersionChangedEvent): Promise<void> {
    try {
      await this.apply(event);
    } catch (error) {
      this.logger.error(`Failed to mirror document version ${event.versionId}`, error instanceof Error ? error.stack : String(error));
    }
  }

  async apply(event: DocumentVersionChangedEvent): Promise<void> {
    await this.mirrorModel.updateOne(
      { tenantId: event.tenantId, versionId: event.versionId },
      {
        $set: {
          documentId: event.documentId,
          docNumber: event.docNumber,
          title: event.title,
          docType: event.docType,
          versionLabel: event.versionLabel,
          state: event.state,
          changeRequestId: event.changeRequestId,
          effectiveDate: event.effectiveDate ? new Date(event.effectiveDate) : null,
          versionCreatedAt: new Date(event.createdAt),
        },
      },
      { upsert: true },
    );
  }

  async findVersion(tenantId: string, versionId: string): Promise<DocumentVersionMirrorDocument | null> {
    return this.mirrorModel.findOne({ tenantId, versionId });
  }

  async findVersions(tenantId: string, versionIds: string[]): Promise<DocumentVersionMirrorDocument[]> {
    if (versionIds.length === 0) return [];
    return this.mirrorModel.find({ tenantId, versionId: { $in: versionIds } });
  }

  async findForDocument(tenantId: string, documentId: string): Promise<DocumentVersionMirrorDocument[]> {
    return this.mirrorModel.find({ tenantId, documentId }).sort({ versionCreatedAt: 1 });
  }

  async findForChangeRequest(tenantId: string, changeRequestId: string): Promise<DocumentVersionMirrorDocument[]> {
    return this.mirrorModel.find({ tenantId, changeRequestId }).sort({ docNumber: 1 });
  }

  // DEV-1 / CHG-1 / CAPA-6: pick a current (Effective) document version by number or title.
  async searchEffective(tenantId: string, search: string | undefined, limit = 20): Promise<QualityDocumentVersionData[]> {
    const filter: Record<string, unknown> = { tenantId, state: DocumentVersionState.EFFECTIVE };
    if (search) {
      const pattern = escapeRegex(search);
      filter.$or = [{ docNumber: { $regex: pattern, $options: 'i' } }, { title: { $regex: pattern, $options: 'i' } }];
    }
    const docs = await this.mirrorModel.find(filter).sort({ docNumber: 1 }).limit(limit);
    return docs.map(toDocumentVersionData);
  }
}

export function toDocumentVersionData(doc: DocumentVersionMirrorDocument): QualityDocumentVersionData {
  return {
    versionId: doc.versionId,
    documentId: doc.documentId,
    docNumber: doc.docNumber,
    title: doc.title,
    docType: doc.docType,
    versionLabel: doc.versionLabel,
    state: doc.state,
    changeRequestId: doc.changeRequestId,
  };
}

export function documentVersionLabel(doc: { docNumber: string; versionLabel: string; title: string }): string {
  return `${doc.docNumber} v${doc.versionLabel} — ${doc.title}`;
}
