import { useQuery } from '@tanstack/react-query';
import { SprayCan } from 'lucide-react';
import { Link } from 'react-router-dom';
import { StatusBadge } from '../../../components/ui/badge';
import { EmptyState } from '../../../components/ui/empty-state';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { fetchRoomCleaningDue } from '../../../lib/room-api';
import { formatDueRelative } from '../../../lib/relative-time';
import { CALIBRATION_STATUS_TONE, toneFor } from '../../../lib/status-tone';
import { formatDate } from '../../../lib/tenant-time';

// QRX-1: QA-facing overdue-room-cleaning dashboard.
export function RoomCleaningDuePage() {
  const { data: due, isLoading } = useQuery({ queryKey: ['room-cleaning-due'], queryFn: fetchRoomCleaningDue });
  const rows = due ?? [];

  return (
    <div className="space-y-6">
      <PageHeader title="Room cleaning due" />

      {!isLoading && rows.length === 0 ? (
        <EmptyState icon={SprayCan} title="No rooms are due or overdue for cleaning." />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Room</Th>
              <Th>Status</Th>
              <Th>Next due</Th>
            </tr>
          </thead>
          <tbody>
            {isLoading
              ? Array.from({ length: 4 }, (_, index) => <SkeletonRow key={index} columns={3} />)
              : rows.map((entry) => (
                  <Tr key={entry.roomId}>
                    <Td>
                      <Link to={`/rooms/${entry.roomId}`} className="text-brand-700 hover:underline">
                        {entry.roomCode} — {entry.roomName}
                      </Link>
                    </Td>
                    <Td>
                      <StatusBadge {...toneFor(CALIBRATION_STATUS_TONE, entry.cleaningStatus)} />
                    </Td>
                    <Td>
                      {formatDate(entry.nextDueDate)} <span className="text-neutral-400">({formatDueRelative(entry.nextDueDate)})</span>
                    </Td>
                  </Tr>
                ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
