import { SignatureMeaning } from '@pharmaqms/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { signFakeAccessTokenForTest } from '../../../lib/jwt.test-helpers';
import { AuthProvider } from '../../auth/context/auth-context';
import { EmployeeRecordPage } from './employee-record-page';

const { fetchEmployeeTrainingRecord, fetchExternalTrainingRecords, allowNewAssessmentAttempts } = vi.hoisted(() => ({
  fetchEmployeeTrainingRecord: vi.fn(),
  fetchExternalTrainingRecords: vi.fn().mockResolvedValue([]),
  allowNewAssessmentAttempts: vi.fn(),
}));
vi.mock('../../../lib/training-api', () => ({
  fetchEmployeeTrainingRecord,
  fetchExternalTrainingRecords,
  allowNewAssessmentAttempts,
  downloadEmployeeTrainingRecordPdf: vi.fn(),
  recordExternalTraining: vi.fn(),
  openExternalTrainingCertificate: vi.fn(),
}));

function row(overrides: Record<string, unknown>) {
  return {
    id: 'assign-1', tenantId: 't1', userId: 'u1', userFullName: 'Olive Operator', documentId: 'doc-1',
    docNumber: 'SOP-QA-001', documentTitle: 'Gowning', versionId: 'ver-1', versionLabel: '1.0', status: 'completed',
    assignedAt: '2026-07-01T00:00:00.000Z', dueDate: null, isOverdue: false, completedAt: '2026-07-03T06:00:00.000Z',
    assessment: null, signature: null, ...overrides,
  };
}

function renderPage() {
  localStorage.clear();
  localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ permissions: ['training:view'] }));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/training/employees/u1']}>
          <Routes>
            <Route path="/training/employees/:userId" element={<EmployeeRecordPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

describe('TRN-4 EmployeeRecordPage', () => {
  it('TRN-4 / PLT-3: names the employee and shows who signed each completed training, with meaning and time', async () => {
    fetchEmployeeTrainingRecord.mockResolvedValue({ meta: { canAllowNewAssessmentAttempts: false }, data: [
      row({
        signature: {
          id: 'sig-1', tenantId: 't1', userId: 'u1', userFullName: 'Olive Operator', meaning: SignatureMeaning.TRAINED_READ_AND_UNDERSTOOD,
          entityType: 'TrainingAssignment', entityId: 'assign-1', snapshotHash: 'h', reason: null, signedAt: '2026-07-03T06:00:00.000Z',
        },
      }),
      row({ id: 'assign-2', versionId: 'ver-2', versionLabel: '2.0', status: 'pending', completedAt: null, signature: null }),
    ] });

    renderPage();

    expect(await screen.findByRole('heading', { level: 1, name: 'Training record — Olive Operator' })).toBeInTheDocument();
    const [, signedRow, pendingRow] = screen.getAllByRole('row');
    expect(within(signedRow).getByText('Olive Operator')).toBeInTheDocument();
    expect(within(signedRow).getByText('Trained — read and understood')).toBeInTheDocument();
    // Plant-local time (Asia/Kolkata): 06:00 UTC is 11:30.
    expect(within(signedRow).getByText(/2026-07-03 11:30/)).toBeInTheDocument();
    expect(within(pendingRow).queryByText('Trained — read and understood')).not.toBeInTheDocument();
    expect(fetchEmployeeTrainingRecord).toHaveBeenCalledWith('u1');
  });

  const failedEveryAttempt = row({
    id: 'assign-3', status: 'pending', completedAt: null,
    assessment: { assessmentId: 'as-1', attemptCount: 3, bestScorePercentage: 40, passed: false, maxAttemptsReached: true },
  });

  it('TRN-6: a viewer the server allows reopens a failed assessment, giving a reason', async () => {
    fetchEmployeeTrainingRecord.mockResolvedValue({ meta: { canAllowNewAssessmentAttempts: true }, data: [failedEveryAttempt] });
    allowNewAssessmentAttempts.mockResolvedValue({ assessmentId: 'as-1', attemptCount: 0, bestScorePercentage: null, passed: false, maxAttemptsReached: false });
    renderPage();

    expect(await screen.findByText('Every assessment attempt used without a pass')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Allow new attempts' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Allow new attempts' });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(/Reason for change/), { target: { value: '  Retrained on the floor  ' } });
    fireEvent.click(confirm);

    await waitFor(() => expect(allowNewAssessmentAttempts).toHaveBeenCalledWith('assign-3', 'Retrained on the floor'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('TRN-1 / TRN-5: training the system closed shows "No longer required" with the reason and date', async () => {
    fetchEmployeeTrainingRecord.mockResolvedValue({
      meta: { canAllowNewAssessmentAttempts: false },
      data: [
        row({
          id: 'assign-4', status: 'not_required', completedAt: null,
          closedAt: '2026-12-07T04:00:00.000Z', closedReason: 'The document is no longer Effective (made obsolete).',
        }),
      ],
    });
    renderPage();

    expect(await screen.findByText('No longer required')).toBeInTheDocument();
    expect(screen.getByText('The document is no longer Effective (made obsolete). (2026-12-07)')).toBeInTheDocument();
  });

  it('TRN-6: other viewers see that every attempt failed, but no button', async () => {
    fetchEmployeeTrainingRecord.mockResolvedValue({ meta: { canAllowNewAssessmentAttempts: false }, data: [failedEveryAttempt] });
    renderPage();

    expect(await screen.findByText('Every assessment attempt used without a pass')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Allow new attempts' })).not.toBeInTheDocument();
  });
});
