import { useQuery } from '@tanstack/react-query';
import { CalendarClock } from 'lucide-react';
import { Link } from 'react-router-dom';
import { EmptyState } from '../../../components/ui/empty-state';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { fetchOpenPmTasks } from '../../../lib/equipment-api';
import { formatDate } from '../../../lib/tenant-time';

// EQP-9: QA/engineering-facing PM queue — every OPEN task, tenant-wide.
export function PmQueuePage() {
  const { data: tasks, isLoading } = useQuery({ queryKey: ['pm-tasks-open'], queryFn: fetchOpenPmTasks });
  const rows = tasks ?? [];

  return (
    <div className="space-y-6">
      <PageHeader title="PM queue" />

      {!isLoading && rows.length === 0 ? (
        <EmptyState icon={CalendarClock} title="No open PM tasks." />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Equipment</Th>
              <Th>Due date</Th>
            </tr>
          </thead>
          <tbody>
            {isLoading
              ? Array.from({ length: 4 }, (_, index) => <SkeletonRow key={index} columns={2} />)
              : rows.map((task) => (
                  <Tr key={task.id}>
                    <Td>
                      <Link to={`/equipment/${task.equipmentId}`} className="text-brand-700 hover:underline">
                        {task.equipmentCode} — {task.equipmentName}
                      </Link>
                    </Td>
                    <Td>{formatDate(task.dueDate)}</Td>
                  </Tr>
                ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
