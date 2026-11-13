// PLT-3 / PLT-8: the tenant-configurable e-signature re-auth factor (SPEC.md §5.2).
// PIN = each user's own 6-digit signing PIN (set after confirming their password); login and
// session unlock always use the password.
export enum CredentialType {
  PASSWORD = 'password',
  PIN = 'pin',
}
