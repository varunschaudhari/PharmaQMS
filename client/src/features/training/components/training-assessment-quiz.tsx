import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '../../../components/ui/button';
import { Modal } from '../../../components/ui/modal';
import { extractErrorMessage } from '../../../lib/api-error';
import { fetchTrainingAssessmentForTrainee, submitTrainingAssessmentAttempt } from '../../../lib/training-assessment-api';

// TRN-6 (c): mobile-first quiz — operators take these on phones (SPEC.md §7.2). Randomized
// question order (server-side), immediate scoring on submit, pass unlocks the existing TRN-2
// e-sign completion; fail shows the result and remaining attempts right here.
export function TrainingAssessmentQuiz({ assignmentId, onPassed, onCancel }: { assignmentId: string; onPassed: () => void; onCancel: () => void }) {
  const queryClient = useQueryClient();
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<{ passed: boolean; scorePercentage: number; attemptsRemaining: number; maxAttemptsReached: boolean } | null>(null);

  const { data: quiz, isLoading } = useQuery({
    queryKey: ['training-assessment-quiz', assignmentId],
    queryFn: () => fetchTrainingAssessmentForTrainee(assignmentId),
  });

  const submitMutation = useMutation({
    mutationFn: () =>
      submitTrainingAssessmentAttempt(assignmentId, {
        answers: Object.entries(answers).map(([questionId, selectedOptionIndex]) => ({ questionId, selectedOptionIndex })),
      }),
    onSuccess: (result) => {
      setLastResult({
        passed: result.attempt.passed,
        scorePercentage: result.attempt.scorePercentage,
        attemptsRemaining: result.attemptsRemaining,
        maxAttemptsReached: result.maxAttemptsReached,
      });
      void queryClient.invalidateQueries({ queryKey: ['my-trainings'] });
      if (result.attempt.passed) {
        onPassed();
      }
    },
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to submit the assessment.'),
  });

  if (isLoading || !quiz) {
    return (
      <Modal title="Assessment" onClose={onCancel}>
        <p className="text-sm text-neutral-500">Loading assessment…</p>
      </Modal>
    );
  }

  const allAnswered = quiz.questions.every((q) => answers[q.id] !== undefined);

  return (
    <Modal title="Assessment" description={`Pass mark: ${quiz.passMarkPercentage}%`} onClose={onCancel} widthClassName="max-w-md">
      {error && <p className="text-sm text-danger-600">{error}</p>}

      {lastResult && !lastResult.passed && (
        <div className="rounded-md border border-danger-300 bg-danger-50 p-3 text-sm text-danger-700">
          <p className="font-medium">Score: {lastResult.scorePercentage}% — not enough to pass.</p>
          {lastResult.maxAttemptsReached ? (
            <p className="mt-1">No attempts remain — your department head has been notified.</p>
          ) : (
            <p className="mt-1">{lastResult.attemptsRemaining} attempt(s) remaining.</p>
          )}
        </div>
      )}

      {(!lastResult || (!lastResult.passed && !lastResult.maxAttemptsReached)) && (
        <>
          <div className="mt-4 space-y-4">
            {quiz.questions.map((question, index) => (
              <fieldset key={question.id} className="space-y-1">
                <legend className="text-sm font-medium text-neutral-900">
                  {index + 1}. {question.questionText}
                </legend>
                {question.options.map((option, optionIndex) => (
                  <label key={optionIndex} className="flex items-center gap-2 text-sm text-neutral-700">
                    <input
                      type="radio"
                      name={`question-${question.id}`}
                      checked={answers[question.id] === optionIndex}
                      onChange={() => setAnswers((prev) => ({ ...prev, [question.id]: optionIndex }))}
                    />
                    {option}
                  </label>
                ))}
              </fieldset>
            ))}
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={onCancel}>
              Cancel
            </Button>
            <Button type="button" variant="primary" disabled={!allAnswered} isLoading={submitMutation.isPending} onClick={() => submitMutation.mutate()}>
              Submit
            </Button>
          </div>
        </>
      )}

      {lastResult?.maxAttemptsReached && (
        <div className="mt-4 flex justify-end">
          <Button type="button" variant="secondary" onClick={onCancel}>
            Close
          </Button>
        </div>
      )}
    </Modal>
  );
}
