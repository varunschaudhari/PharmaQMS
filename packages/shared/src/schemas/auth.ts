import { z } from 'zod';
import type { PasswordPolicy } from '../types/auth';
import { changeReasonSchema } from './change-reason';

export const loginRequestSchema = z.object({
  // PLT-1: tenantId is client-supplied only at this unauthenticated boundary — there is no
  // session yet to derive it from. Every other endpoint must derive tenantId from the verified
  // JWT (never from the request body/params), per SPEC.md §6 tenant-isolation requirement.
  tenantId: z.string().min(1, 'tenantId is required'),
  email: z.string().email('A valid email is required'),
  password: z.string().min(1, 'password is required'),
  rememberDevice: z.boolean().optional().default(false),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const refreshRequestSchema = z.object({
  refreshToken: z.string().min(1, 'refreshToken is required'),
});
export type RefreshRequest = z.infer<typeof refreshRequestSchema>;

// PLT-1: added alongside PLT-2 so login/lockout/password-change auth events can all be wired
// into the audit trail. newPassword complexity is re-checked server-side against the tenant's
// live PasswordPolicy via buildPasswordComplexitySchema (policy isn't known statically here).
export const changePasswordRequestSchema = z.object({
  currentPassword: z.string().min(1, 'currentPassword is required'),
  newPassword: z.string().min(1, 'newPassword is required'),
});
export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;

// PLT-1 (SPEC.md §5.3): an administrator sets a temporary password (forgotten password, or one
// that may be known to someone else). The user must replace it at their next sign-in.
export const resetUserPasswordRequestSchema = z.object({
  temporaryPassword: z.string().min(1, 'A temporary password is required.'),
  reason: changeReasonSchema,
});
export type ResetUserPasswordRequest = z.infer<typeof resetUserPasswordRequestSchema>;

// PLT-1 (SPEC.md §5.3/§7.3): unlocking a remembered device's idle-locked session — the signed-in
// user re-enters their password; failures count toward lockout like any other re-authentication.
export const unlockSessionRequestSchema = z.object({
  credential: z.string().min(1, 'credential is required'),
});
export type UnlockSessionRequest = z.infer<typeof unlockSessionRequestSchema>;

// PLT-1: reusable password complexity validator, built from a tenant's configured PasswordPolicy.
export function buildPasswordComplexitySchema(policy: PasswordPolicy): z.ZodType<string> {
  let schema: z.ZodType<string> = z
    .string()
    .min(policy.minLength, `Password must be at least ${policy.minLength} characters`);

  if (policy.requireUppercase) {
    schema = schema.refine((value) => /[A-Z]/.test(value), 'Password must contain an uppercase letter');
  }
  if (policy.requireLowercase) {
    schema = schema.refine((value) => /[a-z]/.test(value), 'Password must contain a lowercase letter');
  }
  if (policy.requireNumber) {
    schema = schema.refine((value) => /[0-9]/.test(value), 'Password must contain a number');
  }
  if (policy.requireSpecialChar) {
    schema = schema.refine(
      (value) => /[^A-Za-z0-9]/.test(value),
      'Password must contain a special character',
    );
  }
  return schema;
}

// PLT-3 (SPEC.md §5.2 "password or PIN re-entry (configurable per tenant)"): a user's own signing
// PIN — exactly 6 digits, and not trivially guessable (all one digit, or a straight run such as
// 123456 / 654321). Shared so the client can explain the rule before submitting.
export const SIGNING_PIN_LENGTH = 6;

export function isTrivialPin(pin: string): boolean {
  if (/^(\d)\1+$/.test(pin)) return true;
  const digits = [...pin].map(Number);
  const steps = digits.slice(1).map((digit, index) => digit - digits[index]);
  return steps.every((step) => step === 1) || steps.every((step) => step === -1);
}

export const signingPinSchema = z
  .string()
  .regex(/^\d{6}$/, 'The signing PIN must be exactly 6 digits.')
  .refine((pin) => !isTrivialPin(pin), 'Choose a less predictable PIN (not all one digit or a straight run like 123456).');

// Setting or changing your own PIN requires your current password (a fresh re-authentication).
export const setSigningPinRequestSchema = z.object({
  currentPassword: z.string().min(1, 'currentPassword is required'),
  pin: signingPinSchema,
});
export type SetSigningPinRequest = z.infer<typeof setSigningPinRequestSchema>;
