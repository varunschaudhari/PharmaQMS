import { SignatureMeaning, type EquipmentData, type SignatureData } from '@pharmaqms/shared';
import { equipmentHistoryReportHtml } from '../equipment-history-report-html';
import type { EquipmentHistoryReport } from '../equipment-history-report.service';

function emptyReport(): EquipmentHistoryReport {
  return {
    equipment: {
      equipmentCode: 'EQP-0001',
      name: 'Tablet Press',
      location: 'Compression Room 2',
      status: 'active',
      isGmpCritical: true,
    } as unknown as EquipmentData,
    qualificationRecords: [],
    calibrationSchedule: null,
    calibrationRecords: [],
    pmPlan: null,
    pmTasks: [],
    logbookEntries: [],
    maintenanceTasks: [],
  };
}

describe('EQP-10 equipment history report content', () => {
  it('EQP-10 / PLT-3 (SPEC §5.2): the report ends with the e-signature manifest for this equipment', () => {
    const signature: SignatureData = {
      id: 'sig-1',
      tenantId: 'tenant-1',
      userId: 'user-9',
      userFullName: 'Quinn QA',
      meaning: SignatureMeaning.VERIFIED_BY,
      entityType: 'Equipment',
      entityId: 'eq-1',
      snapshotHash: 'b'.repeat(64),
      reason: 'Calibration certificate checked',
      signedAt: '2026-08-04T09:15:00.000Z',
    };

    const html = equipmentHistoryReportHtml(emptyReport(), 'Asia/Kolkata', [signature]);

    expect(html).toContain('E-signature manifest');
    expect(html).toContain('Quinn QA');
    expect(html).toContain('Verified by');
    expect(html).toContain('2026-08-04 14:45');
    expect(html).toContain('Calibration certificate checked');
  });

  it('EQP-10: an equipment with no signatures says so explicitly', () => {
    expect(equipmentHistoryReportHtml(emptyReport(), 'Asia/Kolkata')).toContain('No e-signatures recorded.');
  });
});
