import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../../auth/context/auth-context';
import { signFakeAccessTokenForTest } from '../../../lib/jwt.test-helpers';
import { TrainingSessionDetailPage } from './training-session-detail-page';

const { fetchTrainingSession, fetchTrainingSessionAttendees, downloadTrainingSessionLabel } = vi.hoisted(() => ({
  fetchTrainingSession: vi.fn(),
  fetchTrainingSessionAttendees: vi.fn(),
  downloadTrainingSessionLabel: vi.fn(),
}));
vi.mock('../../../lib/training-api', () => ({
  fetchTrainingSession,
  fetchTrainingSessionAttendees,
  downloadTrainingSessionLabel,
}));

const { fetchAuditHistory } = vi.hoisted(() => ({ fetchAuditHistory: vi.fn() }));
vi.mock('../../../lib/audit-api', () => ({ fetchAuditHistory }));

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/training/sessions/session-1']}>
          <Routes>
            <Route path="/training/sessions/:id" element={<TrainingSessionDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

describe('TRN-8 TrainingSessionDetailPage', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ permissions: ['training:view'] }));
    fetchAuditHistory.mockResolvedValue({ data: [], meta: { page: 1, limit: 20, total: 0 } });
  });

  it('TRN-8: shows session metadata, the attendee roster, and downloads the QR label', async () => {
    const user = userEvent.setup();
    fetchTrainingSession.mockResolvedValue({
      id: 'session-1',
      tenantId: 't1',
      sessionCode: 'TRS-0001',
      title: 'GMP Awareness Refresher',
      trainerName: 'Quinn QA',
      scheduledAt: '2026-08-05T10:00:00.000Z',
      location: 'Training Room A',
      attendeeCount: 1,
      qr: { code: 'ABCDE23456', scanUrl: 'http://localhost:5173/s/ABCDE23456' },
      createdByUserId: 'u1',
      createdAt: '2026-08-01T00:00:00.000Z',
    });
    fetchTrainingSessionAttendees.mockResolvedValue([
      { id: 'a1', tenantId: 't1', sessionId: 'session-1', userId: 'u2', userFullName: 'Eve Attendee', checkedInAt: '2026-08-05T10:05:00.000Z' },
    ]);

    renderPage();

    await waitFor(() => expect(screen.getByText('GMP Awareness Refresher')).toBeInTheDocument());
    expect(screen.getByText(/Trainer: Quinn QA/)).toBeInTheDocument();
    expect(await screen.findByText('Eve Attendee')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Single label PDF' }));
    expect(downloadTrainingSessionLabel).toHaveBeenCalledWith('ABCDE23456', 'single');
  });
});
