import { registerAs } from '@nestjs/config';
import { CredentialType } from '@pharmaqms/shared';

const MAX_SIGNING_TOKEN_TTL_SECONDS = 120;

export interface EsignConfig {
  // Platform default, tenant-overridable per SPEC.md §5.2 (PLT-8 Tenant.settings).
  credentialType: CredentialType;
  signingTokenSecret: string;
  // Hard-capped at 120s (≤2 min per SPEC.md §5.2) regardless of env misconfiguration. Not
  // tenant-configurable — a security-critical ceiling, deliberately not loosenable per tenant.
  signingTokenTtlSeconds: number;
}

// Shared by EsignService (what to verify) and AuthService (the access token's signatureCredential
// claim, which tells the client what to ask for) so the two can never disagree.
export function defaultSignatureCredentialType(): CredentialType {
  return process.env.SIGNATURE_CREDENTIAL_TYPE === 'pin' ? CredentialType.PIN : CredentialType.PASSWORD;
}

export const esignConfig = registerAs<EsignConfig>('esign', () => ({
  credentialType: defaultSignatureCredentialType(),
  signingTokenSecret: process.env.JWT_SIGNING_SECRET ?? 'dev-signing-secret-change-me',
  signingTokenTtlSeconds: Math.min(
    Number(process.env.SIGNING_TOKEN_TTL_SECONDS ?? MAX_SIGNING_TOKEN_TTL_SECONDS),
    MAX_SIGNING_TOKEN_TTL_SECONDS,
  ),
}));
