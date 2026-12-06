import { useQuery } from '@tanstack/react-query';
import { ListChecks } from 'lucide-react';
import { Link } from 'react-router-dom';
import { EmptyState } from '../../../components/ui/empty-state';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { fetchMyPendingTasks } from '../../../lib/workflow-api';
import { workflowEntityTypeLabel } from '../../../lib/workflow-labels';

export function PendingTasksPage() {
  const { data: tasks, isLoading } = useQuery({ queryKey: ['my-pending-tasks'], queryFn: fetchMyPendingTasks });
  const rows = tasks ?? [];

  return (
    <div className="space-y-6">
      <PageHeader title="My pending tasks" />

      {!isLoading && rows.length === 0 ? (
        <EmptyState icon={ListChecks} title="Nothing awaiting your action." />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Record</Th>
              <Th>Type</Th>
              <Th>Current step</Th>
              <Th>Action</Th>
            </tr>
          </thead>
          <tbody>
            {isLoading
              ? Array.from({ length: 4 }, (_, index) => <SkeletonRow key={index} columns={4} />)
              : rows.map((task) => (
                  <Tr key={task.id}>
                    {/* PLT-4: the record's number and title from its module; the raw id only when it has none. */}
                    <Td className="font-medium text-neutral-900">
                      <span title={task.entityId}>{task.entityLabel ?? task.entityId}</span>
                    </Td>
                    <Td>{workflowEntityTypeLabel(task.entityType)}</Td>
                    <Td>{task.currentStep?.name ?? '—'}</Td>
                    <Td>
                      <Link to={`/workflow/instances/${task.id}`} className="text-brand-700 hover:underline">
                        Review
                      </Link>
                    </Td>
                  </Tr>
                ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
