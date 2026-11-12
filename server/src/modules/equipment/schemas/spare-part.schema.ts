import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { SparePartStatus } from '@pharmaqms/shared';
import { HydratedDocument, Types } from 'mongoose';

export type SparePartDocument = HydratedDocument<SparePart>;

// EQP-12 (SPEC.md §7.3): spare-parts catalog + equipment linkage — a sub-concern of the Equipment
// module (same "own model, no cross-service dependency needed" shape as CalibrationAgency). No
// PLT-5 numbering (partNumber is the manufacturer/supplier's own identifier, plain user input) and
// no PLT-7 QR (parts aren't scanned in the field). `linkedEquipmentIds` is a deliberately simple
// array of opaque equipment ids — no quantities/stock (SPEC.md §3 Non-Goals: "biggest scope-creep
// vector — hold this line").
@Schema({ collection: 'spareParts', timestamps: true })
export class SparePart {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  tenantId!: Types.ObjectId;

  @Prop({ required: true, trim: true })
  partNumber!: string;

  @Prop({ required: true, trim: true })
  name!: string;

  @Prop({ type: String, default: null, trim: true })
  description!: string | null;

  @Prop({ type: String, default: null, trim: true })
  supplier!: string | null;

  @Prop({ type: String, enum: Object.values(SparePartStatus), required: true, default: SparePartStatus.ACTIVE })
  status!: SparePartStatus;

  @Prop({ type: [String], default: [] })
  linkedEquipmentIds!: string[];
}

export const SparePartSchema = SchemaFactory.createForClass(SparePart);

// Iron Rule 5: every compound index starts with tenantId.
SparePartSchema.index({ tenantId: 1, partNumber: 1 });
SparePartSchema.index({ tenantId: 1, status: 1 });
SparePartSchema.index({ tenantId: 1, linkedEquipmentIds: 1 });
