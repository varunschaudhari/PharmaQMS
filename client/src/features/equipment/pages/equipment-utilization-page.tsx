import { useQuery } from '@tanstack/react-query';
import { Gauge } from 'lucide-react';
import { Link } from 'react-router-dom';
import { EmptyState } from '../../../components/ui/empty-state';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { fetchAllEquipmentUtilization } from '../../../lib/equipment-api';
import { formatDateTime } from '../../../lib/tenant-time';

function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return `${hours}h ${remainder}m`;
}

// EQP-12: usage-based utilization across all equipment — derived from EQP-6's own logbook
// entries, sorted busiest-first so QA can spot both heavily- and rarely-used equipment at a glance.
export function EquipmentUtilizationPage() {
  const { data, isLoading } = useQuery({ queryKey: ['equipment-utilization'], queryFn: fetchAllEquipmentUtilization });
  const rows = [...(data ?? [])].sort((a, b) => b.totalUsageMinutesAllTime - a.totalUsageMinutesAllTime);

  return (
    <div className="space-y-6">
      <PageHeader title="Equipment utilization" description="Usage time derived from logged usage-start/usage-stop entries." />

      {!isLoading && rows.length === 0 ? (
        <EmptyState icon={Gauge} title="No equipment records exist yet." />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Equipment</Th>
              <Th>Usage (all time)</Th>
              <Th>Sessions (all time)</Th>
              <Th>Usage (last 30 days)</Th>
              <Th>Sessions (last 30 days)</Th>
              <Th>Last used</Th>
            </tr>
          </thead>
          <tbody>
            {isLoading
              ? Array.from({ length: 5 }, (_, index) => <SkeletonRow key={index} columns={6} />)
              : rows.map((row) => (
                  <Tr key={row.equipmentId}>
                    <Td className="font-medium">
                      <Link to={`/equipment/${row.equipmentId}`} className="text-brand-700 hover:underline">
                        {row.equipmentCode} — {row.name}
                      </Link>
                    </Td>
                    <Td>{formatMinutes(row.totalUsageMinutesAllTime)}</Td>
                    <Td>{row.sessionCountAllTime}</Td>
                    <Td>{formatMinutes(row.totalUsageMinutesLast30Days)}</Td>
                    <Td>{row.sessionCountLast30Days}</Td>
                    <Td>{row.lastUsedAt ? formatDateTime(row.lastUsedAt) : '—'}</Td>
                  </Tr>
                ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
