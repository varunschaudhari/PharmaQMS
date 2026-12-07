import type { RoomCleaningEntryData } from '@pharmaqms/shared';
import type { RoomCleaningEntryDocument } from './schemas/room-cleaning-entry.schema';

// Shared by RoomCleaningService and RoomService.getStatusCard() (which needs the last 5 entries
// without importing RoomCleaningService itself — a plain data mapper avoids that service
// coupling, same precedent as equipment's logbook-mapper.ts).
// QRX-1: `voidedBy` maps a cleaning entry's id to the correction that says it did not take place.
export function toRoomCleaningEntryData(doc: RoomCleaningEntryDocument, voidedBy: ReadonlyMap<string, string> = new Map()): RoomCleaningEntryData {
  return {
    id: doc._id.toString(),
    tenantId: doc.tenantId.toString(),
    roomId: doc.roomId.toString(),
    entryType: doc.entryType,
    cleaningType: doc.cleaningType,
    remarks: doc.remarks,
    amendsEntryId: doc.amendsEntryId ? doc.amendsEntryId.toString() : null,
    cleaningDidNotTakePlace: doc.cleaningDidNotTakePlace ?? false,
    voidedByEntryId: voidedBy.get(doc._id.toString()) ?? null,
    performedByUserId: doc.performedByUserId,
    performedByUserFullName: doc.performedByUserFullName,
    occurredAt: doc.occurredAt.toISOString(),
  };
}

// QRX-1: cleaning entries that a correction says did not take place: entry id -> correction id.
export function voidedCleaningEntries(entries: readonly RoomCleaningEntryDocument[]): Map<string, string> {
  const voided = new Map<string, string>();
  for (const entry of entries) {
    if (entry.cleaningDidNotTakePlace && entry.amendsEntryId) {
      voided.set(entry.amendsEntryId.toString(), entry._id.toString());
    }
  }
  return voided;
}
