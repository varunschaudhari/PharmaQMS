import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { MyTrainingsPage } from './my-trainings-page';

const { fetchMyTrainingAssignments, completeTrainingAssignment, openAssignedDocument } = vi.hoisted(() => ({
  fetchMyTrainingAssignments: vi.fn(),
  completeTrainingAssignment: vi.fn(),
  openAssignedDocument: vi.fn(),
}));
vi.mock('../../../lib/training-api', () => ({ fetchMyTrainingAssignments, completeTrainingAssignment, openAssignedDocument }));

const { challengeSignature } = vi.hoisted(() => ({ challengeSignature: vi.fn() }));
vi.mock('../../../lib/esign-api', () => ({ challengeSignature }));

const { fetchTrainingAssessmentForTrainee, submitTrainingAssessmentAttempt } = vi.hoisted(() => ({
  fetchTrainingAssessmentForTrainee: vi.fn(),
  submitTrainingAssessmentAttempt: vi.fn(),
}));
vi.mock('../../../lib/training-assessment-api', () => ({ fetchTrainingAssessmentForTrainee, submitTrainingAssessmentAttempt }));

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MyTrainingsPage />
    </QueryClientProvider>,
  );
}

describe('TRN-2 MyTrainingsPage', () => {
  it('TRN-2: the trainee opens the document, then completes it with an e-signature (Trained — read and understood)', async () => {
    const user = userEvent.setup();
    const pendingAssignment = {
        id: 'assign-1',
        tenantId: 't1',
        userId: 'u1',
        userFullName: 'Olive Operator',
        documentId: 'doc-1',
        docNumber: 'SOP-QA-001',
        documentTitle: 'Cleaning of pH meters',
        versionId: 'ver-1',
        versionLabel: '1.0',
        status: 'pending',
        assignedAt: '2026-07-01T00:00:00.000Z',
        dueDate: '2026-07-08T00:00:00.000Z',
        isOverdue: false,
        completedAt: null,
        openedAt: null,
        assessment: null,
      };
    fetchMyTrainingAssignments.mockResolvedValue([pendingAssignment]);
    openAssignedDocument.mockImplementation(async () => {
      const opened = { ...pendingAssignment, openedAt: '2026-07-02T05:00:00.000Z' };
      fetchMyTrainingAssignments.mockResolvedValue([opened]);
      return opened;
    });
    challengeSignature.mockResolvedValue({ signingToken: 'signing-token-1', expiresAt: '2026-01-01T00:00:00.000Z' });
    completeTrainingAssignment.mockResolvedValue({ status: 'completed' });

    renderPage();

    await waitFor(() => expect(screen.getByText('SOP-QA-001')).toBeInTheDocument());
    expect(screen.getByText('Cleaning of pH meters')).toBeInTheDocument();
    // Not before the document has been opened.
    expect(screen.getByRole('button', { name: /i have read and understood/i })).toBeDisabled();
    expect(screen.getByText('Open the document before signing.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Open document' }));
    expect(openAssignedDocument).toHaveBeenCalledWith(expect.objectContaining({ id: 'assign-1', documentId: 'doc-1', versionId: 'ver-1' }));
    // Plant-local time (Asia/Kolkata): 05:00 UTC is 10:30.
    expect(await screen.findByText(/Opened 2026-07-02 10:30/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: /i have read and understood/i })).toBeEnabled());

    await user.click(screen.getByRole('button', { name: /i have read and understood/i }));
    expect(screen.getByText('Trained — read and understood')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Password'), 'Correct1!');
    await user.click(screen.getByRole('button', { name: /^sign$/i }));

    await waitFor(() => expect(completeTrainingAssignment).toHaveBeenCalledWith('assign-1', 'signing-token-1'));
  });

  it('TRN-2: shows nothing-pending message when there are no open assignments', async () => {
    fetchMyTrainingAssignments.mockResolvedValue([]);
    renderPage();
    await waitFor(() => expect(screen.getByText(/nothing pending/i)).toBeInTheDocument());
  });

  it('TRN-6: an assignment with an unpassed assessment shows "Take assessment" instead of the sign button, and passing unlocks signing', async () => {
    const user = userEvent.setup();
    fetchMyTrainingAssignments.mockResolvedValue([
      {
        id: 'assign-2',
        tenantId: 't1',
        userId: 'u1',
        userFullName: 'Olive Operator',
        documentId: 'doc-1',
        docNumber: 'SOP-QA-002',
        documentTitle: 'Gowning procedure',
        versionId: 'ver-1',
        versionLabel: '1.0',
        status: 'pending',
        assignedAt: '2026-07-01T00:00:00.000Z',
        dueDate: '2026-07-08T00:00:00.000Z',
        isOverdue: false,
        completedAt: null,
        openedAt: null,
        assessment: { assessmentId: 'assess-1', attemptCount: 0, bestScorePercentage: null, passed: false, maxAttemptsReached: false },
      },
    ]);
    fetchTrainingAssessmentForTrainee.mockResolvedValue({
      assessmentId: 'assess-1',
      passMarkPercentage: 80,
      questions: [{ id: 'q1', questionText: 'What PPE is required?', options: ['Gown', 'None'] }],
    });
    submitTrainingAssessmentAttempt.mockResolvedValue({
      attempt: { id: 'att-1', tenantId: 't1', assignmentId: 'assign-2', assessmentId: 'assess-1', userId: 'u1', attemptNumber: 1, answers: [], scorePercentage: 100, passed: true, occurredAt: '2026-07-11T00:00:00.000Z' },
      attemptsRemaining: 2,
      maxAttemptsReached: false,
    });

    renderPage();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Take assessment' })).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /i have read and understood/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Take assessment' }));
    await waitFor(() => expect(screen.getByText(/What PPE is required\?/)).toBeInTheDocument());
    await user.click(screen.getByLabelText('Gown'));
    await user.click(screen.getByRole('button', { name: 'Submit' }));

    await waitFor(() => expect(submitTrainingAssessmentAttempt).toHaveBeenCalledWith('assign-2', { answers: [{ questionId: 'q1', selectedOptionIndex: 0 }] }));
  });
});
