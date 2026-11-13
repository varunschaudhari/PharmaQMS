import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { Button, ButtonLink } from '../../../components/ui/button';
import { Card, CardHeader } from '../../../components/ui/card';
import { HistoryTab } from '../../../components/ui/history-tab';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { downloadTrainingSessionLabel, fetchTrainingSession, fetchTrainingSessionAttendees } from '../../../lib/training-api';
import { formatDateTime } from '../../../lib/tenant-time';

// TRN-8: session detail — metadata, QR label downloads, and the attendee roster (the proof of
// attendance an auditor asks for), plus the mandatory HistoryTab.
export function TrainingSessionDetailPage() {
  const { id } = useParams<{ id: string }>();

  const { data: session, isLoading } = useQuery({
    queryKey: ['training-session', id],
    queryFn: () => fetchTrainingSession(id as string),
    enabled: Boolean(id),
  });

  const { data: attendees, isLoading: isLoadingAttendees } = useQuery({
    queryKey: ['training-session-attendees', id],
    queryFn: () => fetchTrainingSessionAttendees(id as string),
    enabled: Boolean(id),
  });

  if (isLoading || !session) {
    return <p className="text-sm text-neutral-500">Loading…</p>;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        backTo={{ to: '/training/sessions', label: 'Trainer-led sessions' }}
        eyebrow={`${session.sessionCode} — ${formatDateTime(session.scheduledAt)}`}
        title={session.title}
        description={
          <>
            Trainer: {session.trainerName}
            {session.location ? ` — ${session.location}` : ''}
          </>
        }
        actions={
          session.qr && (
            <>
              <Button type="button" variant="secondary" onClick={() => void downloadTrainingSessionLabel(session.qr!.code, 'single')}>
                Single label PDF
              </Button>
              <Button type="button" variant="secondary" onClick={() => void downloadTrainingSessionLabel(session.qr!.code, 'a4')}>
                A4 sheet PDF
              </Button>
              <ButtonLink to={`/s/${session.qr.code}`} variant="secondary">
                Open mobile view
              </ButtonLink>
            </>
          )
        }
      />

      <Card>
        <CardHeader title={`Attendees (${session.attendeeCount})`} description="Attendees mark their own presence by scanning the session's QR code." />
        <Table>
          <thead>
            <tr>
              <Th>Name</Th>
              <Th>Checked in</Th>
            </tr>
          </thead>
          <tbody>
            {isLoadingAttendees ? (
              Array.from({ length: 3 }, (_, index) => <SkeletonRow key={index} columns={2} />)
            ) : (attendees ?? []).length === 0 ? (
              <tr>
                <Td colSpan={2}>No attendees have checked in yet.</Td>
              </tr>
            ) : (
              (attendees ?? []).map((attendance) => (
                <Tr key={attendance.id}>
                  <Td className="font-medium">{attendance.userFullName}</Td>
                  <Td>{formatDateTime(attendance.checkedInAt)}</Td>
                </Tr>
              ))
            )}
          </tbody>
        </Table>
      </Card>

      <Card>
        <HistoryTab entityType="TrainingSession" entityId={session.id} />
      </Card>
    </div>
  );
}
