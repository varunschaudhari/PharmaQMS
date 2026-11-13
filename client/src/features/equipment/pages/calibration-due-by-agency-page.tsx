import { useQuery } from '@tanstack/react-query';
import { CalendarCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { StatusBadge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Card } from '../../../components/ui/card';
import { EmptyState } from '../../../components/ui/empty-state';
import { PageHeader } from '../../../components/ui/page-header';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { downloadCalibrationDueByAgencyCsv, downloadCalibrationDueByAgencyPdf, fetchCalibrationDueByAgency } from '../../../lib/calibration-agency-api';
import { formatDueRelative } from '../../../lib/relative-time';
import { CALIBRATION_STATUS_TONE, toneFor } from '../../../lib/status-tone';
import { formatDate } from '../../../lib/tenant-time';

// EQP-11 (c): agency-wise due list — "this is what QA sends the agency each month," grouped by
// agency, exportable to CSV.
export function CalibrationDueByAgencyPage() {
  const { data: due, isLoading } = useQuery({ queryKey: ['calibration-due-by-agency'], queryFn: fetchCalibrationDueByAgency });

  const grouped = new Map<string, { agencyName: string; entries: NonNullable<typeof due> }>();
  for (const entry of due ?? []) {
    const group = grouped.get(entry.agencyId) ?? { agencyName: entry.agencyName, entries: [] };
    group.entries.push(entry);
    grouped.set(entry.agencyId, group);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Calibration due by agency"
        actions={
          <>
            <Button type="button" variant="secondary" onClick={() => void downloadCalibrationDueByAgencyCsv()}>
              Export CSV
            </Button>
            <Button type="button" variant="secondary" onClick={() => void downloadCalibrationDueByAgencyPdf()}>
              Export PDF
            </Button>
          </>
        }
      />

      {!isLoading && grouped.size === 0 ? (
        <EmptyState icon={CalendarCheck} title="No externally-calibrated equipment is due or overdue." />
      ) : (
        [...grouped.entries()].map(([agencyId, group]) => (
          <Card key={agencyId}>
            <h2 className="text-sm font-semibold text-neutral-900">
              <Link to={`/equipment/calibration-agencies/${agencyId}`} className="text-brand-700 hover:underline">
                {group.agencyName}
              </Link>
            </h2>
            <div className="mt-2">
              <Table>
                <thead>
                  <tr>
                    <Th>Equipment</Th>
                    <Th>Status</Th>
                    <Th>Next due</Th>
                  </tr>
                </thead>
                <tbody>
                  {group.entries.map((entry) => (
                    <Tr key={entry.equipmentId}>
                      <Td>
                        <Link to={`/equipment/${entry.equipmentId}`} className="text-brand-700 hover:underline">
                          {entry.equipmentCode} — {entry.equipmentName}
                        </Link>
                      </Td>
                      <Td>
                        <StatusBadge {...toneFor(CALIBRATION_STATUS_TONE, entry.calibrationStatus)} />
                      </Td>
                      <Td>
                        {formatDate(entry.nextDueDate)} <span className="text-neutral-400">({formatDueRelative(entry.nextDueDate)})</span>
                        {entry.accreditationExpired && <span className="ml-2 text-xs font-semibold text-danger-600">(accreditation expired)</span>}
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </div>
          </Card>
        ))
      )}
    </div>
  );
}
