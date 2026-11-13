import { useQuery } from '@tanstack/react-query';
import { CalendarCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { StatusBadge } from '../../../components/ui/badge';
import { EmptyState } from '../../../components/ui/empty-state';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { fetchCalibrationDue } from '../../../lib/equipment-api';
import { formatDueRelative } from '../../../lib/relative-time';
import { CALIBRATION_STATUS_TONE, toneFor } from '../../../lib/status-tone';
import { formatDate } from '../../../lib/tenant-time';

// EQP-4: QA-facing calibration-due dashboard.
export function CalibrationDuePage() {
  const { data: due, isLoading } = useQuery({ queryKey: ['calibration-due'], queryFn: fetchCalibrationDue });
  const rows = due ?? [];

  return (
    <div className="space-y-6">
      <PageHeader title="Calibration due" />

      {!isLoading && rows.length === 0 ? (
        <EmptyState icon={CalendarCheck} title="No equipment is due or overdue for calibration." />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Equipment</Th>
              <Th>Status</Th>
              <Th>Next due</Th>
            </tr>
          </thead>
          <tbody>
            {isLoading
              ? Array.from({ length: 4 }, (_, index) => <SkeletonRow key={index} columns={3} />)
              : rows.map((entry) => (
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
                    </Td>
                  </Tr>
                ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
