import { useQuery } from '@tanstack/react-query';
import { GraduationCap } from 'lucide-react';
import { Link } from 'react-router-dom';
import { EmptyState } from '../../../components/ui/empty-state';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { useAuth } from '../../auth/context/auth-context';
import { fetchOverdueTraining } from '../../../lib/training-api';
import { hasUsedEveryAttempt } from '../assessment-status';
import { AllowNewAttemptsButton } from '../components/allow-new-attempts-button';
import { formatDueRelative } from '../../../lib/relative-time';
import { formatDate } from '../../../lib/tenant-time';

// TRN-5: overdue tracking — QA dashboard widget.
export function TrainingOverduePage() {
  const { user } = useAuth();
  const { data: overdue, isLoading } = useQuery({ queryKey: ['training-overdue'], queryFn: fetchOverdueTraining });
  const rows = overdue ?? [];
  // TRN-6: QA reopens assessments here; a department head does it from the employee's record.
  const canAllowNewAttempts = user?.permissions.includes('training:approve') ?? false;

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
              <Th>Assessment</Th>
            </tr>
          </thead>
          <tbody>
            {isLoading
              ? Array.from({ length: 4 }, (_, index) => <SkeletonRow key={index} columns={5} />)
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
                    <Td>
                      {hasUsedEveryAttempt(assignment) ? (
                        <div className="space-y-1">
                          <p className="text-xs text-danger-600">Every attempt used without a pass</p>
                          {canAllowNewAttempts && <AllowNewAttemptsButton assignment={assignment} />}
                        </div>
                      ) : (
                        '—'
                      )}
                    </Td>
                  </Tr>
                ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
