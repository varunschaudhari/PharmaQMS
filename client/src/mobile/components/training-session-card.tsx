import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { extractErrorMessage } from '../../lib/api-error';
import { fetchTrainingSessionScanView, markTrainingSessionAttendance } from '../../lib/training-api';
import { formatDateTime } from '../../lib/tenant-time';

// TRN-8: the scan-to-attendance view (SPEC.md §7.2) — "attendee scans session QR to mark
// presence." Needs only authentication, same EQP-6/QRX-1/QRX-2 precedent (the scan itself is the
// access control) — there is no separate permission gate on marking one's own attendance.
export function TrainingSessionCard({ sessionId }: { sessionId: string }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  const { data: card, isLoading } = useQuery({
    queryKey: ['training-session-scan-view', sessionId],
    queryFn: () => fetchTrainingSessionScanView(sessionId),
  });

  const markMutation = useMutation({
    mutationFn: () => markTrainingSessionAttendance(sessionId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['training-session-scan-view', sessionId] }),
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to mark your attendance.'),
  });

  if (isLoading || !card) {
    return <p className="text-sm text-neutral-500">Loading session…</p>;
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-neutral-200 bg-surface p-4 shadow-sm">
        <p className="text-xs uppercase tracking-wide text-neutral-400">{card.sessionCode}</p>
        <h1 className="text-lg font-semibold text-neutral-900">{card.title}</h1>
        <p className="text-sm text-neutral-600">
          Trainer: {card.trainerName}
          {card.location ? ` — ${card.location}` : ''}
        </p>
        <p className="text-sm text-neutral-600">{formatDateTime(card.scheduledAt)}</p>
        <p className="mt-2 text-sm">
          <span className="font-medium">{card.attendeeCount}</span> attendee{card.attendeeCount === 1 ? '' : 's'} checked in
        </p>
      </div>

      {error && <p className="text-sm text-danger-600">{error}</p>}

      {card.hasCheckedIn ? (
        <div className="rounded-lg border-2 border-success-500 bg-success-50 p-6 text-center shadow-sm">
          <p className="text-2xl font-bold text-success-600">✔ You&apos;re checked in</p>
        </div>
      ) : !card.checkInOpen ? (
        // TRN-8: check-in is open from 30 minutes before the start until the end of that day.
        <p className="rounded-lg border border-neutral-200 bg-neutral-50 p-4 text-center text-sm text-neutral-700">
          {Date.parse(card.checkInOpensAt) > Date.now()
            ? `Check-in opens at ${formatDateTime(card.checkInOpensAt)}.`
            : `Check-in closed at ${formatDateTime(card.checkInClosesAt)}.`}
        </p>
      ) : (
        <button
          type="button"
          onClick={() => {
            setError(null);
            markMutation.mutate();
          }}
          disabled={markMutation.isPending}
          className="min-h-[44px] w-full rounded bg-brand-600 px-3 py-3 text-sm font-medium text-white disabled:opacity-50"
        >
          Mark my attendance
        </button>
      )}
    </div>
  );
}
