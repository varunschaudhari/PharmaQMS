import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ErrorCode, LogbookEntryType, type EquipmentUtilizationData } from '@pharmaqms/shared';
import { Model } from 'mongoose';
import { AppException } from '../../common/exceptions/app.exception';
import { computeUsageTotals, type UsageLogbookEntry } from './equipment-utilization.util';
import { Equipment, EquipmentDocument } from './schemas/equipment.schema';
import { LogbookEntry, LogbookEntryDocument } from './schemas/logbook-entry.schema';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const USAGE_ENTRY_TYPES = [LogbookEntryType.USAGE_START, LogbookEntryType.USAGE_STOP];

// EQP-12 (SPEC.md §7.3): usage-based utilization analytics, derived entirely from EQP-6's own
// usage_start/usage_stop logbook entries — a sub-concern of the Equipment module injecting the
// raw Equipment/LogbookEntry models directly (same "no circular DI, no cross-service dependency
// needed" shape as CalibrationAgencyService/qualification-summary.util.ts).
@Injectable()
export class EquipmentUtilizationService {
  constructor(
    @InjectModel(Equipment.name) private readonly equipmentModel: Model<EquipmentDocument>,
    @InjectModel(LogbookEntry.name) private readonly logbookEntryModel: Model<LogbookEntryDocument>,
  ) {}

  async getForEquipment(tenantId: string, equipmentId: string): Promise<EquipmentUtilizationData> {
    const equipment = await this.equipmentModel.findOne({ _id: equipmentId, tenantId });
    if (!equipment) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Equipment not found.', HttpStatus.NOT_FOUND);
    }
    const entries = await this.fetchUsageEntries(tenantId, equipmentId);
    return this.toUtilizationData(equipment._id.toString(), equipment.equipmentCode, equipment.name, entries);
  }

  // EQP-12: the QA-facing cross-equipment report — one query for every equipment record plus one
  // query for every usage entry in the tenant, grouped in memory, rather than N+1 per-equipment
  // queries (the same "batch across a list" precedent TrainingService's own report methods use).
  async listAll(tenantId: string): Promise<EquipmentUtilizationData[]> {
    const [equipmentList, entries] = await Promise.all([
      this.equipmentModel.find({ tenantId }).sort({ equipmentCode: 1 }),
      this.logbookEntryModel.find({ tenantId, entryType: { $in: USAGE_ENTRY_TYPES } }).sort({ occurredAt: 1 }),
    ]);

    const entriesByEquipmentId = new Map<string, UsageLogbookEntry[]>();
    for (const entry of entries) {
      const key = entry.equipmentId.toString();
      const bucket = entriesByEquipmentId.get(key);
      const usageEntry: UsageLogbookEntry = { entryType: entry.entryType as UsageLogbookEntry['entryType'], occurredAt: entry.occurredAt };
      if (bucket) {
        bucket.push(usageEntry);
      } else {
        entriesByEquipmentId.set(key, [usageEntry]);
      }
    }

    return equipmentList.map((equipment) => {
      const equipmentId = equipment._id.toString();
      return this.toUtilizationData(equipmentId, equipment.equipmentCode, equipment.name, entriesByEquipmentId.get(equipmentId) ?? []);
    });
  }

  private async fetchUsageEntries(tenantId: string, equipmentId: string): Promise<UsageLogbookEntry[]> {
    const entries = await this.logbookEntryModel
      .find({ tenantId, equipmentId, entryType: { $in: USAGE_ENTRY_TYPES } })
      .sort({ occurredAt: 1 });
    return entries.map((entry) => ({ entryType: entry.entryType as UsageLogbookEntry['entryType'], occurredAt: entry.occurredAt }));
  }

  private toUtilizationData(equipmentId: string, equipmentCode: string, name: string, entries: UsageLogbookEntry[]): EquipmentUtilizationData {
    const thirtyDaysAgo = new Date(Date.now() - THIRTY_DAYS_MS);
    const allTime = computeUsageTotals(entries);
    const last30Days = computeUsageTotals(entries.filter((entry) => entry.occurredAt >= thirtyDaysAgo));

    return {
      equipmentId,
      equipmentCode,
      name,
      totalUsageMinutesAllTime: allTime.totalUsageMinutes,
      sessionCountAllTime: allTime.sessionCount,
      totalUsageMinutesLast30Days: last30Days.totalUsageMinutes,
      sessionCountLast30Days: last30Days.sessionCount,
      lastUsedAt: allTime.lastUsedAt ? allTime.lastUsedAt.toISOString() : null,
    };
  }
}
