import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import {
  assertSparePartStatusTransition,
  AuditAction,
  ErrorCode,
  SparePartStatus,
  type CreateSparePartRequest,
  type ListSparePartsQuery,
  type SparePartData,
  type UpdateSparePartRequest,
} from '@pharmaqms/shared';
import { Model } from 'mongoose';
import { AppException } from '../../common/exceptions/app.exception';
import { AuditService } from '../../platform/audit/audit.service';
import { Equipment, EquipmentDocument } from './schemas/equipment.schema';
import { SparePart, SparePartDocument } from './schemas/spare-part.schema';

export interface SparePartActor {
  userId: string;
  fullName: string;
}

const SPARE_PART_ENTITY_TYPE = 'SparePart';

// EQP-12 (SPEC.md §7.3): spare-parts catalog + equipment linkage — a sub-concern of the Equipment
// module, same architectural precedent as CalibrationAgencyService (injects the raw Equipment
// model directly rather than EquipmentService, no circular-DI risk). No e-signature — this is
// catalog/reference data, not a regulated event record.
@Injectable()
export class SparePartService {
  constructor(
    @InjectModel(SparePart.name) private readonly sparePartModel: Model<SparePartDocument>,
    @InjectModel(Equipment.name) private readonly equipmentModel: Model<EquipmentDocument>,
    private readonly auditService: AuditService,
  ) {}

  async create(tenantId: string, dto: CreateSparePartRequest, actor: SparePartActor): Promise<SparePartData> {
    await this.assertEquipmentIdsExist(tenantId, dto.linkedEquipmentIds);

    const sparePart = await this.sparePartModel.create({
      tenantId,
      partNumber: dto.partNumber,
      name: dto.name,
      description: dto.description ?? null,
      supplier: dto.supplier ?? null,
      status: SparePartStatus.ACTIVE,
      linkedEquipmentIds: dto.linkedEquipmentIds,
    });

    await this.auditService.record({
      tenantId,
      actor,
      entityType: SPARE_PART_ENTITY_TYPE,
      entityId: sparePart._id.toString(),
      action: AuditAction.CREATE,
      before: null,
      after: { partNumber: sparePart.partNumber, name: sparePart.name, linkedEquipmentIds: sparePart.linkedEquipmentIds },
    });

    return toSparePartData(sparePart);
  }

  async update(
    tenantId: string,
    sparePartId: string,
    dto: UpdateSparePartRequest,
    actor: SparePartActor,
  ): Promise<{ before: Record<string, unknown>; after: SparePartData }> {
    const sparePart = await this.findOrThrow(tenantId, sparePartId);
    const before = {
      partNumber: sparePart.partNumber,
      name: sparePart.name,
      description: sparePart.description,
      supplier: sparePart.supplier,
      linkedEquipmentIds: sparePart.linkedEquipmentIds,
    };

    if (dto.linkedEquipmentIds !== undefined) {
      await this.assertEquipmentIdsExist(tenantId, dto.linkedEquipmentIds);
      sparePart.linkedEquipmentIds = dto.linkedEquipmentIds;
    }
    if (dto.partNumber !== undefined) sparePart.partNumber = dto.partNumber;
    if (dto.name !== undefined) sparePart.name = dto.name;
    if (dto.description !== undefined) sparePart.description = dto.description || null;
    if (dto.supplier !== undefined) sparePart.supplier = dto.supplier || null;
    await sparePart.save();

    await this.auditService.record({
      tenantId,
      actor,
      entityType: SPARE_PART_ENTITY_TYPE,
      entityId: sparePart._id.toString(),
      action: AuditAction.UPDATE,
      before,
      after: {
        partNumber: sparePart.partNumber,
        name: sparePart.name,
        description: sparePart.description,
        supplier: sparePart.supplier,
        linkedEquipmentIds: sparePart.linkedEquipmentIds,
      },
      // SPEC.md §5.1: mandatory reason for a change to a live record.
      reason: dto.reason,
    });

    return { before, after: toSparePartData(sparePart) };
  }

  // EQP-12: the only way status changes — an explicit transition map (invalid throws, CLAUDE.md).
  async transitionStatus(
    tenantId: string,
    sparePartId: string,
    toStatus: SparePartStatus,
    actor: SparePartActor,
    // SPEC.md §5.1: mandatory reason for a status change.
    reason: string,
  ): Promise<{ before: Record<string, unknown>; after: SparePartData }> {
    const sparePart = await this.findOrThrow(tenantId, sparePartId);
    const fromStatus = sparePart.status;

    try {
      assertSparePartStatusTransition(fromStatus, toStatus);
    } catch (error) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        error instanceof Error ? error.message : 'Invalid spare part status transition.',
        HttpStatus.BAD_REQUEST,
      );
    }

    sparePart.status = toStatus;
    await sparePart.save();

    await this.auditService.record({
      tenantId,
      actor,
      entityType: SPARE_PART_ENTITY_TYPE,
      entityId: sparePart._id.toString(),
      action: AuditAction.STATUS_CHANGE,
      before: { status: fromStatus },
      after: { status: toStatus },
      reason,
    });

    return { before: { status: fromStatus }, after: toSparePartData(sparePart) };
  }

  async list(tenantId: string, options: ListSparePartsQuery): Promise<{ items: SparePartData[]; total: number }> {
    const filter: Record<string, unknown> = { tenantId };
    if (options.status) filter.status = options.status;
    if (options.linkedEquipmentId) filter.linkedEquipmentIds = options.linkedEquipmentId;
    if (options.search) {
      const pattern = escapeRegex(options.search);
      filter.$or = [
        { partNumber: { $regex: pattern, $options: 'i' } },
        { name: { $regex: pattern, $options: 'i' } },
        { supplier: { $regex: pattern, $options: 'i' } },
      ];
    }

    const [docs, total] = await Promise.all([
      this.sparePartModel
        .find(filter)
        .sort({ partNumber: 1 })
        .skip((options.page - 1) * options.limit)
        .limit(options.limit),
      this.sparePartModel.countDocuments(filter),
    ]);
    return { items: docs.map(toSparePartData), total };
  }

  async get(tenantId: string, sparePartId: string): Promise<SparePartData> {
    return toSparePartData(await this.findOrThrow(tenantId, sparePartId));
  }

  async findOrThrow(tenantId: string, sparePartId: string): Promise<SparePartDocument> {
    const sparePart = await this.sparePartModel.findOne({ _id: sparePartId, tenantId });
    if (!sparePart) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Spare part not found.', HttpStatus.NOT_FOUND);
    }
    return sparePart;
  }

  // EQP-12: "linking to an unknown agency is rejected before the schedule is saved" — same
  // existence-check precedent CalibrationSchedule's own agencyId already established.
  private async assertEquipmentIdsExist(tenantId: string, equipmentIds: string[]): Promise<void> {
    if (equipmentIds.length === 0) {
      return;
    }
    const uniqueIds = [...new Set(equipmentIds)];
    const count = await this.equipmentModel.countDocuments({ tenantId, _id: { $in: uniqueIds } });
    if (count !== uniqueIds.length) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'One or more linked equipment records were not found.', HttpStatus.BAD_REQUEST);
    }
  }
}

function toSparePartData(doc: SparePartDocument): SparePartData {
  return {
    id: doc._id.toString(),
    tenantId: doc.tenantId.toString(),
    partNumber: doc.partNumber,
    name: doc.name,
    description: doc.description,
    supplier: doc.supplier,
    status: doc.status,
    linkedEquipmentIds: doc.linkedEquipmentIds,
    createdAt: (doc as unknown as { createdAt: Date }).createdAt.toISOString(),
  };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
