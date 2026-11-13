import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { DocumentType, DocumentVersionState } from '@pharmaqms/shared';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

export type DocumentVersionMirrorDocument = HydratedDocument<DocumentVersionMirror>;

// DEV-1 / CHG-1 / CHG-5 / CAPA-6 / CAPA-7: the Quality module's local, read-only copy of document
// versions, kept from DOCUMENT_VERSION_CHANGED_EVENT (Quality never queries the Documents module's
// schema — CLAUDE.md). Not a regulated record itself: the Documents module owns the truth and its
// audit trail; this is overwritten by each event.
@Schema({ collection: 'qualityDocumentVersions', timestamps: true })
export class DocumentVersionMirror {
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  tenantId!: Types.ObjectId;

  @Prop({ type: String, required: true })
  versionId!: string;

  @Prop({ type: String, required: true })
  documentId!: string;

  @Prop({ type: String, required: true })
  docNumber!: string;

  @Prop({ type: String, required: true })
  title!: string;

  @Prop({ type: String, enum: Object.values(DocumentType), required: true })
  docType!: DocumentType;

  @Prop({ type: String, required: true })
  versionLabel!: string;

  @Prop({ type: String, enum: Object.values(DocumentVersionState), required: true })
  state!: DocumentVersionState;

  @Prop({ type: String, default: null })
  changeRequestId!: string | null;

  @Prop({ type: Date, default: null })
  effectiveDate!: Date | null;

  @Prop({ type: Date, required: true })
  versionCreatedAt!: Date;
}

export const DocumentVersionMirrorSchema = SchemaFactory.createForClass(DocumentVersionMirror);

// Iron Rule 5: every compound index starts with tenantId.
DocumentVersionMirrorSchema.index({ tenantId: 1, versionId: 1 }, { unique: true });
DocumentVersionMirrorSchema.index({ tenantId: 1, documentId: 1 });
DocumentVersionMirrorSchema.index({ tenantId: 1, changeRequestId: 1 });
