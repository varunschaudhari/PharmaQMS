import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

export type QualificationMirrorDocument = HydratedDocument<QualificationMirror>;

// CHG-8: the Quality module's local, read-only copy of equipment qualification records (EQP-8),
// kept from QUALIFICATION_RECORDED_EVENT. The Equipment module owns the records.
@Schema({ collection: 'qualityQualificationRecords', timestamps: true })
export class QualificationMirror {
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  tenantId!: Types.ObjectId;

  @Prop({ type: String, required: true })
  recordId!: string;

  @Prop({ type: String, required: true })
  equipmentId!: string;

  @Prop({ type: String, required: true })
  qualificationType!: string;

  // A calendar date (UTC midnight).
  @Prop({ type: Date, required: true })
  performedDate!: Date;

  @Prop({ type: String, required: true })
  result!: string;
}

export const QualificationMirrorSchema = SchemaFactory.createForClass(QualificationMirror);

// Iron Rule 5: every compound index starts with tenantId.
QualificationMirrorSchema.index({ tenantId: 1, recordId: 1 }, { unique: true });
QualificationMirrorSchema.index({ tenantId: 1, equipmentId: 1, performedDate: -1 });
