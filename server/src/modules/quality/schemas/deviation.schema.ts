import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import {
  DeviationClassification,
  DeviationStatus,
  DeviationType,
  RootCauseCategory,
  RootCauseMethod,
  type QualityLinkEntityType,
} from '@pharmaqms/shared';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

export type DeviationDocument = HydratedDocument<Deviation>;

@Schema({ _id: false })
export class DeviationLink {
  @Prop({ type: String, required: true })
  entityType!: QualityLinkEntityType;

  @Prop({ type: String, required: true })
  entityId!: string;

  // Display code/name captured from the PLT-7 QR registry when linked.
  @Prop({ type: String, required: true })
  entityCode!: string;

  @Prop({ type: String, required: true })
  entityName!: string;
}
const DeviationLinkSchema = SchemaFactory.createForClass(DeviationLink);

@Schema({ _id: true })
export class DeviationAttachment {
  _id!: Types.ObjectId;

  @Prop({ type: String, required: true })
  fileKey!: string;

  @Prop({ type: String, required: true })
  fileName!: string;

  @Prop({ type: String, required: true })
  contentType!: string;

  @Prop({ type: Date, required: true })
  uploadedAt!: Date;

  @Prop({ type: String, required: true })
  uploadedByUserId!: string;

  @Prop({ type: String, required: true })
  uploadedByName!: string;
}
const DeviationAttachmentSchema = SchemaFactory.createForClass(DeviationAttachment);

@Schema({ _id: false })
export class DeviationCapaLink {
  @Prop({ type: String, required: true })
  capaId!: string;

  @Prop({ type: Boolean, required: true })
  requiredForClosure!: boolean;
}
const DeviationCapaLinkSchema = SchemaFactory.createForClass(DeviationCapaLink);

@Schema({ _id: true })
export class DeviationAddendum {
  _id!: Types.ObjectId;

  @Prop({ type: String, required: true })
  text!: string;

  @Prop({ type: String, required: true })
  addedByUserId!: string;

  @Prop({ type: String, required: true })
  addedByName!: string;

  @Prop({ type: Date, required: true })
  addedAt!: Date;
}
const DeviationAddendumSchema = SchemaFactory.createForClass(DeviationAddendum);

// DEV (SPEC.md §7.5): a deviation record. Regulated entity — never deleted (Iron Rule 3); a draft
// that was never logged is Cancelled, and a closed deviation is read-only (corrections are
// addenda). Every change goes through DeviationService and is audited (PLT-2).
@Schema({ collection: 'deviations', timestamps: true })
export class Deviation {
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  tenantId!: Types.ObjectId;

  @Prop({ type: String, required: true })
  deviationNumber!: string;

  @Prop({ type: String, required: true, trim: true })
  title!: string;

  @Prop({ type: String, required: true })
  description!: string;

  @Prop({ type: String, enum: Object.values(DeviationType), required: true })
  type!: DeviationType;

  @Prop({ type: String, enum: Object.values(DeviationStatus), required: true })
  status!: DeviationStatus;

  @Prop({ type: Date, required: true })
  occurredAt!: Date;

  // A calendar date (stored as UTC midnight).
  @Prop({ type: Date, required: true })
  discoveredOn!: Date;

  @Prop({ type: SchemaTypes.ObjectId, default: null })
  departmentId!: Types.ObjectId | null;

  @Prop({ type: String, default: null })
  productBatchRef!: string | null;

  @Prop({ type: String, required: true })
  reportedByUserId!: string;

  @Prop({ type: String, required: true })
  reportedByName!: string;

  @Prop({ type: [DeviationLinkSchema], default: [] })
  links!: DeviationLink[];

  @Prop({ type: String, default: null })
  documentVersionId!: string | null;

  // DEV-1: "SOP-QA-001 v2.0 — Title", captured from the document mirror when linked.
  @Prop({ type: String, default: null })
  documentVersionLabel!: string | null;

  @Prop({ type: String, default: null })
  calibrationRecordId!: string | null;

  // DEV-3 triage
  @Prop({ type: String, enum: [...Object.values(DeviationClassification), null], default: null })
  classification!: DeviationClassification | null;

  @Prop({ type: String, default: null })
  immediateAction!: string | null;

  @Prop({ type: String, default: null })
  initialImpactAssessment!: string | null;

  @Prop({ type: String, default: null })
  investigatorUserId!: string | null;

  @Prop({ type: String, default: null })
  investigatorName!: string | null;

  @Prop({ type: Date, default: null })
  dueDate!: Date | null;

  @Prop({ type: Date, default: null })
  triagedAt!: Date | null;

  // DEV-4 investigation
  @Prop({ type: String, enum: [...Object.values(RootCauseMethod), null], default: null })
  rootCauseMethod!: RootCauseMethod | null;

  @Prop({ type: String, default: null })
  rootCauseAnalysis!: string | null;

  @Prop({ type: String, enum: [...Object.values(RootCauseCategory), null], default: null })
  rootCauseCategory!: RootCauseCategory | null;

  @Prop({ type: String, default: null })
  productImpactAssessment!: string | null;

  @Prop({ type: [DeviationAttachmentSchema], default: [] })
  attachments!: Types.DocumentArray<DeviationAttachment & { _id: Types.ObjectId }>;

  @Prop({ type: [DeviationCapaLinkSchema], default: [] })
  capaLinks!: DeviationCapaLink[];

  @Prop({ type: [DeviationAddendumSchema], default: [] })
  addenda!: Types.DocumentArray<DeviationAddendum & { _id: Types.ObjectId }>;

  @Prop({ type: Date, default: null })
  closedAt!: Date | null;
}

export const DeviationSchema = SchemaFactory.createForClass(Deviation);

// Iron Rule 5: every compound index starts with tenantId.
DeviationSchema.index({ tenantId: 1, deviationNumber: 1 }, { unique: true });
DeviationSchema.index({ tenantId: 1, status: 1, dueDate: 1 });
DeviationSchema.index({ tenantId: 1, occurredAt: -1 });
DeviationSchema.index({ tenantId: 1, 'links.entityId': 1 });
DeviationSchema.index({ tenantId: 1, calibrationRecordId: 1 });
