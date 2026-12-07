import { SignatureMeaning, type TrainingAssignmentData } from '@pharmaqms/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { useState } from 'react';
import { Button } from '../../../components/ui/button';
import { Card } from '../../../components/ui/card';
import { PageHeader } from '../../../components/ui/page-header';
import { SignatureDialog } from '../../../components/ui/signature-dialog';
import { extractErrorMessage } from '../../../lib/api-error';
import { completeTrainingAssignment, fetchMyTrainingAssignments, openAssignedDocument } from '../../../lib/training-api';
import { TrainingAssessmentQuiz } from '../components/training-assessment-quiz';
import { formatDate, formatDateTime } from '../../../lib/tenant-time';

// TRN-2: read-and-understood flow, mobile-first (SPEC §7.2 "works on mobile") — narrow card
// layout rather than a wide table so it renders equally well on a phone or the desktop shell.
export function MyTrainingsPage() {
  const queryClient = useQueryClient();
  const { data: assignments, isLoading } = useQuery({
    queryKey: ['my-trainings'],
    queryFn: fetchMyTrainingAssignments,
  });

  const [error, setError] = useState<string | null>(null);
  const [signingAssignmentId, setSigningAssignmentId] = useState<string | null>(null);
  const [quizAssignmentId, setQuizAssignmentId] = useState<string | null>(null);
  const [openingAssignmentId, setOpeningAssignmentId] = useState<string | null>(null);

  // TRN-2: open the assigned version's document; signing is offered once it has been opened.
  async function handleOpen(assignment: TrainingAssignmentData): Promise<void> {
    setOpeningAssignmentId(assignment.id);
    try {
      await openAssignedDocument(assignment);
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ['my-trainings'] });
    } catch (err) {
      setError(
        isAxiosError(err) && err.response?.status === 403
          ? 'You do not have permission to view documents. Ask your administrator to give your role Documents view access.'
          : (extractErrorMessage(err) ?? 'The document could not be opened.'),
      );
    } finally {
      setOpeningAssignmentId(null);
    }
  }

  async function handleSign(signingToken: string): Promise<void> {
    if (!signingAssignmentId) return;
    try {
      await completeTrainingAssignment(signingAssignmentId, signingToken);
      setSigningAssignmentId(null);
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['my-trainings'] });
    } catch (err) {
      setSigningAssignmentId(null);
      setError(extractErrorMessage(err) ?? 'Failed to complete training.');
    }
  }

  const pending = (assignments ?? []).filter((a) => a.status === 'pending');
  const completed = (assignments ?? []).filter((a) => a.status === 'completed');

  return (
    <div className="mx-auto max-w-md space-y-4">
      <PageHeader title="My Trainings" />
      {error && <p className="text-sm text-danger-600">{error}</p>}

      {isLoading ? (
        <p className="text-sm text-neutral-500">Loading…</p>
      ) : pending.length === 0 ? (
        <p className="text-sm text-neutral-500">Nothing pending — you&apos;re up to date.</p>
      ) : (
        <ul className="space-y-3">
          {pending.map((assignment) => (
            <li key={assignment.id}>
              <Card className={assignment.isOverdue ? 'border-danger-300 bg-danger-50' : undefined}>
                <p className="text-xs uppercase tracking-wide text-neutral-400">{assignment.docNumber}</p>
                <p className="font-medium text-neutral-900">{assignment.documentTitle}</p>
                <p className="text-sm text-neutral-600">Version {assignment.versionLabel}</p>
                {assignment.dueDate && (
                  <p className={`mt-1 text-xs ${assignment.isOverdue ? 'font-semibold text-danger-600' : 'text-neutral-500'}`}>
                    {assignment.isOverdue ? 'Overdue' : 'Due'} {formatDate(assignment.dueDate)}
                  </p>
                )}
                {/* TRN-2: step 1 — open the document (again after it moves to a new version). */}
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => void handleOpen(assignment)}
                  isLoading={openingAssignmentId === assignment.id}
                  className="mt-3 w-full"
                >
                  Open document
                </Button>
                {assignment.openedAt && <p className="mt-1 text-xs text-neutral-500">Opened {formatDateTime(assignment.openedAt)}</p>}
                {/* TRN-6: "Retraining required" is derived — an attempt exists but hasn't passed yet. */}
                {assignment.assessment && assignment.assessment.attemptCount > 0 && !assignment.assessment.passed && (
                  <p className="mt-1 text-xs font-semibold text-warning-600">
                    Retraining required — best score {assignment.assessment.bestScorePercentage}%
                    {assignment.assessment.maxAttemptsReached && ' (max attempts reached — contact your department head)'}
                  </p>
                )}
                {assignment.assessment && !assignment.assessment.passed ? (
                  <Button
                    type="button"
                    variant="primary"
                    disabled={assignment.assessment.maxAttemptsReached}
                    onClick={() => setQuizAssignmentId(assignment.id)}
                    className="mt-3 w-full"
                  >
                    Take assessment
                  </Button>
                ) : (
                  <>
                    <Button
                      type="button"
                      variant="primary"
                      disabled={!assignment.openedAt}
                      onClick={() => setSigningAssignmentId(assignment.id)}
                      className="mt-3 w-full"
                    >
                      I have read and understood this document
                    </Button>
                    {!assignment.openedAt && <p className="mt-1 text-xs text-neutral-500">Open the document before signing.</p>}
                  </>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}

      {completed.length > 0 && (
        <details className="rounded-lg border border-neutral-200 bg-surface p-4 shadow-card">
          <summary className="cursor-pointer text-sm font-medium text-neutral-700">
            Completed ({completed.length})
          </summary>
          <ul className="mt-2 space-y-1 text-sm text-neutral-600">
            {completed.map((assignment) => (
              <li key={assignment.id}>
                {assignment.docNumber} v{assignment.versionLabel} — {formatDate(assignment.completedAt)}
              </li>
            ))}
          </ul>
        </details>
      )}

      {signingAssignmentId && (
        <SignatureDialog
          meaning={SignatureMeaning.TRAINED_READ_AND_UNDERSTOOD}
          onSign={handleSign}
          onCancel={() => setSigningAssignmentId(null)}
        />
      )}

      {quizAssignmentId && (
        <TrainingAssessmentQuiz
          assignmentId={quizAssignmentId}
          onPassed={() => setQuizAssignmentId(null)}
          onCancel={() => setQuizAssignmentId(null)}
        />
      )}
    </div>
  );
}
