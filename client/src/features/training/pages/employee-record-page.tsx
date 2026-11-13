import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { StatusBadge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { downloadEmployeeTrainingRecordPdf, fetchEmployeeTrainingRecord } from '../../../lib/training-api';
import { TRAINING_ASSIGNMENT_STATUS_TONE, toneFor } from '../../../lib/status-tone';
import { ExternalTrainingPanel } from '../components/external-training-panel';
import { formatDate } from '../../../lib/tenant-time';

// TRN-4: per-employee training record — "the first thing auditors ask for" (SPEC §7.2).
export function EmployeeRecordPage() {
  const { userId } = useParams<{ userId: string }>();
  const { data: assignments, isLoading } = useQuery({
    queryKey: ['employee-training-record', userId],
    queryFn: () => fetchEmployeeTrainingRecord(userId as string),
    enabled: Boolean(userId),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Training record"
        actions={
          <Button type="button" variant="secondary" onClick={() => void downloadEmployeeTrainingRecordPdf(userId as string)}>
            Download PDF
          </Button>
        }
      />

      <Table>
        <thead>
          <tr>
            <Th>Document</Th>
            <Th>Version</Th>
            <Th>Status</Th>
            <Th>Assigned</Th>
            <Th>Completed</Th>
          </tr>
        </thead>
        <tbody>
          {isLoading
            ? Array.from({ length: 4 }, (_, index) => <SkeletonRow key={index} columns={5} />)
            : (assignments ?? []).map((assignment) => (
                <Tr key={assignment.id}>
                  <Td className="font-medium">{assignment.docNumber}</Td>
                  <Td>{assignment.versionLabel}</Td>
                  <Td>
                    <StatusBadge {...toneFor(TRAINING_ASSIGNMENT_STATUS_TONE, assignment.status)} />
                  </Td>
                  <Td>{formatDate(assignment.assignedAt)}</Td>
                  <Td>{assignment.completedAt ? formatDate(assignment.completedAt) : '—'}</Td>
                </Tr>
              ))}
        </tbody>
      </Table>

      <ExternalTrainingPanel userId={userId as string} />
    </div>
  );
}
