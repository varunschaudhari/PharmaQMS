import { z } from 'zod';
import { dateInputSchema } from './date-input';

// TRN-2: read-and-understood completion is e-signed (PLT-3) — no extra fields; the meaning is
// fixed to "Trained — read and understood" server-side.
export const completeTrainingAssignmentRequestSchema = z.object({
  signingToken: z.string().min(1, 'A signing token is required.'),
});
export type CompleteTrainingAssignmentRequest = z.infer<typeof completeTrainingAssignmentRequestSchema>;

// TRN-6: one MCQ question — 2 to 6 options, exactly one correct answer.
const trainingAssessmentQuestionInputSchema = z
  .object({
    questionText: z.string().min(1, 'questionText is required'),
    options: z.array(z.string().min(1, 'An option cannot be empty')).min(2, 'At least 2 options are required').max(6, 'At most 6 options are allowed'),
    correctOptionIndex: z.coerce.number().int().min(0),
  })
  .refine((q) => q.correctOptionIndex < q.options.length, {
    message: 'correctOptionIndex must reference one of the options',
    path: ['correctOptionIndex'],
  });
export type TrainingAssessmentQuestionInput = z.infer<typeof trainingAssessmentQuestionInputSchema>;

// TRN-6: QA authors/edits the full question bank for one document version in one call —
// replacing the whole set is simpler and safer than a partial-question-edit API, and matches the
// "author on the document record" wording (the whole bank is one editorial unit). docNumber/
// versionLabel are supplied by the caller (the document detail page already has them in context)
// since Training only mirrors EFFECTIVE-version labels via DocumentTrainingTarget — a
// still-in-review draft version's label isn't otherwise available to the Training module without
// depending on Documents directly (CLAUDE.md).
export const upsertTrainingAssessmentRequestSchema = z.object({
  docNumber: z.string().min(1, 'docNumber is required'),
  versionLabel: z.string().min(1, 'versionLabel is required'),
  questions: z.array(trainingAssessmentQuestionInputSchema).min(1, 'At least one question is required'),
});
export type UpsertTrainingAssessmentRequest = z.infer<typeof upsertTrainingAssessmentRequestSchema>;

// TRN-6: a trainee's quiz submission — authenticated only, no e-signature (the eventual
// read-and-understood completion is what's e-signed, same as before TRN-6 existed).
export const submitTrainingAssessmentAttemptRequestSchema = z.object({
  answers: z
    .array(
      z.object({
        questionId: z.string().min(1),
        selectedOptionIndex: z.coerce.number().int().min(0),
      }),
    )
    .min(1, 'At least one answer is required'),
});
export type SubmitTrainingAssessmentAttemptRequest = z.infer<typeof submitTrainingAssessmentAttemptRequestSchema>;

// TRN-7: manual entry of a classroom/external training event — certificate is a required
// multipart file validated server-side (not part of this schema, same split as
// createQualificationRecordRequestSchema/protocol).
export const createExternalTrainingRecordRequestSchema = z.object({
  title: z.string().min(1, 'title is required'),
  trainingProvider: z.string().min(1, 'trainingProvider is required'),
  trainingDate: dateInputSchema('trainingDate'),
  notes: z.string().optional(),
});
export type CreateExternalTrainingRecordRequest = z.infer<typeof createExternalTrainingRecordRequestSchema>;

// TRN-8: scheduling a trainer-led session — no e-signature, no status (see TrainingSessionData's
// header comment for why); attendance itself needs no request body at all (marking is "the
// current authenticated user checked in," nothing else to validate).
export const createTrainingSessionRequestSchema = z.object({
  title: z.string().min(1, 'title is required'),
  trainerName: z.string().min(1, 'trainerName is required'),
  scheduledAt: dateInputSchema('scheduledAt'),
  location: z.string().optional(),
});
export type CreateTrainingSessionRequest = z.infer<typeof createTrainingSessionRequestSchema>;

export const listTrainingSessionsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().optional(),
});
export type ListTrainingSessionsQuery = z.infer<typeof listTrainingSessionsQuerySchema>;

// TRN-6 "failed = retrain": after a trainee has used every attempt without passing, QA or their
// department head allows a fresh set of attempts, giving the reason (e.g. the retraining given).
export const allowNewAssessmentAttemptsRequestSchema = z.object({
  reason: z.string().trim().min(1, 'A reason is required to allow new attempts.').max(1000),
});
export type AllowNewAssessmentAttemptsRequest = z.infer<typeof allowNewAssessmentAttemptsRequestSchema>;
