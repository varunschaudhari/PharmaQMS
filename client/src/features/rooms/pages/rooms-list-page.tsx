import { RoomStatus } from '@pharmaqms/shared';
import { useQuery } from '@tanstack/react-query';
import { DoorOpen } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { StatusBadge } from '../../../components/ui/badge';
import { ButtonLink } from '../../../components/ui/button';
import { EmptyState } from '../../../components/ui/empty-state';
import { ExportAuditButton } from '../../../components/ui/export-audit-button';
import { SearchInput } from '../../../components/ui/form-controls';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { fetchRoomList } from '../../../lib/room-api';
import { ROOM_STATUS_TONE, toneFor } from '../../../lib/status-tone';

const STATUS_CHIPS: Array<{ value: RoomStatus | ''; label: string }> = [
  { value: '', label: 'All' },
  { value: RoomStatus.ACTIVE, label: 'Active' },
  { value: RoomStatus.RETIRED, label: 'Retired' },
];

const CLASSIFICATION_LABELS: Record<string, string> = {
  general: 'General',
  controlled: 'Controlled',
};

// QRX-1: room/area register (SPEC.md §7.4).
export function RoomsListPage() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<RoomStatus | ''>('');

  const { data, isLoading } = useQuery({
    queryKey: ['rooms', search, status],
    queryFn: () => fetchRoomList({ search: search || undefined, status: status || undefined, limit: 50 }),
  });

  const rows = data?.data ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Rooms / Areas"
        actions={
          <>
            <ExportAuditButton entityType="Room" label="Export audit history" />
            <ButtonLink to="/rooms/new" variant="primary">
              New room
            </ButtonLink>
          </>
        }
      />

      <SearchInput
        aria-label="Search rooms"
        placeholder="Search code or name…"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        className="w-64"
      />

      <div role="group" aria-label="Filter by status" className="flex flex-wrap gap-2">
        {STATUS_CHIPS.map((chip) => (
          <button
            key={chip.value}
            type="button"
            onClick={() => setStatus(chip.value)}
            aria-pressed={status === chip.value}
            className={`rounded-full px-3 py-1 text-xs font-medium ${
              status === chip.value ? 'bg-brand-600 text-white' : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
            }`}
          >
            {chip.label}
          </button>
        ))}
      </div>

      {!isLoading && rows.length === 0 ? (
        <EmptyState icon={DoorOpen} title="No rooms match these filters." />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Code</Th>
              <Th>Name</Th>
              <Th>Block</Th>
              <Th>Classification</Th>
              <Th>Status</Th>
            </tr>
          </thead>
          <tbody>
            {isLoading
              ? Array.from({ length: 5 }, (_, index) => <SkeletonRow key={index} columns={5} />)
              : rows.map((room) => (
                  <Tr key={room.id}>
                    <Td className="font-medium">
                      <Link to={`/rooms/${room.id}`} className="text-brand-700 hover:underline">
                        {room.roomCode}
                      </Link>
                    </Td>
                    <Td>{room.name}</Td>
                    <Td>{room.block ?? '—'}</Td>
                    <Td>{CLASSIFICATION_LABELS[room.classification] ?? room.classification}</Td>
                    <Td>
                      <StatusBadge {...toneFor(ROOM_STATUS_TONE, room.status)} />
                    </Td>
                  </Tr>
                ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
