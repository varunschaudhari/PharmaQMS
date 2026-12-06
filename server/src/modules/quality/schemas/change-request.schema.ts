import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import {
  ChangeDuration,
  ChangeRequestStatus,
  ChangeRisk,
  ChangeTaskStatus,
  ChangeType,
  type ChangeLinkEntityType,
} from '@pharmaqms/shared';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

export type ChangeRequestDocument = HydratedDocument<ChangeRequest>;

@Schema({ _id: false })
export class ChangeLink {
  @Prop({ type: String, required: true })
  entityType!: ChangeLinkEntityType;

  @Prop({ type: String, required: true })
  entityId!: string;

  // Display code / name captured when linked (QR registry or document mirror).
  @Prop({ type: String, required: true })
  entityCode!: string;

  @Prop({ type: String, required: true })
  entityName!: string;

  // CHG-8: closure needs a passing requalification (EQP-8) performed on or after approval.
  @Prop({ type: Boolean, default: false })
  requalificationRequired!: boolean;
}
const ChangeLinkSchema = SchemaFactory.createForClass(ChangeLink);

// CHG-2: one row per impacted function, signed by its assigned assessor.
@Schema({ _id: true })
export class ChangeImpactAssessment {
  _id!: Types.ObjectId;

  @Prop({ type: String, required: true })
  function!: string;

  @Prop({ type: String, default: null })
  assessorUserId!: string | null;

  @Prop({ type: String, default: null })
  assessorName!: string | null;

  @Prop({ type: Boolean, default: null })
  impact!: boolean | null;

  @Prop({ type: String, default: null })
  notes!: string | null;

  @Prop({ type: Date, default: null })
  assessedAt!: Date | null;
}
const ChangeImpactAssessmentSchema = SchemaFactory.createForClass(ChangeImpactAssessment);

// CHG-4: implementation task.
@Schema({ _id: true })
export class ChangeTask {
  _id!: Types.ObjectId;

  @Prop({ type: String, required: true })
  description!: string;

  @Prop({ type: String, required: true })
  ownerUserId!: string;

  @Prop({ type: String, required: true })
  ownerName!: string;

  @Prop({ type: Date, required: true })
  dueDate!: Date;

  @Prop({ type: String, enum: Object.values(ChangeTaskStatus), required: true, default: ChangeTaskStatus.OPEN })
  status!: ChangeTaskStatus;

  @Prop({ type: String, default: null })
  evidenceFileKey!: string | null;

  @Prop({ type: String, default: null })
  evidenceFileName!: string | null;

  @Prop({ type: String, default: null })
  evidenceContentType!: string | null;

  @Prop({ type: String, default: null })
  completionNote!: string | null;

  @Prop({ type: Date, default: null })
  completedAt!: Date | null;

  @Prop({ type: String, default: null })
  completedByName!: string | null;
}
const ChangeTaskSchema = SchemaFactory.createForClass(ChangeTask);

// CHG (SPEC.md §7.7): a change request. Regulated entity — never deleted (Iron Rule 3); a draft
// that was never submitted is Cancelled. Every change goes through ChangeRequestService and is
// audited (PLT-2); impact assessments and closure are e-signed (PLT-3); approval runs through PLT-4.
@Schema({ collection: 'changeRequests', timestamps: true })
export class ChangeRequest {
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  tenantId!: Types.ObjectId;

  @Prop({ type: String, required: true })
  changeNumber!: string;

  @Prop({ type: String, required: true, trim: true })
  title!: string;

  @Prop({ type: String, required: true })
  description!: string;

  @Prop({ type: String, required: true })
  justification!: string;

  @Prop({ type: String, enum: Object.values(ChangeType), required: true })
  changeType!: ChangeType;

  @Prop({ type: String, enum: Object.values(ChangeDuration), required: true })
  duration!: ChangeDuration;

  // A calendar date (UTC midnight).
  @Prop({ type: Date, required: true })
  proposedImplementationDate!: Date;

  @Prop({ type: String, required: true })
  initiatorUserId!: string;

  @Prop({ type: String, required: true })
  initiatorName!: string;

  @Prop({ type: String, enum: Object.values(ChangeRequestStatus), required: true })
  status!: ChangeRequestStatus;

  @Prop({ type: [ChangeLinkSchema], default: [] })
  links!: ChangeLink[];

  @Prop({ type: [ChangeImpactAssessmentSchema], default: [] })
  impactAssessments!: Types.DocumentArray<ChangeImpactAssessment & { _id: Types.ObjectId }>;

  @Prop({ type: String, enum: [...Object.values(ChangeRisk), null], default: null })
  riskClassification!: ChangeRisk | null;

  @Prop({ type: String, default: null })
  riskRationale!: string | null;

  @Prop({ type: [ChangeTaskSchema], default: [] })
  tasks!: Types.DocumentArray<ChangeTask & { _id: Types.ObjectId }>;

  @Prop({ type: Date, default: null })
  approvedAt!: Date | null;

  @Prop({ type: String, default: null })
  rejectionComment!: string | null;

  @Prop({ type: Date, default: null })
  closedAt!: Date | null;
}

export const ChangeRequestSchema = SchemaFactory.createForClass(ChangeRequest);

// Iron Rule 5: every compound index starts with tenantId.
ChangeRequestSchema.index({ tenantId: 1, changeNumber: 1 }, { unique: true });
ChangeRequestSchema.index({ tenantId: 1, status: 1, createdAt: -1 });
ChangeRequestSchema.index({ tenantId: 1, 'links.entityId': 1 });
ChangeRequestSchema.index({ tenantId: 1, 'tasks.ownerUserId': 1 });
