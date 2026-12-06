import { z } from 'zod';
import { ChangeDuration, ChangeRequestStatus, ChangeRisk, ChangeType } from '../enums/change-control';
import { changeReasonSchema } from './change-reason';
import { dateInputSchema } from './date-input';

const id = z.string().min(1);
const text = (field: string) => z.string().trim().min(1, `${field} is required`).max(10_000);

export const changeLinkEntityTypeSchema = z.enum(['Document', 'Equipment', 'Room', 'MaterialLot']);

const changeLinkInputSchema = z.object({
  entityType: changeLinkEntityTypeSchema,
  entityId: id,
  // CHG-8: only meaningful for equipment.
  requalificationRequired: z.boolean().default(false),
});

// CHG-1
export const createChangeRequestRequestSchema = z.object({
  title: text('title').pipe(z.string().max(200)),
  description: text('description'),
  justification: text('justification'),
  changeType: z.nativeEnum(ChangeType),
  duration: z.nativeEnum(ChangeDuration),
  proposedImplementationDate: dateInputSchema('proposedImplementationDate'),
  links: z.array(changeLinkInputSchema).max(100).default([]),
});
export type CreateChangeRequestRequest = z.infer<typeof createChangeRequestRequestSchema>;

export const updateChangeRequestDraftRequestSchema = createChangeRequestRequestSchema.omit({ links: true }).partial();
export type UpdateChangeRequestDraftRequest = z.infer<typeof updateChangeRequestDraftRequestSchema>;

export const addChangeLinkRequestSchema = changeLinkInputSchema;
export type AddChangeLinkRequest = z.infer<typeof addChangeLinkRequestSchema>;

export const updateChangeLinkRequestSchema = z.object({ requalificationRequired: z.boolean() });
export type UpdateChangeLinkRequest = z.infer<typeof updateChangeLinkRequestSchema>;

export const cancelChangeRequestRequestSchema = z.object({ reason: changeReasonSchema });
export type CancelChangeRequestRequest = z.infer<typeof cancelChangeRequestRequestSchema>;

// CHG-2: QA assigns one assessor per impacted function.
export const assignChangeAssessorsRequestSchema = z.object({
  assignments: z.array(z.object({ assessmentId: id, assessorUserId: id })).min(1).max(30),
});
export type AssignChangeAssessorsRequest = z.infer<typeof assignChangeAssessorsRequestSchema>;

// CHG-2: the assessor's e-signed yes/no with notes ("Reviewed by").
export const recordChangeImpactRequestSchema = z.object({
  signingToken: z.string().min(1, 'A signing token is required.'),
  impact: z.boolean(),
  notes: text('notes'),
});
export type RecordChangeImpactRequest = z.infer<typeof recordChangeImpactRequestSchema>;

export const classifyChangeRiskRequestSchema = z.object({
  risk: z.nativeEnum(ChangeRisk),
  rationale: text('rationale'),
});
export type ClassifyChangeRiskRequest = z.infer<typeof classifyChangeRiskRequestSchema>;

// CHG-4
export const addChangeTaskRequestSchema = z.object({
  description: text('description'),
  ownerUserId: id,
  dueDate: dateInputSchema('dueDate'),
});
export type AddChangeTaskRequest = z.infer<typeof addChangeTaskRequestSchema>;

export const updateChangeTaskRequestSchema = addChangeTaskRequestSchema.partial();
export type UpdateChangeTaskRequest = z.infer<typeof updateChangeTaskRequestSchema>;

export const completeChangeTaskRequestSchema = z.object({ completionNote: text('completionNote') });
export type CompleteChangeTaskRequest = z.infer<typeof completeChangeTaskRequestSchema>;

// CHG-5: QA's e-signed closure ("Verified by"), or a return to implementation with a reason.
export const verifyChangeClosureRequestSchema = z.object({
  signingToken: z.string().min(1, 'A signing token is required.'),
  comment: z.string().trim().max(10_000).optional(),
});
export type VerifyChangeClosureRequest = z.infer<typeof verifyChangeClosureRequestSchema>;

export const returnChangeToImplementationRequestSchema = z.object({ reason: changeReasonSchema });
export type ReturnChangeToImplementationRequest = z.infer<typeof returnChangeToImplementationRequestSchema>;

// CHG-9
export const listChangeRequestsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.nativeEnum(ChangeRequestStatus).optional(),
  changeType: z.nativeEnum(ChangeType).optional(),
  risk: z.nativeEnum(ChangeRisk).optional(),
  search: z.string().max(100).optional(),
});
export type ListChangeRequestsQuery = z.infer<typeof listChangeRequestsQuerySchema>;

export const exportChangeRequestsQuerySchema = listChangeRequestsQuerySchema.omit({ page: true, limit: true }).extend({
  format: z.enum(['csv', 'pdf']).default('csv'),
});
export type ExportChangeRequestsQuery = z.infer<typeof exportChangeRequestsQuerySchema>;

// CHG-8: open change requests touching one record (the "change in progress" banner).
export const openChangeRequestsForEntityQuerySchema = z.object({
  entityType: changeLinkEntityTypeSchema,
  entityId: id,
});
export type OpenChangeRequestsForEntityQuery = z.infer<typeof openChangeRequestsForEntityQuerySchema>;

// CHG-1: find equipment / rooms / lots to link, from the PLT-7 QR registry.
export const searchQualityEntitiesQuerySchema = z.object({
  entityType: z.enum(['Equipment', 'Room', 'MaterialLot']),
  search: z.string().max(100).optional(),
});
export type SearchQualityEntitiesQuery = z.infer<typeof searchQualityEntitiesQuerySchema>;

// CHG-6: a draft document version references (or stops referencing) a change request.
export const linkDocumentChangeRequestRequestSchema = z.object({ changeRequestId: id.nullable() });
export type LinkDocumentChangeRequestRequest = z.infer<typeof linkDocumentChangeRequestRequestSchema>;
