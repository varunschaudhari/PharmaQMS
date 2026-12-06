import { z } from 'zod';
import { CapaActionKind, CapaActionType, CapaSource, CapaStatus, EffectivenessOutcome } from '../enums/capa';
import {
  DeviationClassification,
  DeviationStatus,
  DeviationType,
  RootCauseCategory,
  RootCauseMethod,
} from '../enums/deviation';
import { changeReasonSchema } from './change-reason';
import { dateInputSchema, optionalDateInputSchema } from './date-input';

const id = z.string().min(1);
const text = (field: string) => z.string().trim().min(1, `${field} is required`).max(10_000);
const booleanQuery = z.enum(['true', 'false']).transform((value) => value === 'true');

// ---------------------------------------------------------------------------- DEV (SPEC §7.5)

// DEV-1 / DEV-2: anyone signed in can report; a QR scan pre-fills one of the entity links.
export const createDeviationRequestSchema = z.object({
  title: text('title').pipe(z.string().max(200)),
  description: text('description'),
  type: z.nativeEnum(DeviationType).default(DeviationType.UNPLANNED),
  occurredAt: dateInputSchema('occurredAt'),
  discoveredOn: dateInputSchema('discoveredOn'),
  departmentId: id.nullable().optional(),
  productBatchRef: z.string().trim().max(200).optional(),
  equipmentId: id.optional(),
  roomId: id.optional(),
  materialLotId: id.optional(),
  documentVersionId: id.optional(),
  // DEV-8: raised from a failed calibration (requires the equipment link too).
  calibrationRecordId: id.optional(),
  // Saved as a draft (editable, not yet logged) instead of logged immediately.
  saveAsDraft: z.boolean().default(false),
});
export type CreateDeviationRequest = z.infer<typeof createDeviationRequestSchema>;

export const updateDeviationDraftRequestSchema = createDeviationRequestSchema
  .omit({ saveAsDraft: true, calibrationRecordId: true })
  .partial();
export type UpdateDeviationDraftRequest = z.infer<typeof updateDeviationDraftRequestSchema>;

export const cancelDeviationRequestSchema = z.object({ reason: changeReasonSchema });
export type CancelDeviationRequest = z.infer<typeof cancelDeviationRequestSchema>;

// DEV-3: e-signed triage ("Reviewed by"). dueDate defaults from the tenant's per-class setting.
export const triageDeviationRequestSchema = z.object({
  signingToken: z.string().min(1, 'A signing token is required.'),
  classification: z.nativeEnum(DeviationClassification),
  immediateAction: text('immediateAction'),
  initialImpactAssessment: text('initialImpactAssessment'),
  investigatorUserId: id,
  dueDate: dateInputSchema('dueDate').optional(),
});
export type TriageDeviationRequest = z.infer<typeof triageDeviationRequestSchema>;

// DEV-4: investigation fields (any subset; required before submitting for closure).
export const updateDeviationInvestigationRequestSchema = z.object({
  rootCauseMethod: z.nativeEnum(RootCauseMethod).optional(),
  rootCauseAnalysis: z.string().trim().max(20_000).optional(),
  rootCauseCategory: z.nativeEnum(RootCauseCategory).optional(),
  productImpactAssessment: z.string().trim().max(20_000).optional(),
});
export type UpdateDeviationInvestigationRequest = z.infer<typeof updateDeviationInvestigationRequestSchema>;

// DEV-7: extending the due date is audited with a mandatory reason.
export const extendDeviationDueDateRequestSchema = z.object({
  dueDate: dateInputSchema('dueDate'),
  reason: changeReasonSchema,
});
export type ExtendDeviationDueDateRequest = z.infer<typeof extendDeviationDueDateRequestSchema>;

// DEV-5: link an existing CAPA.
export const linkDeviationCapaRequestSchema = z.object({
  capaId: id,
  requiredForClosure: z.boolean().default(true),
});
export type LinkDeviationCapaRequest = z.infer<typeof linkDeviationCapaRequestSchema>;

// DEV-6: corrections after closure are addenda, never edits.
export const addDeviationAddendumRequestSchema = z.object({ text: text('text') });
export type AddDeviationAddendumRequest = z.infer<typeof addDeviationAddendumRequestSchema>;

export const listDeviationsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.nativeEnum(DeviationStatus).optional(),
  classification: z.nativeEnum(DeviationClassification).optional(),
  departmentId: id.optional(),
  rootCauseCategory: z.nativeEnum(RootCauseCategory).optional(),
  overdue: booleanQuery.optional(),
  equipmentId: id.optional(),
  calibrationRecordId: id.optional(),
  search: z.string().optional(),
  // DEV-9: reporting period (by date of occurrence).
  from: optionalDateInputSchema('from'),
  to: optionalDateInputSchema('to'),
});
export type ListDeviationsQuery = z.infer<typeof listDeviationsQuerySchema>;

// DEV-9: register export — same filters, no paging.
export const exportDeviationsQuerySchema = listDeviationsQuerySchema.omit({ page: true, limit: true }).extend({
  format: z.enum(['csv', 'pdf']).default('csv'),
});
export type ExportDeviationsQuery = z.infer<typeof exportDeviationsQuerySchema>;

// --------------------------------------------------------------------------- CAPA (SPEC §7.6)

const capaActionBaseSchema = z.object({
  type: z.nativeEnum(CapaActionType),
  // CAPA-6 / CAPA-7: what the action does besides its description.
  kind: z.nativeEnum(CapaActionKind).default(CapaActionKind.GENERAL),
  description: text('description'),
  ownerUserId: id,
  dueDate: dateInputSchema('dueDate'),
  // CAPA-6: retraining — the current document version, and who must retrain (users and/or roles).
  documentVersionId: id.optional(),
  userIds: z.array(id).max(500).default([]),
  roleIds: z.array(id).max(50).default([]),
  // CAPA-7: document revision — the document to be revised.
  documentId: id.optional(),
});

const capaActionInputSchema = capaActionBaseSchema.superRefine((value, ctx) => {
  if (value.kind === CapaActionKind.RETRAINING) {
    if (!value.documentVersionId) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['documentVersionId'], message: 'Choose the document version to retrain on.' });
    if (value.userIds.length === 0 && value.roleIds.length === 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['userIds'], message: 'Choose at least one user or role to retrain.' });
    }
  }
  if (value.kind === CapaActionKind.DOCUMENT_REVISION && !value.documentId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['documentId'], message: 'Choose the document to revise.' });
  }
});

// CAPA-1: when raised from a deviation, `deviationIds` links it and `requiredForClosure` marks it
// as blocking that deviation's closure (DEV-5).
export const createCapaRequestSchema = z.object({
  title: text('title').pipe(z.string().max(200)),
  source: z.nativeEnum(CapaSource),
  problemStatement: text('problemStatement'),
  deviationIds: z.array(id).default([]),
  requiredForClosure: z.boolean().default(true),
  ownerUserId: id,
  departmentId: id.nullable().optional(),
  targetDate: dateInputSchema('targetDate'),
  effectivenessCriteria: z.string().trim().max(10_000).optional(),
  effectivenessCheckDate: dateInputSchema('effectivenessCheckDate').optional(),
  actions: z.array(capaActionInputSchema).default([]),
});
export type CreateCapaRequest = z.infer<typeof createCapaRequestSchema>;

// Plan editing — draft only.
export const updateCapaDraftRequestSchema = z.object({
  title: text('title').pipe(z.string().max(200)).optional(),
  problemStatement: text('problemStatement').optional(),
  ownerUserId: id.optional(),
  departmentId: id.nullable().optional(),
  targetDate: dateInputSchema('targetDate').optional(),
  effectivenessCriteria: z.string().trim().max(10_000).optional(),
  effectivenessCheckDate: dateInputSchema('effectivenessCheckDate').optional(),
});
export type UpdateCapaDraftRequest = z.infer<typeof updateCapaDraftRequestSchema>;

export const addCapaActionRequestSchema = capaActionInputSchema;
export type AddCapaActionRequest = z.infer<typeof addCapaActionRequestSchema>;

// The action's kind and targets are fixed once added (remove and re-add to change them).
export const updateCapaActionRequestSchema = capaActionBaseSchema.pick({ type: true, description: true, ownerUserId: true, dueDate: true }).partial();
export type UpdateCapaActionRequest = z.infer<typeof updateCapaActionRequestSchema>;

export const cancelCapaRequestSchema = z.object({ reason: changeReasonSchema });
export type CancelCapaRequest = z.infer<typeof cancelCapaRequestSchema>;

// CAPA-2: the owner e-signs completion; evidence must already be uploaded for the action.
export const completeCapaActionRequestSchema = z.object({
  signingToken: z.string().min(1, 'A signing token is required.'),
  completionNote: text('completionNote'),
});
export type CompleteCapaActionRequest = z.infer<typeof completeCapaActionRequestSchema>;

// CAPA-4: QA's e-signed effectiveness verdict.
export const recordCapaEffectivenessRequestSchema = z.object({
  signingToken: z.string().min(1, 'A signing token is required.'),
  outcome: z.nativeEnum(EffectivenessOutcome),
  justification: text('justification'),
});
export type RecordCapaEffectivenessRequest = z.infer<typeof recordCapaEffectivenessRequestSchema>;

// CAPA-5: extending any CAPA due date needs a reason (and QA approval permission, server-side).
export const extendCapaDueDateRequestSchema = z
  .object({
    target: z.enum(['capa', 'action', 'effectiveness']),
    actionId: id.optional(),
    dueDate: dateInputSchema('dueDate'),
    reason: changeReasonSchema,
  })
  .refine((value) => value.target !== 'action' || Boolean(value.actionId), {
    message: 'actionId is required when extending an action due date.',
    path: ['actionId'],
  });
export type ExtendCapaDueDateRequest = z.infer<typeof extendCapaDueDateRequestSchema>;

export const listCapasQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.nativeEnum(CapaStatus).optional(),
  source: z.nativeEnum(CapaSource).optional(),
  ownerUserId: id.optional(),
  deviationId: id.optional(),
  overdue: booleanQuery.optional(),
  search: z.string().optional(),
});
export type ListCapasQuery = z.infer<typeof listCapasQuerySchema>;

// CAPA-8: register export.
export const exportCapasQuerySchema = listCapasQuerySchema.omit({ page: true, limit: true }).extend({
  format: z.enum(['csv', 'pdf']).default('csv'),
});
export type ExportCapasQuery = z.infer<typeof exportCapasQuerySchema>;

// CAPA-7: the action owner links the revision (a version of the action's document).
export const linkCapaActionRevisionRequestSchema = z.object({ versionId: id });
export type LinkCapaActionRevisionRequest = z.infer<typeof linkCapaActionRevisionRequestSchema>;
