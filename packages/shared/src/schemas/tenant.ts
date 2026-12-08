import { z } from 'zod';
import { isValidTimeZone } from '../datetime';
import { changeReasonSchema } from './change-reason';
import { DEFAULT_CHANGE_IMPACT_FUNCTIONS } from '../enums/change-control';
import { CredentialType } from '../enums/credential-type';
import { DocumentType } from '../enums/document';
import { ALL_PERMISSION_KEYS, type PermissionKey } from '../enums/permission';
import { NotificationChannel } from '../enums/notification-channel';
import { NotificationEmailMode } from '../enums/notification-email-mode';
import { WhatsAppTemplateKey } from '../enums/whatsapp-template-key';

const tenantSettingsSchema = z.object({
  // Iron Rule 6: must be a real IANA zone — every screen, PDF and export formats with it.
  timezone: z.string().min(1).refine(isValidTimeZone, 'timezone must be a valid IANA time zone, e.g. Asia/Kolkata').default('Asia/Kolkata'),
  signatureCredentialType: z.nativeEnum(CredentialType).default(CredentialType.PASSWORD),
  accessTokenTtlMinutes: z.coerce.number().int().min(1).default(15),
  refreshTokenTtlHoursDefault: z.coerce.number().int().min(1).default(12),
  refreshTokenTtlDaysRemembered: z.coerce.number().int().min(1).default(30),
  // PLT-1 (SPEC.md §5.3/§7.3): idle logout (normal sessions) and idle lock (remembered devices).
  idleLogoutMinutes: z.coerce.number().int().min(1).max(480).default(15),
  idleLockMinutesRemembered: z.coerce.number().int().min(1).max(480).default(5),
  // PLT-6: digest option per tenant.
  notificationEmailMode: z.nativeEnum(NotificationEmailMode).default(NotificationEmailMode.IMMEDIATE),
  // TRN-5: default grace period chosen to match a typical GMP SOP read-and-understood window.
  trainingGracePeriodDays: z.coerce.number().int().min(1).default(7),
  // TRN-6 "pass mark configurable": the score needed to pass a document quiz, and the attempts
  // allowed before QA or the department head must allow more.
  trainingAssessmentPassMarkPercentage: z.coerce.number().int().min(1).max(100).default(80),
  trainingAssessmentMaxAttempts: z.coerce.number().int().min(1).max(20).default(3),
  // DEV-3 / DEV-7: default investigation due dates per class (provisional defaults 15 / 30 / 45).
  deviationDueDaysCritical: z.coerce.number().int().min(1).max(365).default(15),
  deviationDueDaysMajor: z.coerce.number().int().min(1).max(365).default(30),
  deviationDueDaysMinor: z.coerce.number().int().min(1).max(365).default(45),
  // CHG-6: none by default — every document type only links to change requests until designated.
  changeControlDocTypes: z.array(z.nativeEnum(DocumentType)).default([]),
  // CHG-2: tenant-configurable list of impacted functions (unique, non-blank).
  changeImpactFunctions: z
    .array(z.string().trim().min(1).max(100))
    .min(1, 'At least one impacted function is required.')
    .max(30)
    .refine((list) => new Set(list.map((name) => name.toLowerCase())).size === list.length, 'Impacted functions must be unique.')
    .default([...DEFAULT_CHANGE_IMPACT_FUNCTIONS]),
  // EQP-4: default true — a GxP system should default to the safer, blocking behavior.
  blockUsageWhenCalibrationOverdue: z.coerce.boolean().default(true),
  // EQP-7: null until the tenant designates a maintenance Role.
  maintenanceRoleId: z.string().min(1).nullable().default(null),
  // EQP-7: default true — the safer GxP default, matching blockUsageWhenCalibrationOverdue.
  requireMaintenanceVerification: z.coerce.boolean().default(true),
  // PLT-6-WA: defaults to email-only — an unconfigured tenant's behavior is unchanged from
  // before WhatsApp existed.
  notificationChannels: z.array(z.nativeEnum(NotificationChannel)).min(1).default([NotificationChannel.EMAIL]),
  // PLT-6-WA: per-tenant Meta template-name overrides, keyed by internal template key. Never a
  // place for provider credentials (those are env-only — see whatsapp.config.ts).
  whatsappTemplateNames: z.record(z.nativeEnum(WhatsAppTemplateKey), z.string().min(1)).default({}),
});
export type TenantSettingsInput = z.infer<typeof tenantSettingsSchema>;

// PLT-8: tenant provisioning always creates the tenant's first (tenant-admin) user in the same
// call — a freshly provisioned tenant otherwise has no way to log in and create its own users.
export const createTenantRequestSchema = z.object({
  name: z.string().min(1, 'name is required'),
  slug: z
    .string()
    .min(1, 'slug is required')
    .regex(/^[a-z0-9-]+$/, 'slug must be lowercase letters, numbers, and hyphens only'),
  settings: tenantSettingsSchema.partial().optional(),
  initialAdmin: z.object({
    email: z.string().email(),
    fullName: z.string().min(1),
    password: z.string().min(1),
  }),
});
export type CreateTenantRequest = z.infer<typeof createTenantRequestSchema>;

export const updateTenantSettingsRequestSchema = z.object({
  settings: tenantSettingsSchema.partial(),
  // SPEC §5.1: platform support changing a live site's settings gives the reason too.
  reason: changeReasonSchema,
});
export type UpdateTenantSettingsRequest = z.infer<typeof updateTenantSettingsRequestSchema>;

// PLT-8 / DEV-3 (SPEC.md §5.3, §7.5): the settings a tenant's own administrators may change from
// the Settings screen. Token lifetimes and notification-provider configuration stay with platform
// support (PATCH /tenants/:id/settings). A change to a live setting carries the §5.1 reason.
export const updateOwnTenantSettingsRequestSchema = z.object({
  settings: tenantSettingsSchema
    .pick({
      timezone: true,
      signatureCredentialType: true,
      idleLogoutMinutes: true,
      idleLockMinutesRemembered: true,
      notificationEmailMode: true,
      trainingGracePeriodDays: true,
      trainingAssessmentPassMarkPercentage: true,
      trainingAssessmentMaxAttempts: true,
      deviationDueDaysCritical: true,
      deviationDueDaysMajor: true,
      deviationDueDaysMinor: true,
      changeControlDocTypes: true,
      changeImpactFunctions: true,
      blockUsageWhenCalibrationOverdue: true,
      maintenanceRoleId: true,
      requireMaintenanceVerification: true,
    })
    .partial()
    .strict(),
  reason: changeReasonSchema,
});
export type UpdateOwnTenantSettingsRequest = z.infer<typeof updateOwnTenantSettingsRequestSchema>;

export const createDepartmentRequestSchema = z.object({
  name: z.string().min(1, 'name is required'),
  code: z
    .string()
    .min(1, 'code is required')
    .regex(/^[A-Za-z0-9]+$/, 'code must be alphanumeric'),
});
export type CreateDepartmentRequest = z.infer<typeof createDepartmentRequestSchema>;

export const updateDepartmentRequestSchema = z.object({
  name: z.string().min(1).optional(),
  // TRN-5 / TRN-6 / PLT-8: the head receives training escalations and may allow new quiz attempts,
  // so it must be an active user of this site (checked by the server).
  headUserId: z.string().min(1).nullable().optional(),
  isActive: z.boolean().optional(),
  // SPEC §5.1: mandatory reason for changes to a live record.
  reason: changeReasonSchema,
});
export type UpdateDepartmentRequest = z.infer<typeof updateDepartmentRequestSchema>;

// PLT-6-WA: E.164 format (leading +, 8-15 digits total) — the format WhatsApp Cloud API requires.
const whatsappPhoneNumberSchema = z
  .string()
  .regex(/^\+[1-9]\d{7,14}$/, 'whatsappPhoneNumber must be in E.164 format, e.g. +919876543210');

// PLT-1 / PLT-8 (SPEC.md §5.3): role permission matrix editing. Permissions must be real
// module:action keys. Creating a role needs no reason (nothing live changes); editing one is a
// change to who can do what, so it carries the mandatory SPEC §5.1 reason.
export const permissionKeySchema = z.enum(ALL_PERMISSION_KEYS as [PermissionKey, ...PermissionKey[]]);

export const createRoleRequestSchema = z.object({
  name: z.string().trim().min(1, 'name is required').max(100),
  permissions: z.array(permissionKeySchema).default([]),
});
export type CreateRoleRequest = z.infer<typeof createRoleRequestSchema>;

export const updateRoleRequestSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  permissions: z.array(permissionKeySchema).optional(),
  reason: changeReasonSchema,
});
export type UpdateRoleRequest = z.infer<typeof updateRoleRequestSchema>;

export const createUserRequestSchema = z.object({
  email: z.string().email(),
  fullName: z.string().min(1),
  password: z.string().min(1),
  roleId: z.string().min(1, 'roleId is required'),
  departmentId: z.string().min(1).optional(),
  whatsappPhoneNumber: whatsappPhoneNumberSchema.nullable().optional(),
  whatsappOptIn: z.boolean().optional(),
});
export type CreateUserRequest = z.infer<typeof createUserRequestSchema>;

export const updateUserRequestSchema = z.object({
  fullName: z.string().min(1).optional(),
  roleId: z.string().min(1).optional(),
  departmentId: z.string().min(1).nullable().optional(),
  isActive: z.boolean().optional(),
  // PLT-6-WA: per-user opt-in + phone number, audited via the same generic before/after diff as
  // every other field on this endpoint.
  whatsappPhoneNumber: whatsappPhoneNumberSchema.nullable().optional(),
  whatsappOptIn: z.boolean().optional(),
  // SPEC §5.1: mandatory reason for changes to a live record.
  reason: changeReasonSchema,
});
export type UpdateUserRequest = z.infer<typeof updateUserRequestSchema>;

// PLT-3 (SPEC.md §5.2): an admin clears a user's signing PIN (forgotten / suspected compromise);
// the user must set a new one before signing again. Carries the SPEC §5.1 mandatory reason.
export const resetSigningPinRequestSchema = z.object({
  reason: changeReasonSchema,
});
export type ResetSigningPinRequest = z.infer<typeof resetSigningPinRequestSchema>;
