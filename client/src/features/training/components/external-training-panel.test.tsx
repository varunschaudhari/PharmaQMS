import type { PermissionKey } from '@pharmaqms/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../../auth/context/auth-context';
import { signFakeAccessTokenForTest } from '../../../lib/jwt.test-helpers';
import { ExternalTrainingPanel } from './external-training-panel';

const { fetchExternalTrainingRecords, recordExternalTraining, openExternalTrainingCertificate } = vi.hoisted(() => ({
  fetchExternalTrainingRecords: vi.fn(),
  recordExternalTraining: vi.fn(),
  openExternalTrainingCertificate: vi.fn(),
}));
vi.mock('../../../lib/training-api', () => ({
  fetchExternalTrainingRecords,
  recordExternalTraining,
  openExternalTrainingCertificate,
}));

function renderPanel(permissions: PermissionKey[]) {
  localStorage.clear();
  localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ permissions }));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider>
      <QueryClientProvider client={queryClient}>
        <ExternalTrainingPanel userId="user-1" />
      </QueryClientProvider>
    </AuthProvider>,
  );
}

describe('TRN-7 ExternalTrainingPanel', () => {
  it('TRN-7: an employee with no training:edit sees records read-only (no record form)', async () => {
    fetchExternalTrainingRecords.mockResolvedValue([
      { id: 'r1', tenantId: 't1', userId: 'user-1', title: 'GMP Induction Training', trainingProvider: 'ABC Institute', trainingDate: '2026-01-15T00:00:00.000Z', certificateFileName: 'induction.pdf', certificateContentType: 'application/pdf', notes: null, recordedByUserId: 'qa-1', createdAt: '2026-01-15T00:00:00.000Z' },
    ]);
    renderPanel([]);

    await waitFor(() => expect(screen.getByText('GMP Induction Training')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Record training event' })).not.toBeInTheDocument();
  });

  it('TRN-7: QA (training:edit) records a classroom/external training event', async () => {
    const user = userEvent.setup();
    fetchExternalTrainingRecords.mockResolvedValue([]);
    recordExternalTraining.mockResolvedValue({});
    renderPanel(['training:edit']);

    await waitFor(() => expect(screen.getByRole('button', { name: 'Record training event' })).toBeInTheDocument());
    await user.type(screen.getByPlaceholderText('Title (e.g. GMP Induction Training)'), 'GMP Induction Training');
    await user.type(screen.getByPlaceholderText('Provider / institute'), 'ABC Training Institute');
    await user.type(screen.getByLabelText('Training date'), '2026-01-15');
    const certificateFile = new File(['certificate'], 'induction.pdf', { type: 'application/pdf' });
    await user.upload(screen.getByLabelText('Certificate (required)'), certificateFile);
    await user.click(screen.getByRole('button', { name: 'Record training event' }));

    await waitFor(() =>
      expect(recordExternalTraining).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({ title: 'GMP Induction Training', trainingProvider: 'ABC Training Institute', trainingDate: '2026-01-15', certificate: certificateFile }),
      ),
    );
  });

  it('TRN-7: opens the certificate for an existing record', async () => {
    const user = userEvent.setup();
    fetchExternalTrainingRecords.mockResolvedValue([
      { id: 'r1', tenantId: 't1', userId: 'user-1', title: 'External GMP Refresher', trainingProvider: 'XYZ Academy', trainingDate: '2026-02-01T00:00:00.000Z', certificateFileName: 'refresher.pdf', certificateContentType: 'application/pdf', notes: null, recordedByUserId: 'qa-1', createdAt: '2026-02-01T00:00:00.000Z' },
    ]);
    renderPanel(['training:edit']);

    await waitFor(() => expect(screen.getByRole('button', { name: 'View certificate' })).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'View certificate' }));

    expect(openExternalTrainingCertificate).toHaveBeenCalledWith('user-1', 'r1');
  });
});
