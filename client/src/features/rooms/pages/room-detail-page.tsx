import { ROOM_STATUS_TRANSITIONS, RoomStatus } from '@pharmaqms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { Button, ButtonLink } from '../../../components/ui/button';
import { Card, CardHeader } from '../../../components/ui/card';
import { Textarea } from '../../../components/ui/form-controls';
import { HistoryTab } from '../../../components/ui/history-tab';
import { PageHeader } from '../../../components/ui/page-header';
import { extractErrorMessage } from '../../../lib/api-error';
import { downloadRoomLabel, fetchRoom, transitionRoomStatus } from '../../../lib/room-api';
import { ROOM_STATUS_TONE, toneFor } from '../../../lib/status-tone';
import { RoomCleaningPanel } from '../components/room-cleaning-panel';

const CLASSIFICATION_LABELS: Record<string, string> = {
  general: 'General',
  controlled: 'Controlled',
};

// QRX-1: room detail — metadata, QR label downloads, status transitions (explicit map, never a
// direct field write), cleaning schedule/log, and the mandatory HistoryTab.
export function RoomDetailPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  const { data: room, isLoading } = useQuery({
    queryKey: ['room', id],
    queryFn: () => fetchRoom(id as string),
    enabled: Boolean(id),
  });

  const transitionMutation = useMutation({
    mutationFn: (status: RoomStatus) => transitionRoomStatus(id as string, { status, reason: reason.trim() }),
    onSuccess: () => {
      setReason('');
      void queryClient.invalidateQueries({ queryKey: ['room', id] });
      void queryClient.invalidateQueries({ queryKey: ['audit-history', 'Room', id] });
    },
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to change status.'),
  });

  if (isLoading || !room) {
    return <p className="text-sm text-neutral-500">Loading…</p>;
  }

  const allowedTransitions = ROOM_STATUS_TRANSITIONS[room.status] ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        backTo={{ to: '/rooms', label: 'Rooms / Areas' }}
        eyebrow={`${room.roomCode} — ${toneFor(ROOM_STATUS_TONE, room.status).label}`}
        title={room.name}
        description={
          <>
            {room.block ? `${room.block} — ` : ''}
            {CLASSIFICATION_LABELS[room.classification] ?? room.classification}
          </>
        }
        actions={
          room.qr && (
            <>
              <Button type="button" variant="secondary" onClick={() => void downloadRoomLabel(room.qr!.code, 'single')}>
                Single label PDF
              </Button>
              <Button type="button" variant="secondary" onClick={() => void downloadRoomLabel(room.qr!.code, 'a4')}>
                A4 sheet PDF
              </Button>
              <ButtonLink to={`/s/${room.qr.code}`} variant="secondary">
                Open mobile view
              </ButtonLink>
            </>
          )
        }
      />

      {error && <p className="text-sm text-danger-600">{error}</p>}

      {allowedTransitions.length > 0 && (
        <Card>
          <CardHeader title="Change status" />
          <Textarea
            aria-label="Reason for status change"
            placeholder="Reason for this status change (required — recorded in the audit trail)…"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={2}
            className="mt-2"
          />
          <div className="mt-2 flex gap-2">
            {allowedTransitions.map((status) => {
              // Iron Rule 3: Retired is terminal — no un-retiring, a room brought back into
              // service is a new record. A native confirm() adds a deliberate extra click of
              // friction before this irreversible transition.
              const isTerminal = status === RoomStatus.RETIRED;
              return (
                <Button
                  key={status}
                  type="button"
                  variant={isTerminal ? 'danger' : 'secondary'}
                  onClick={() => {
                    if (isTerminal && !window.confirm('Retire this room? This cannot be undone — a room brought back into service must be entered as a new record.')) {
                      return;
                    }
                    transitionMutation.mutate(status);
                  }}
                  // SPEC §5.1: a status change on a live record needs a reason.
                  disabled={transitionMutation.isPending || !reason.trim()}
                >
                  {toneFor(ROOM_STATUS_TONE, status).label}
                </Button>
              );
            })}
          </div>
        </Card>
      )}

      <RoomCleaningPanel roomId={room.id} />

      <Card>
        <HistoryTab entityType="Room" entityId={room.id} />
      </Card>
    </div>
  );
}
