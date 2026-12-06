import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

export type ChangeRequestMirrorDocument = HydratedDocument<ChangeRequestMirror>;

// CHG-6: the Documents module's local copy of change requests (number, title, status), kept from
// CHANGE_REQUEST_CHANGED_EVENT — Documents never queries the Quality module's schema (CLAUDE.md).
// Overwritten by each event; the Quality module owns the record and its audit trail.
@Schema({ collection: 'documentChangeRequests', timestamps: true })
export class ChangeRequestMirror {
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  tenantId!: Types.ObjectId;

  @Prop({ type: String, required: true })
  changeRequestId!: string;

  @Prop({ type: String, required: true })
  changeNumber!: string;

  @Prop({ type: String, required: true })
  title!: string;

  @Prop({ type: String, required: true })
  status!: string;
}

export const ChangeRequestMirrorSchema = SchemaFactory.createForClass(ChangeRequestMirror);

// Iron Rule 5: every compound index starts with tenantId.
ChangeRequestMirrorSchema.index({ tenantId: 1, changeRequestId: 1 }, { unique: true });
ChangeRequestMirrorSchema.index({ tenantId: 1, status: 1 });
