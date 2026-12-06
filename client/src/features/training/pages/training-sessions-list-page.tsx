import { useQuery } from '@tanstack/react-query';
import { GraduationCap } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ButtonLink } from '../../../components/ui/button';
import { EmptyState } from '../../../components/ui/empty-state';
import { ExportAuditButton } from '../../../components/ui/export-audit-button';
import { SearchInput } from '../../../components/ui/form-controls';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { fetchTrainingSessionList } from '../../../lib/training-api';
import { formatDateTime } from '../../../lib/tenant-time';

// TRN-8: trainer-led session register (SPEC.md §7.2).
export function TrainingSessionsListPage() {
  const [search, setSearch] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['training-sessions', search],
    queryFn: () => fetchTrainingSessionList({ search: search || undefined, limit: 50 }),
  });

  const rows = data?.data ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Trainer-led sessions"
        actions={
          <>
            <ExportAuditButton entityType="TrainingSession" label="Export audit history" />
            <ButtonLink to="/training/sessions/new" variant="primary">
              New session
            </ButtonLink>
          </>
        }
      />

      <SearchInput
        aria-label="Search sessions"
        placeholder="Search title, trainer, or code…"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        className="w-64"
      />

      {!isLoading && rows.length === 0 ? (
        <EmptyState icon={GraduationCap} title="No trainer-led sessions match these filters." />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Code</Th>
              <Th>Title</Th>
              <Th>Trainer</Th>
              <Th>Scheduled</Th>
              <Th>Location</Th>
              <Th>Attendees</Th>
            </tr>
          </thead>
          <tbody>
            {isLoading
              ? Array.from({ length: 5 }, (_, index) => <SkeletonRow key={index} columns={6} />)
              : rows.map((session) => (
                  <Tr key={session.id}>
                    <Td className="font-medium">
                      <Link to={`/training/sessions/${session.id}`} className="text-brand-700 hover:underline">
                        {session.sessionCode}
                      </Link>
                    </Td>
                    <Td>{session.title}</Td>
                    <Td>{session.trainerName}</Td>
                    <Td>{formatDateTime(session.scheduledAt)}</Td>
                    <Td>{session.location ?? '—'}</Td>
                    <Td>{session.attendeeCount}</Td>
                  </Tr>
                ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
