import { useQuery } from '@tanstack/react-query';
import { Hammer } from 'lucide-react';
import { Link } from 'react-router-dom';
import { StatusBadge } from '../../../components/ui/badge';
import { EmptyState } from '../../../components/ui/empty-state';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { fetchOpenMaintenanceTasks } from '../../../lib/equipment-api';
import { MAINTENANCE_TASK_STATUS_TONE, toneFor } from '../../../lib/status-tone';
import { formatDate } from '../../../lib/tenant-time';

// EQP-7: QA/engineering-facing maintenance queue — every task not yet fully closed, tenant-wide.
export function MaintenanceQueuePage() {
  const { data: tasks, isLoading } = useQuery({ queryKey: ['maintenance-tasks-open'], queryFn: fetchOpenMaintenanceTasks });
  const rows = tasks ?? [];

  return (
    <div className="space-y-6">
      <PageHeader title="Maintenance queue" />

      {!isLoading && rows.length === 0 ? (
        <EmptyState icon={Hammer} title="No open maintenance tasks." />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Equipment</Th>
              <Th>Status</Th>
              <Th>Created</Th>
            </tr>
          </thead>
          <tbody>
            {isLoading
              ? Array.from({ length: 4 }, (_, index) => <SkeletonRow key={index} columns={3} />)
              : rows.map((task) => (
                  <Tr key={task.id}>
                    <Td>
                      <Link to={`/equipment/${task.equipmentId}`} className="text-brand-700 hover:underline">
                        {task.equipmentCode} — {task.equipmentName}
                      </Link>
                    </Td>
                    <Td>
                      <StatusBadge {...toneFor(MAINTENANCE_TASK_STATUS_TONE, task.status)} />
                    </Td>
                    <Td>{formatDate(task.createdAt)}</Td>
                  </Tr>
                ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
