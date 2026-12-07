import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TrainingSessionCard } from './training-session-card';

const { fetchTrainingSessionScanView, markTrainingSessionAttendance } = vi.hoisted(() => ({
  fetchTrainingSessionScanView: vi.fn(),
  markTrainingSessionAttendance: vi.fn(),
}));
vi.mock('../../lib/training-api', () => ({
  fetchTrainingSessionScanView,
  markTrainingSessionAttendance,
}));

function renderCard() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <TrainingSessionCard sessionId="session-1" />
    </QueryClientProvider>,
  );
}

function baseCard(overrides: Record<string, unknown> = {}) {
  return {
    id: 'session-1',
    sessionCode: 'TRS-0001',
    title: 'GMP Awareness Refresher',
    trainerName: 'Quinn QA',
    scheduledAt: '2026-08-05T10:00:00.000Z',
    location: 'Training Room A',
    attendeeCount: 3,
    hasCheckedIn: false,
    checkInOpensAt: '2026-08-05T09:30:00.000Z',
    checkInClosesAt: '2026-08-05T18:29:59.999Z',
    checkInOpen: true,
    ...overrides,
  };
}

describe('TRN-8 TrainingSessionCard', () => {
  it("TRN-8: shows the session details and a 'Mark my attendance' action when not yet checked in", async () => {
    fetchTrainingSessionScanView.mockResolvedValue(baseCard());

    renderCard();

    await waitFor(() => expect(screen.getByText('GMP Awareness Refresher')).toBeInTheDocument());
    expect(screen.getByText('TRS-0001')).toBeInTheDocument();
    expect(screen.getByText(/Trainer: Quinn QA/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark my attendance' })).toBeEnabled();
  });

  it('TRN-8: shows a checked-in confirmation instead of the action once already marked present', async () => {
    fetchTrainingSessionScanView.mockResolvedValue(baseCard({ hasCheckedIn: true }));

    renderCard();

    await waitFor(() => expect(screen.getByText("✔ You're checked in")).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Mark my attendance' })).not.toBeInTheDocument();
  });

  it('TRN-8: outside the check-in window there is no action, only when check-in opens or that it has closed', async () => {
    fetchTrainingSessionScanView.mockResolvedValue(baseCard({ checkInOpen: false }));
    const { unmount } = renderCard();
    // Plant time (Asia/Kolkata): 18:29:59 UTC is 23:59.
    await waitFor(() => expect(screen.getByText('Check-in closed at 2026-08-05 23:59.')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Mark my attendance' })).not.toBeInTheDocument();
    unmount();

    const inAnHour = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    fetchTrainingSessionScanView.mockResolvedValue(baseCard({ checkInOpen: false, checkInOpensAt: inAnHour }));
    renderCard();
    await waitFor(() => expect(screen.getByText(/^Check-in opens at /)).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Mark my attendance' })).not.toBeInTheDocument();
  });

  it('TRN-8: marks attendance when the attendee taps the action', async () => {
    const user = userEvent.setup();
    fetchTrainingSessionScanView.mockResolvedValue(baseCard());
    markTrainingSessionAttendance.mockResolvedValue({});

    renderCard();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Mark my attendance' })).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Mark my attendance' }));

    await waitFor(() => expect(markTrainingSessionAttendance).toHaveBeenCalledWith('session-1'));
  });
});
