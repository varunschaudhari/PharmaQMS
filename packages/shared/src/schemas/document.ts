import { z } from 'zod';
import { DocumentType } from '../enums/document';

// DOC-1: create a document (metadata; the file itself travels as multipart alongside these
// fields, so numeric fields arrive as strings and are coerced).
export const createDocumentRequestSchema = z.object({
  title: z.string().min(1, 'title is required'),
  docType: z.nativeEnum(DocumentType),
  departmentId: z.string().min(1, 'departmentId is required'),
  reviewFrequencyMonths: z.coerce.number().int().min(1).max(120),
});
export type CreateDocumentRequest = z.infer<typeof createDocumentRequestSchema>;

// DOC-1: the title can be corrected here only on a never-submitted first draft (afterwards it is part
// of the approved content: a new version carries a new title). Changing the review frequency needs a
// reason (SPEC.md §5.1), recorded in the audit trail. Decision recorded 2026-12-06 with the developer.
export const updateDocumentRequestSchema = z
  .object({
    title: z.string().trim().min(1).optional(),
    reviewFrequencyMonths: z.coerce.number().int().min(1).max(120).optional(),
    reason: z.string().trim().max(1000).optional(),
  })
  .superRefine((value, context) => {
    if (value.reviewFrequencyMonths !== undefined && !value.reason) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['reason'], message: 'A reason is required to change the review frequency.' });
    }
  });
export type UpdateDocumentRequest = z.infer<typeof updateDocumentRequestSchema>;

// DOC-2 major/minor versioning; DOC-8 mandatory change summary on every new version.
export const createDocumentVersionRequestSchema = z.object({
  bump: z.enum(['major', 'minor']),
  changeSummary: z.string().min(1, 'A change summary (what changed and why) is required on every new version.'),
  // DOC-1/DOC-2: a new title for this version (absent = the document's current title). The
  // document takes it when this version becomes Effective.
  title: z.string().trim().min(1, 'The title cannot be empty.').optional(),
});
export type CreateDocumentVersionRequest = z.infer<typeof createDocumentVersionRequestSchema>;

// DOC-9: document distribution list (which roles/departments must be trained on this document).
export const updateDocumentDistributionRequestSchema = z.object({
  roleIds: z.array(z.string()).default([]),
  departmentIds: z.array(z.string()).default([]),
});
export type UpdateDocumentDistributionRequest = z.infer<typeof updateDocumentDistributionRequestSchema>;

// DOC-7: obsolescence is e-signed (PLT-3 signing token) with a mandatory reason.
export const obsoleteDocumentRequestSchema = z.object({
  signingToken: z.string().min(1, 'A signing token is required.'),
  reason: z.string().min(1, 'A reason is required to obsolete a document.'),
});
export type ObsoleteDocumentRequest = z.infer<typeof obsoleteDocumentRequestSchema>;

// DOC-3 (decision recorded 2026-12-07 with the developer): the author or submitter withdraws a
// version under review or approval back to Draft; the reason is mandatory and audited.
export const withdrawDocumentVersionRequestSchema = z.object({
  reason: z.string().trim().min(1, 'A reason is required to withdraw a version.').max(1000),
});
export type WithdrawDocumentVersionRequest = z.infer<typeof withdrawDocumentVersionRequestSchema>;

// Iron Rule 3: a never-submitted draft version is cancelled, never deleted. The optional reason
// lands in the audit event, so it is validated at the edge like every other body (Iron Rule 7).
export const cancelDocumentVersionRequestSchema = z.object({
  reason: z.string().trim().max(1000).optional(),
});
export type CancelDocumentVersionRequest = z.infer<typeof cancelDocumentVersionRequestSchema>;

// DOC-6: periodic-review reaffirmation is e-signed; the note lands in the audit trail.
export const reaffirmDocumentRequestSchema = z.object({
  signingToken: z.string().min(1, 'A signing token is required.'),
  note: z.string().min(1, 'A review note is required.'),
});
export type ReaffirmDocumentRequest = z.infer<typeof reaffirmDocumentRequestSchema>;

export const listDocumentsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  docType: z.nativeEnum(DocumentType).optional(),
  search: z.string().optional(),
  // DOC-7: obsolete documents are excluded from user-facing search unless explicitly requested.
  includeObsolete: z
    .union([z.boolean(), z.string()])
    .transform((value) => value === true || value === 'true')
    .default(false),
});
export type ListDocumentsQuery = z.infer<typeof listDocumentsQuerySchema>;
