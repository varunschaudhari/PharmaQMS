// PLT-7: a `redirect` query value is followed only when it is an in-app path. An absolute or
// protocol-relative URL (or a backslash variant browsers treat as one) would be an open redirect.
export function safeRedirectTarget(redirect: string | null): string | null {
  if (!redirect || !redirect.startsWith('/') || redirect.startsWith('//') || redirect.includes('\\')) {
    return null;
  }
  return redirect;
}
