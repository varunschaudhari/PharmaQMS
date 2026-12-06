import {
  CHANGE_REQUEST_STATUS_TRANSITIONS,
  ChangeRequestStatus,
  ChangeRisk,
  ChangeTaskStatus,
  NotificationEvent,
  assertChangeRequestStatusTransition,
  changeRequestWorkflowTemplateKey,
  type ChangeRequestData,
} from '@pharmaqms/shared';
import mongoose from 'mongoose';
import type { ChangeRequestService } from '../change-request.service';
import { ChangeTaskScanner } from '../change-task.scanner';
import { changeRegisterCsv, changeRegisterHtml } from '../quality-register.util';
import type { ChangeRequestDocument } from '../schemas/change-request.schema';

describe('CHG-1 CHG-3 CHG-5 change request status transition map', () => {
  it('CHG-1: a draft goes to impact assessment or is cancelled', () => {
    expect(CHANGE_REQUEST_STATUS_TRANSITIONS[ChangeRequestStatus.DRAFT]).toEqual([ChangeRequestStatus.IMPACT_ASSESSMENT, ChangeRequestStatus.CANCELLED]);
  });

  it('CHG-3: pending approval is approved or rejected; a rejected request can only be revised back to draft', () => {
    expect(CHANGE_REQUEST_STATUS_TRANSITIONS[ChangeRequestStatus.PENDING_APPROVAL]).toEqual([ChangeRequestStatus.APPROVED, ChangeRequestStatus.REJECTED]);
    expect(CHANGE_REQUEST_STATUS_TRANSITIONS[ChangeRequestStatus.REJECTED]).toEqual([ChangeRequestStatus.DRAFT]);
  });

  it('CHG-4 / CHG-5: implementation cannot be skipped, and QA can return a closure submission to implementation', () => {
    expect(() => assertChangeRequestStatusTransition(ChangeRequestStatus.APPROVED, ChangeRequestStatus.CLOSED)).toThrow();
    expect(() => assertChangeRequestStatusTransition(ChangeRequestStatus.IMPACT_ASSESSMENT, ChangeRequestStatus.APPROVED)).toThrow();
    expect(CHANGE_REQUEST_STATUS_TRANSITIONS[ChangeRequestStatus.PENDING_CLOSURE_VERIFICATION]).toEqual([
      ChangeRequestStatus.CLOSED,
      ChangeRequestStatus.IMPLEMENTATION,
    ]);
  });

  it('CHG-5 / Iron Rule 3: closed and cancelled requests are terminal; an approved request cannot be cancelled', () => {
    for (const target of Object.values(ChangeRequestStatus)) {
      expect(() => assertChangeRequestStatusTransition(ChangeRequestStatus.CLOSED, target)).toThrow();
      expect(() => assertChangeRequestStatusTransition(ChangeRequestStatus.CANCELLED, target)).toThrow();
    }
    expect(() => assertChangeRequestStatusTransition(ChangeRequestStatus.APPROVED, ChangeRequestStatus.CANCELLED)).toThrow();
  });

  it('CHG-3: approval templates are keyed by risk', () => {
    expect(changeRequestWorkflowTemplateKey(ChangeRisk.MINOR)).toBe('ChangeRequest:minor');
    expect(changeRequestWorkflowTemplateKey(ChangeRisk.MAJOR)).toBe('ChangeRequest:major');
  });
});

describe('CHG-4 change task due-date scanner', () => {
  const NOW = new Date('2026-12-05T06:00:00.000Z');
  const oid = () => new mongoose.Types.ObjectId();

  function scannerFor(changes: Array<Partial<ChangeRequestDocument>>) {
    const service = { listWithOpenTasks: jest.fn().mockResolvedValue(changes) } as unknown as ChangeRequestService;
    return new ChangeTaskScanner(service);
  }

  it('CHG-4: registers under a stable key', () => {
    expect(scannerFor([]).key).toBe('quality.change-task-due');
  });

  it('CHG-4: an overdue task notifies its owner and the initiator; a due-soon task only its owner; completed tasks are ignored', async () => {
    const findings = await scannerFor([
      {
        _id: oid(),
        changeNumber: 'CC-2026-0001',
        initiatorUserId: 'initiator-1',
        tasks: [
          { _id: oid(), description: 'Install housing', ownerUserId: 'owner-1', status: ChangeTaskStatus.OPEN, dueDate: new Date('2026-12-01T00:00:00.000Z') },
          { _id: oid(), description: 'Update SOP', ownerUserId: 'owner-2', status: ChangeTaskStatus.OPEN, dueDate: new Date('2026-12-07T00:00:00.000Z') },
          { _id: oid(), description: 'Order part', ownerUserId: 'owner-3', status: ChangeTaskStatus.COMPLETED, dueDate: new Date('2026-11-01T00:00:00.000Z') },
        ],
      } as unknown as ChangeRequestDocument,
    ]).scan({ tenantId: 'tenant-1', runDate: '2026-12-05', now: NOW });

    const overdue = findings.filter((finding) => finding.event === NotificationEvent.OVERDUE).map((finding) => finding.userId).sort();
    const dueSoon = findings.filter((finding) => finding.event === NotificationEvent.DUE_SOON).map((finding) => finding.userId);
    expect(overdue).toEqual(['initiator-1', 'owner-1']);
    expect(dueSoon).toEqual(['owner-2']);
    expect(findings.every((finding) => finding.dedupeKey.startsWith('change-task:'))).toBe(true);
  });
});

describe('CHG-9 change control register exports', () => {
  const change = {
    changeNumber: 'CC-2026-0001',
    title: 'Replace <dryer> housing, inlet',
    changeType: 'equipment',
    duration: 'permanent',
    status: ChangeRequestStatus.IMPLEMENTATION,
    riskClassification: 'major',
    initiatorName: 'Indu',
    createdAt: '2026-10-01T05:00:00.000Z',
    proposedImplementationDate: '2027-01-15T00:00:00.000Z',
    approvedAt: '2026-10-20T05:00:00.000Z',
    tasks: [{ status: 'completed' }, { status: 'open' }],
    links: [{ entityCode: 'EQP-0009' }],
    documentRevisions: [{ docNumber: 'SOP-QA-001', versionLabel: '2.0' }],
    closedAt: null,
  } as unknown as ChangeRequestData;

  it('CHG-9: the CSV quotes titles with commas and lists task progress, linked records and revisions', () => {
    const [header, row] = changeRegisterCsv([change], 'Asia/Kolkata').split('\n');
    expect(header.startsWith('changeNumber,title,changeType,duration,status,risk')).toBe(true);
    expect(row).toContain('"Replace <dryer> housing, inlet"');
    expect(row).toContain(',1,2,EQP-0009,SOP-QA-001 v2.0,');
  });

  it('CHG-9: the PDF HTML escapes user text and shows the age of open requests', () => {
    const html = changeRegisterHtml(
      [change],
      { total: 1, open: 1, closed: 0, byStatus: { implementation: 1 }, ageing: [{ bucket: '61-90', count: 1 }] },
      'all records',
      'UTC',
      new Date('2026-12-05T05:00:00.000Z'),
    );
    expect(html).toContain('Replace &lt;dryer&gt; housing');
    expect(html).toContain('<td>65</td>');
    expect(html).toContain('Open requests by age (days)');
  });
});
