import { useQuery } from '@tanstack/react-query';
import { GraduationCap } from 'lucide-react';
import { Link } from 'react-router-dom';
import { EmptyState } from '../../../components/ui/empty-state';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { fetchOverdueTraining } from '../../../lib/training-api';
import { formatDueRelative } from '../../../lib/relative-time';
import { formatDate } from '../../../lib/tenant-time';

// TRN-5: overdue tracking — QA dashboard widget.
export function TrainingOverduePage() {
  const { data: overdue, isLoading } = useQuery({ queryKey: ['training-overdue'], queryFn: fetchOverdueTraining });
  const rows = overdue ?? [];

  return (
    <div className="space-y-6">
      <PageHeader title="Overdue training" />

      {!isLoading && rows.length === 0 ? (
        <EmptyState icon={GraduationCap} title="No overdue training." />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Employee</Th>
              <Th>Document</Th>
              <Th>Version</Th>
              <Th>Due date</Th>
            </tr>
          </thead>
          <tbody>
            {isLoading
              ? Array.from({ length: 4 }, (_, index) => <SkeletonRow key={index} columns={4} />)
              : rows.map((assignment) => (
                  <Tr key={assignment.id}>
                    <Td>
                      <Link to={`/training/employees/${assignment.userId}`} className="text-brand-700 hover:underline">
                        {assignment.userFullName}
                      </Link>
                    </Td>
                    <Td>
                      {assignment.docNumber} — {assignment.documentTitle}
                    </Td>
                    <Td>{assignment.versionLabel}</Td>
                    <Td className="font-semibold text-danger-600">
                      {formatDate(assignment.dueDate)}
                      {assignment.dueDate && <span className="font-normal text-neutral-400"> ({formatDueRelative(assignment.dueDate)})</span>}
                    </Td>
                  </Tr>
                ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
