import { SignatureMeaning, TrainingAssignmentStatus, type SignatureData, type TrainingAssignmentData } from '@pharmaqms/shared';
import { employeeRecordHtml } from '../employee-record-html';

function assignment(overrides: Partial<TrainingAssignmentData> = {}): TrainingAssignmentData {
  return {
    id: 'asg-1',
    tenantId: 'tenant-1',
    userId: 'user-1',
    userFullName: 'Olivia Operator',
    documentId: 'doc-1',
    docNumber: 'SOP-QA-001',
    documentTitle: 'Gowning',
    versionId: 'v-1',
    versionLabel: '1.0',
    status: TrainingAssignmentStatus.COMPLETED,
    assignedAt: '2026-07-30T06:00:00.000Z',
    dueDate: null,
    isOverdue: false,
    completedAt: '2026-07-31T20:30:00.000Z',
    openedAt: null,
    closedAt: null,
    closedReason: null,
    assessment: null,
    ...overrides,
  };
}

const readAndUnderstood: SignatureData = {
  id: 'sig-1',
  tenantId: 'tenant-1',
  userId: 'user-1',
  userFullName: 'Olivia Operator',
  meaning: SignatureMeaning.TRAINED_READ_AND_UNDERSTOOD,
  entityType: 'TrainingAssignment',
  entityId: 'asg-1',
  snapshotHash: 'f'.repeat(64),
  reason: null,
  signedAt: '2026-07-31T20:30:00.000Z',
};

describe('TRN-4 employee training record PDF content', () => {
  it('TRN-4 / PLT-3 (SPEC §5.2): each completed training prints its read-and-understood e-signature in plant time', () => {
    const html = employeeRecordHtml('Olivia Operator', [assignment()], [], 'Asia/Kolkata', [readAndUnderstood]);

    expect(html).toContain('Trained — read and understood — Olivia Operator, 2026-08-01 02:00');
    expect(html).toContain('Completed / e-signature');
  });

  it('TRN-4 / Iron Rule 6: dates are the tenant-local day and the zone is stated on the record', () => {
    const html = employeeRecordHtml('Olivia Operator', [assignment({ status: TrainingAssignmentStatus.PENDING, completedAt: null })], [], 'Asia/Kolkata');

    expect(html).toContain('2026-07-30'); // assignedAt 06:00 UTC = 11:30 IST, same day
    expect(html).toContain('(Asia/Kolkata)');
    expect(html).not.toContain('Trained — read and understood');
  });
});
