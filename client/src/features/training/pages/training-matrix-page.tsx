import { useQuery } from '@tanstack/react-query';
import { GraduationCap } from 'lucide-react';
import { Link } from 'react-router-dom';
import { EmptyState } from '../../../components/ui/empty-state';
import { ExportAuditButton } from '../../../components/ui/export-audit-button';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { fetchDepartments, fetchRoles } from '../../../lib/admin-api';
import { fetchTrainingMatrix } from '../../../lib/training-api';

// TRN-1: admin overview — role/department × document mapping (DOC-9), with live completion
// counts. Editing the mapping happens on the document's own detail page (natural ownership);
// this view is read-only monitoring, linking out to each document.
export function TrainingMatrixPage() {
  const { data: matrix, isLoading } = useQuery({ queryKey: ['training-matrix'], queryFn: fetchTrainingMatrix });
  const { data: roles } = useQuery({ queryKey: ['roles'], queryFn: fetchRoles });
  const { data: departments } = useQuery({ queryKey: ['departments'], queryFn: fetchDepartments });

  const roleName = (id: string) => roles?.find((r) => r.id === id)?.name ?? id;
  const departmentName = (id: string) => departments?.find((d) => d.id === id)?.name ?? id;
  const rows = matrix ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Training matrix"
        actions={
          <>
            <ExportAuditButton entityType="TrainingAssignment" label="Export audit history (CSV)" />
            <Link to="/training/overdue" className="text-sm text-neutral-600 hover:underline">
              View overdue
            </Link>
          </>
        }
      />

      {!isLoading && rows.length === 0 ? (
        <EmptyState icon={GraduationCap} title="No documents have a training distribution configured yet." />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Document</Th>
              <Th>Roles</Th>
              <Th>Departments</Th>
              <Th>Assigned</Th>
              <Th>Completed</Th>
              <Th>Overdue</Th>
              <Th>Assessment attempts</Th>
              <Th>Failed (max attempts)</Th>
            </tr>
          </thead>
          <tbody>
            {isLoading
              ? Array.from({ length: 4 }, (_, index) => <SkeletonRow key={index} columns={8} />)
              : rows.map((entry) => (
                  <Tr key={entry.documentId}>
                    <Td className="font-medium">
                      <Link to={`/documents/${entry.documentId}`} className="text-brand-700 hover:underline">
                        {entry.docNumber}
                      </Link>
                      <span className="block text-xs font-normal text-neutral-500">{entry.title}</span>
                    </Td>
                    <Td>{entry.distributionRoleIds.map(roleName).join(', ') || '—'}</Td>
                    <Td>{entry.distributionDepartmentIds.map(departmentName).join(', ') || '—'}</Td>
                    <Td>{entry.totalAssigned}</Td>
                    <Td>{entry.totalCompleted}</Td>
                    <Td className={entry.totalOverdue > 0 ? 'font-semibold text-danger-600' : ''}>{entry.totalOverdue}</Td>
                    <Td>{entry.totalAssessmentAttempts}</Td>
                    <Td className={entry.totalAssessmentFailedMaxAttempts > 0 ? 'font-semibold text-danger-600' : ''}>
                      {entry.totalAssessmentFailedMaxAttempts}
                    </Td>
                  </Tr>
                ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
