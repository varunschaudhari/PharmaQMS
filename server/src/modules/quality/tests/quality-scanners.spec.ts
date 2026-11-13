import { CapaActionStatus, CapaStatus, NotificationEvent } from '@pharmaqms/shared';
import mongoose, { Model } from 'mongoose';
import type { DepartmentDocument } from '../../../platform/tenant/schemas/department.schema';
import { CapaOverdueScanner } from '../capa-overdue.scanner';
import type { CapaService } from '../capa.service';
import { DeviationOverdueScanner } from '../deviation-overdue.scanner';
import type { DeviationService } from '../deviation.service';
import type { CapaDocument } from '../schemas/capa.schema';
import type { DeviationDocument } from '../schemas/deviation.schema';

const NOW = new Date('2026-11-13T06:00:00.000Z');
const context = { tenantId: 'tenant-1', runDate: '2026-11-13', now: NOW };
const oid = () => new mongoose.Types.ObjectId();

describe('DEV-7 deviation overdue scanner', () => {
  function makeScanner(deviations: Array<Partial<DeviationDocument>>, departments: Array<Partial<DepartmentDocument>> = []) {
    const deviationService = { listWithDueDates: jest.fn().mockResolvedValue(deviations) } as unknown as DeviationService;
    const departmentModel = { find: jest.fn().mockResolvedValue(departments) } as unknown as Model<DepartmentDocument>;
    return new DeviationOverdueScanner(deviationService, departmentModel);
  }

  it('DEV-7: registers under a stable key', () => {
    expect(makeScanner([]).key).toBe('quality.deviation-overdue');
  });

  it('DEV-7: an overdue investigation notifies the investigator and the department head', async () => {
    const departmentId = oid();
    const findings = await makeScanner(
      [
        {
          _id: oid(),
          deviationNumber: 'DEV-2026-0001',
          title: 'Excursion',
          dueDate: new Date('2026-11-10T00:00:00.000Z'),
          investigatorUserId: 'inv-1',
          departmentId,
        } as unknown as DeviationDocument,
      ],
      [{ _id: departmentId, headUserId: 'head-1' } as unknown as DepartmentDocument],
    ).scan(context);
    expect(findings.map((f) => f.userId).sort()).toEqual(['head-1', 'inv-1']);
    expect(findings.every((f) => f.event === NotificationEvent.OVERDUE)).toBe(true);
    expect(findings[0].dedupeKey).toContain('2026-11-10');
  });

  it('DEV-7: due soon notifies only the investigator; a far-off due date notifies nobody', async () => {
    const findings = await makeScanner([
      {
        _id: oid(),
        deviationNumber: 'DEV-2026-0002',
        title: 'Soon',
        dueDate: new Date('2026-11-15T00:00:00.000Z'),
        investigatorUserId: 'inv-1',
        departmentId: oid(),
      } as unknown as DeviationDocument,
      {
        _id: oid(),
        deviationNumber: 'DEV-2026-0003',
        title: 'Later',
        dueDate: new Date('2026-12-30T00:00:00.000Z'),
        investigatorUserId: 'inv-2',
        departmentId: null,
      } as unknown as DeviationDocument,
    ]).scan(context);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ userId: 'inv-1', event: NotificationEvent.DUE_SOON });
  });
});

describe('CAPA-5 CAPA overdue scanner', () => {
  function makeScanner(capas: Array<Partial<CapaDocument>>) {
    const capaService = { listActive: jest.fn().mockResolvedValue(capas) } as unknown as CapaService;
    return new CapaOverdueScanner(capaService);
  }

  it('CAPA-5: registers under a stable key', () => {
    expect(makeScanner([]).key).toBe('quality.capa-overdue');
  });

  it('CAPA-5: an overdue action notifies its owner and the CAPA owner; completed actions are ignored', async () => {
    const findings = await makeScanner([
      {
        _id: oid(),
        capaNumber: 'CAPA-2026-0001',
        title: 'Lock setpoints',
        status: CapaStatus.IN_PROGRESS,
        ownerUserId: 'owner-1',
        targetDate: new Date('2027-01-01T00:00:00.000Z'),
        effectivenessCheckDate: new Date('2027-03-01T00:00:00.000Z'),
        actions: [
          { _id: oid(), status: CapaActionStatus.OPEN, ownerUserId: 'action-owner', dueDate: new Date('2026-11-01T00:00:00.000Z') },
          { _id: oid(), status: CapaActionStatus.COMPLETED, ownerUserId: 'done-owner', dueDate: new Date('2026-10-01T00:00:00.000Z') },
        ],
      } as unknown as CapaDocument,
    ]).scan(context);
    expect(findings.map((f) => f.userId).sort()).toEqual(['action-owner', 'owner-1']);
    expect(findings.every((f) => f.event === NotificationEvent.OVERDUE && f.title.includes('action'))).toBe(true);
  });

  it('CAPA-5: an effectiveness check due soon notifies the CAPA owner', async () => {
    const findings = await makeScanner([
      {
        _id: oid(),
        capaNumber: 'CAPA-2026-0002',
        title: 'Retrain',
        status: CapaStatus.PENDING_EFFECTIVENESS_CHECK,
        ownerUserId: 'owner-2',
        targetDate: new Date('2027-01-01T00:00:00.000Z'),
        effectivenessCheckDate: new Date('2026-11-15T00:00:00.000Z'),
        actions: [],
      } as unknown as CapaDocument,
    ]).scan(context);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ userId: 'owner-2', event: NotificationEvent.DUE_SOON });
    expect(findings[0].dedupeKey).toContain('effectiveness');
  });
});
