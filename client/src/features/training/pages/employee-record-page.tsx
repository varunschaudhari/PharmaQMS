import { SIGNATURE_MEANING_LABELS } from '@pharmaqms/shared';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { StatusBadge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { downloadEmployeeTrainingRecordPdf, fetchEmployeeTrainingRecord } from '../../../lib/training-api';
import { TRAINING_ASSIGNMENT_STATUS_TONE, toneFor } from '../../../lib/status-tone';
import { hasUsedEveryAttempt } from '../assessment-status';
import { AllowNewAttemptsButton } from '../components/allow-new-attempts-button';
import { ExternalTrainingPanel } from '../components/external-training-panel';
import { formatDate, formatDateTime } from '../../../lib/tenant-time';

// TRN-4: per-employee training record — "the first thing auditors ask for" (SPEC §7.2).
export function EmployeeRecordPage() {
  const { userId } = useParams<{ userId: string }>();
  const { data: record, isLoading } = useQuery({
    queryKey: ['employee-training-record', userId],
    queryFn: () => fetchEmployeeTrainingRecord(userId as string),
    enabled: Boolean(userId),
  });
  const assignments = record?.data;
  const canAllowNewAttempts = record?.meta.canAllowNewAssessmentAttempts ?? false;

  const employeeName = assignments?.[0]?.userFullName;

  return (
    <div className="space-y-6">
      <PageHeader
        title={employeeName ? `Training record — ${employeeName}` : 'Training record'}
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
            <Th>Signature</Th>
          </tr>
        </thead>
        <tbody>
          {isLoading
            ? Array.from({ length: 4 }, (_, index) => <SkeletonRow key={index} columns={6} />)
            : (assignments ?? []).map((assignment) => (
                <Tr key={assignment.id}>
                  <Td className="font-medium">{assignment.docNumber}</Td>
                  <Td>{assignment.versionLabel}</Td>
                  <Td>
                    <StatusBadge {...toneFor(TRAINING_ASSIGNMENT_STATUS_TONE, assignment.status)} />
                    {/* TRN-1/TRN-3/TRN-5: why the system closed it, and when. */}
                    {assignment.closedReason && (
                      <p className="mt-1 text-xs text-neutral-500">
                        {assignment.closedReason}
                        {assignment.closedAt && ` (${formatDate(assignment.closedAt)})`}
                      </p>
                    )}
                    {/* TRN-6: every assessment attempt failed — QA or the department head can reopen it. */}
                    {hasUsedEveryAttempt(assignment) && (
                      <div className="mt-1 space-y-1">
                        <p className="text-xs text-danger-600">Every assessment attempt used without a pass</p>
                        {canAllowNewAttempts && <AllowNewAttemptsButton assignment={assignment} />}
                      </div>
                    )}
                  </Td>
                  <Td>{formatDate(assignment.assignedAt)}</Td>
                  <Td>{assignment.completedAt ? formatDate(assignment.completedAt) : '—'}</Td>
                  {/* PLT-3 (SPEC §5.2): the signature manifest on screen, as on the printed record. */}
                  <Td>
                    {assignment.signature ? (
                      <div>
                        <span className="font-medium text-neutral-900">{assignment.signature.userFullName}</span>
                        <span className="text-neutral-500"> · {formatDateTime(assignment.signature.signedAt)}</span>
                        <div className="text-xs text-neutral-500">{SIGNATURE_MEANING_LABELS[assignment.signature.meaning]}</div>
                      </div>
                    ) : (
                      '—'
                    )}
                  </Td>
                </Tr>
              ))}
        </tbody>
      </Table>

      <ExternalTrainingPanel userId={userId as string} />
    </div>
  );
}
