import { CredentialType, type AccessTokenPayload } from '@pharmaqms/shared';
import { decodeJwt } from './jwt';
import { getAccessToken } from './token-storage';

// PLT-3 (SPEC.md §5.2): what this tenant's signature dialog asks for — the password, or the user's
// own signing PIN — from the access token's `signatureCredential` claim (password when absent).
export function getSignatureCredential(): CredentialType {
  const token = getAccessToken();
  if (!token) return CredentialType.PASSWORD;
  try {
    return decodeJwt<AccessTokenPayload>(token).signatureCredential ?? CredentialType.PASSWORD;
  } catch {
    return CredentialType.PASSWORD;
  }
}
