import { CapaStatus, DeviationStatus, type CapaData, type DeviationData } from '@pharmaqms/shared';
import { capaRegisterCsv, capaRegisterHtml, describeFilters, deviationRegisterCsv, deviationRegisterHtml } from '../quality-register.util';

const deviation = {
  id: 'd1',
  deviationNumber: 'DEV-2026-0001',
  title: 'Temperature "excursion", granulator',
  type: 'unplanned',
  status: DeviationStatus.UNDER_INVESTIGATION,
  classification: 'major',
  departmentId: 'dep-1',
  occurredAt: '2026-11-10T09:30:00.000Z',
  discoveredOn: '2026-11-10T00:00:00.000Z',
  reportedByName: 'Omkar',
  investigatorName: 'Ira',
  dueDate: '2026-12-10T00:00:00.000Z',
  isOverdue: false,
  rootCauseCategory: 'equipment',
  productBatchRef: 'B-104',
  links: [{ entityType: 'Equipment', entityId: 'e1', entityCode: 'EQP-0007', entityName: 'RMG' }],
  capaLinks: [],
  closedAt: null,
} as unknown as DeviationData;

describe('DEV-9 CAPA-8 register exports', () => {
  it('DEV-9: the CSV quotes values containing commas or quotes and resolves department names', () => {
    const csv = deviationRegisterCsv([deviation], new Map([['dep-1', 'Production']]), 'Asia/Kolkata');
    const [header, row] = csv.split('\n');
    expect(header.startsWith('deviationNumber,title,type,status,classification,department')).toBe(true);
    expect(row).toContain('"Temperature ""excursion"", granulator"');
    expect(row).toContain('Production');
    expect(row).toContain('EQP-0007');
  });

  it('DEV-9: the PDF HTML escapes user text and prints the trend tables and filter scope', () => {
    const html = deviationRegisterHtml(
      [{ ...deviation, title: '<script>x</script>' }],
      {
        total: 1,
        byClassification: { major: 1 },
        byStatus: {},
        byRootCauseCategory: { equipment: 1 },
        byDepartment: [{ departmentId: 'dep-1', count: 1 }],
        byMonth: [{ month: '2026-11', count: 1 }],
      },
      new Map([['dep-1', 'Production']]),
      describeFilters({ classification: 'major', format: 'pdf' }),
      'Asia/Kolkata',
    );
    expect(html).not.toContain('<script>x</script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('By classification');
    expect(html).toContain('classification: major');
    expect(html).not.toContain('format: pdf');
  });

  it('CAPA-8: the CAPA CSV and PDF show action progress and the metrics', () => {
    const capa = {
      capaNumber: 'CAPA-2026-0001',
      title: 'Lock setpoints',
      source: 'deviation',
      status: CapaStatus.IN_PROGRESS,
      ownerName: 'Oscar',
      targetDate: '2027-01-01T00:00:00.000Z',
      isOverdue: false,
      actions: [{ status: 'completed' }, { status: 'open' }],
      effectivenessCheckDate: null,
      effectivenessOutcome: null,
      deviationNumbers: ['DEV-2026-0001'],
      closedAt: null,
    } as unknown as CapaData;
    expect(capaRegisterCsv([capa]).split('\n')[1]).toContain(',1,2,');
    const html = capaRegisterHtml(
      [capa],
      { total: 1, open: 1, closed: 0, onTimeClosureRate: null, effectivenessRate: null, ageing: [{ bucket: '0-30', count: 1 }] },
      'all records',
      'UTC',
    );
    expect(html).toContain('1/2');
    expect(html).toContain('closed on time');
  });
});
