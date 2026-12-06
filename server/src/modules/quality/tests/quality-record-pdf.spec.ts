import { SignatureMeaning, type CapaData, type ChangeRequestData, type DeviationData, type SignatureData } from '@pharmaqms/shared';
import { capaRecordHtml, changeRequestRecordHtml, deviationRecordHtml } from '../quality-record-pdf.util';

function signature(meaning: SignatureMeaning, userFullName: string, signedAt: string): SignatureData {
  return {
    id: `sig-${meaning}`,
    tenantId: 't1',
    userId: 'u1',
    userFullName,
    meaning,
    entityType: 'X',
    entityId: 'x1',
    snapshotHash: 'a1b2c3d4e5f6a7b8c9d0',
    reason: null,
    signedAt,
  } as unknown as SignatureData;
}

const deviation = {
  id: 'd1',
  deviationNumber: 'DEV-2026-0001',
  title: 'Granulator <temperature> excursion',
  description: 'Inlet air exceeded 65 °C.\nBatch held.',
  type: 'unplanned',
  status: 'closed',
  occurredAt: '2026-11-10T04:00:00.000Z',
  discoveredOn: '2026-11-10T00:00:00.000Z',
  departmentId: 'dep-1',
  productBatchRef: 'B-104',
  reportedByName: 'Omkar Operator',
  links: [{ entityType: 'Equipment', entityId: 'e1', entityCode: 'EQP-0007', entityName: 'RMG' }],
  documentVersionLabel: 'SOP-PROD-004 v3.0 — Granulation',
  calibrationRecordId: null,
  classification: 'major',
  immediateAction: 'Batch on hold.',
  initialImpactAssessment: 'Moisture risk.',
  investigatorName: 'Ira Investigator',
  dueDate: '2026-12-10T00:00:00.000Z',
  triagedAt: '2026-11-11T05:00:00.000Z',
  rootCauseMethod: 'five_why',
  rootCauseAnalysis: 'Setpoint not locked.',
  rootCauseCategory: 'equipment',
  productImpactAssessment: 'No impact.',
  attachments: [{ id: 'a1', fileName: 'trend.pdf', contentType: 'application/pdf', uploadedAt: '2026-11-12T05:00:00.000Z', uploadedByName: 'Ira Investigator' }],
  capaLinks: [{ capaId: 'c1', capaNumber: 'CAPA-2026-0001', title: 'Lock setpoints', status: 'closed_effective', requiredForClosure: true }],
  addenda: [{ id: 'ad1', text: 'Batch is B-104A.', addedByName: 'Quinn Qahead', addedAt: '2026-11-20T05:00:00.000Z' }],
  closedAt: '2026-11-19T05:00:00.000Z',
  isOverdue: false,
  createdAt: '2026-11-10T05:00:00.000Z',
} as unknown as DeviationData;

describe('DEV CAPA CHG printable records with signature manifest (SPEC §7.5–7.7, §5.2)', () => {
  it('DEV-6 / PLT-3: the deviation record prints every section, escapes text and ends with the signature manifest', () => {
    const html = deviationRecordHtml(
      deviation,
      [signature(SignatureMeaning.APPROVED_BY, 'Quinn Qahead', '2026-11-19T05:00:00.000Z'), signature(SignatureMeaning.REVIEWED_BY, 'Quinn Qahead', '2026-11-11T05:00:00.000Z')],
      'Production',
      'Asia/Kolkata',
    );
    expect(html).toContain('Deviation DEV-2026-0001: Granulator &lt;temperature&gt; excursion');
    expect(html).not.toContain('<temperature>');
    for (const heading of ['Report (DEV-1)', 'QA triage (DEV-3)', 'Investigation (DEV-4)', 'CAPAs (DEV-5)', 'Closure and addenda (DEV-6)', 'E-signature manifest']) {
      expect(html).toContain(heading);
    }
    expect(html).toContain('Production');
    expect(html).toContain('SOP-PROD-004 v3.0');
    expect(html).toContain('CAPA-2026-0001');
    expect(html).toContain('Batch is B-104A.');
    // Instants in the tenant timezone; calendar dates as entered.
    expect(html).toContain('2026-11-10 09:30');
    expect(html).toContain('2026-12-10');
    // Manifest: both signatures, in signing order, with the hash prefix.
    const reviewed = html.indexOf('Reviewed by');
    const approved = html.indexOf('Approved by');
    expect(reviewed).toBeGreaterThan(-1);
    expect(approved).toBeGreaterThan(reviewed);
    expect(html).toContain('a1b2c3d4e5f6…');
  });

  it('DEV-3: an untriaged deviation says so, and an unsigned record says no signatures yet', () => {
    const html = deviationRecordHtml({ ...deviation, triagedAt: null, status: 'logged' } as DeviationData, [], null, 'UTC');
    expect(html).toContain('Not triaged yet.');
    expect(html).toContain('No e-signatures recorded.');
  });

  it('CAPA-2 / CAPA-4 / CAPA-6 / CAPA-7: the CAPA record prints actions with their progress and the effectiveness verdict', () => {
    const capa = {
      id: 'c1',
      capaNumber: 'CAPA-2026-0003',
      title: 'Prevent residue',
      source: 'audit',
      problemStatement: 'Residue found.',
      deviationIds: ['d1'],
      deviationNumbers: ['DEV-2026-0001'],
      ownerName: 'Oren Owner',
      departmentId: null,
      targetDate: '2027-03-01T00:00:00.000Z',
      status: 'closed_not_effective',
      actions: [
        {
          id: 'a1',
          type: 'preventive',
          kind: 'retraining',
          description: 'Retrain',
          ownerName: 'Oren Owner',
          dueDate: '2027-02-01T00:00:00.000Z',
          status: 'completed',
          evidenceFileName: null,
          completionNote: 'All retrained.',
          completedAt: '2026-12-02T05:00:00.000Z',
          completedByName: 'Oren Owner',
          retraining: { versionId: 'v2', versionLabel: '2.0', docNumber: 'SOP-PROD-007', title: 'Cleaning', userIds: [], roleIds: [], requestedAt: '2026-12-01T00:00:00.000Z', total: 2, trained: 2 },
          revision: null,
        },
        {
          id: 'a2',
          type: 'corrective',
          kind: 'document_revision',
          description: 'Revise SOP',
          ownerName: 'Oren Owner',
          dueDate: '2027-02-15T00:00:00.000Z',
          status: 'open',
          evidenceFileName: null,
          completionNote: null,
          completedAt: null,
          completedByName: null,
          retraining: null,
          revision: { documentId: 'doc-1', docNumber: 'SOP-PROD-007', title: 'Cleaning', versionId: 'v3', versionLabel: '3.0', state: 'under_review', changeRequestId: 'cr1', changeNumber: 'CC-2026-0001' },
        },
      ],
      effectivenessCriteria: 'No residue in 3 months.',
      effectivenessCheckDate: '2027-06-01T00:00:00.000Z',
      effectivenessOutcome: 'not_effective',
      effectivenessJustification: 'Residue recurred.',
      effectivenessCheckedByName: 'Quinn Qahead',
      effectivenessCheckedAt: '2026-12-05T05:00:00.000Z',
      predecessorCapaId: null,
      followUpCapaId: 'c2',
      closedAt: '2026-12-05T05:00:00.000Z',
      isOverdue: false,
      createdAt: '2026-11-15T05:00:00.000Z',
    } as unknown as CapaData;
    const html = capaRecordHtml(capa, [signature(SignatureMeaning.ACTION_COMPLETED, 'Oren Owner', '2026-12-02T05:00:00.000Z')], null, { predecessor: null, followUp: 'CAPA-2026-0004' }, 'UTC');
    expect(html).toContain('Retraining on SOP-PROD-007 v2.0 — trained 2 of 2');
    expect(html).toContain('revision v3.0 (under review), via CC-2026-0001');
    expect(html).toContain('not effective');
    expect(html).toContain('Residue recurred.');
    expect(html).toContain('CAPA-2026-0004');
    expect(html).toContain('Action completed by');
  });

  it('CHG-2 / CHG-5 / CHG-8: the change record prints assessments, tasks, requalification and revisions with training', () => {
    const change = {
      id: 'cr1',
      changeNumber: 'CC-2026-0001',
      title: 'Replace dryer housing',
      description: 'New model.',
      justification: 'Discontinued.',
      changeType: 'equipment',
      duration: 'permanent',
      proposedImplementationDate: '2027-01-15T00:00:00.000Z',
      initiatorName: 'Indu Initiator',
      status: 'closed',
      links: [{ entityType: 'Equipment', entityId: 'e1', entityCode: 'EQP-0009', entityName: 'Dryer', requalificationRequired: true, requalifiedOn: '2026-12-03T00:00:00.000Z' }],
      impactAssessments: [{ id: 'a1', function: 'Production', assessorUserId: 'u2', assessorName: 'Asha Assessor', impact: true, notes: 'Retraining needed.', assessedAt: '2026-12-01T05:00:00.000Z' }],
      riskClassification: 'major',
      riskRationale: 'Airflow change.',
      tasks: [
        {
          id: 't1',
          description: 'Install housing',
          ownerName: 'Oren Owner',
          dueDate: '2027-01-20T00:00:00.000Z',
          status: 'completed',
          evidenceFileName: 'leak-test.pdf',
          completionNote: 'Leak test passed.',
          completedAt: '2026-12-02T05:00:00.000Z',
          completedByName: 'Oren Owner',
        },
      ],
      documentRevisions: [{ versionId: 'v1', documentId: 'doc-1', docNumber: 'SOP-QA-001', title: 'Filter change', versionLabel: '1.0', state: 'effective', training: { assigned: 4, completed: 3 } }],
      approvedAt: '2026-12-01T06:00:00.000Z',
      rejectionComment: null,
      closedAt: '2026-12-04T05:00:00.000Z',
      createdAt: '2026-11-28T05:00:00.000Z',
    } as unknown as ChangeRequestData;
    const html = changeRequestRecordHtml(change, [signature(SignatureMeaning.VERIFIED_BY, 'Quinn Qahead', '2026-12-04T05:00:00.000Z')], 'UTC');
    expect(html).toContain('Change request CC-2026-0001: Replace dryer housing');
    expect(html).toContain('Required — requalified 2026-12-03');
    expect(html).toContain('Retraining needed.');
    expect(html).toContain('Evidence: leak-test.pdf');
    expect(html).toContain('3 of 4');
    expect(html).toContain('major — Airflow change.');
    expect(html).toContain('Verified by');
  });
});
