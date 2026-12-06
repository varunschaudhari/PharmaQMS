import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { CapaActionKind, CapaActionStatus, CapaActionType, CapaSource, CapaStatus, EffectivenessOutcome } from '@pharmaqms/shared';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

export type CapaDocument = HydratedDocument<Capa>;

@Schema({ _id: true })
export class CapaAction {
  _id!: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(CapaActionType), required: true })
  type!: CapaActionType;

  // CAPA-6 / CAPA-7
  @Prop({ type: String, enum: Object.values(CapaActionKind), required: true, default: CapaActionKind.GENERAL })
  kind!: CapaActionKind;

  // CAPA-6 / CAPA-7: the document concerned (number / title captured from the document mirror).
  @Prop({ type: String, default: null })
  documentId!: string | null;

  @Prop({ type: String, default: null })
  docNumber!: string | null;

  @Prop({ type: String, default: null })
  documentTitle!: string | null;

  // CAPA-6: the version to retrain on, who was chosen (users / roles), who was assigned when the
  // plan was approved, and when.
  @Prop({ type: String, default: null })
  retrainingVersionId!: string | null;

  @Prop({ type: String, default: null })
  retrainingVersionLabel!: string | null;

  @Prop({ type: [String], default: [] })
  retrainingUserIds!: string[];

  @Prop({ type: [String], default: [] })
  retrainingRoleIds!: string[];

  @Prop({ type: [String], default: [] })
  retrainingTargetUserIds!: string[];

  @Prop({ type: Date, default: null })
  retrainingRequestedAt!: Date | null;

  // CAPA-7: the revision (a version of documentId) that implements this action.
  @Prop({ type: String, default: null })
  revisionVersionId!: string | null;

  @Prop({ type: String, required: true })
  description!: string;

  @Prop({ type: String, required: true })
  ownerUserId!: string;

  @Prop({ type: String, required: true })
  ownerName!: string;

  @Prop({ type: Date, required: true })
  dueDate!: Date;

  @Prop({ type: String, enum: Object.values(CapaActionStatus), required: true, default: CapaActionStatus.OPEN })
  status!: CapaActionStatus;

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
const CapaActionSchema = SchemaFactory.createForClass(CapaAction);

// CAPA (SPEC.md §7.6): a corrective / preventive action record. Regulated entity — never deleted
// (Iron Rule 3); a draft whose plan was never submitted is Cancelled. The plan (actions, target
// date, effectiveness criteria) is editable only as a draft; after approval only due-date
// extensions (with reason and QA permission) and e-signed completions change it.
@Schema({ collection: 'capas', timestamps: true })
export class Capa {
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  tenantId!: Types.ObjectId;

  @Prop({ type: String, required: true })
  capaNumber!: string;

  @Prop({ type: String, required: true, trim: true })
  title!: string;

  @Prop({ type: String, enum: Object.values(CapaSource), required: true })
  source!: CapaSource;

  @Prop({ type: String, required: true })
  problemStatement!: string;

  @Prop({ type: [String], default: [] })
  deviationIds!: string[];

  @Prop({ type: String, required: true })
  ownerUserId!: string;

  @Prop({ type: String, required: true })
  ownerName!: string;

  @Prop({ type: SchemaTypes.ObjectId, default: null })
  departmentId!: Types.ObjectId | null;

  @Prop({ type: Date, required: true })
  targetDate!: Date;

  @Prop({ type: String, enum: Object.values(CapaStatus), required: true })
  status!: CapaStatus;

  @Prop({ type: [CapaActionSchema], default: [] })
  actions!: Types.DocumentArray<CapaAction & { _id: Types.ObjectId }>;

  @Prop({ type: String, default: null })
  effectivenessCriteria!: string | null;

  @Prop({ type: Date, default: null })
  effectivenessCheckDate!: Date | null;

  @Prop({ type: String, enum: [...Object.values(EffectivenessOutcome), null], default: null })
  effectivenessOutcome!: EffectivenessOutcome | null;

  @Prop({ type: String, default: null })
  effectivenessJustification!: string | null;

  @Prop({ type: String, default: null })
  effectivenessCheckedByName!: string | null;

  @Prop({ type: Date, default: null })
  effectivenessCheckedAt!: Date | null;

  @Prop({ type: String, default: null })
  predecessorCapaId!: string | null;

  @Prop({ type: String, default: null })
  followUpCapaId!: string | null;

  @Prop({ type: Date, default: null })
  closedAt!: Date | null;
}

export const CapaSchema = SchemaFactory.createForClass(Capa);

// Iron Rule 5: every compound index starts with tenantId.
CapaSchema.index({ tenantId: 1, capaNumber: 1 }, { unique: true });
CapaSchema.index({ tenantId: 1, status: 1, targetDate: 1 });
CapaSchema.index({ tenantId: 1, deviationIds: 1 });
CapaSchema.index({ tenantId: 1, ownerUserId: 1 });
