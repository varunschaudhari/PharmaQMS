import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { Logo } from '../../../components/ui/logo';
import { extractErrorMessage } from '../../../lib/api-error';
import { safeRedirectTarget } from '../../../lib/safe-redirect';
import { changePasswordRequest, logoutRequest } from '../api/auth-api';
import { useAuth } from '../context/auth-context';

// PLT-1 (SPEC.md §5.3): change one's own password. Also where a user lands when their password has
// expired or is a temporary one an administrator set — the server refuses everything else until it
// is changed, so this page stands alone (no app shell making other requests). After the change the
// session ends and the user signs in with the new password. A scanned /s/ target (?redirect=) is
// carried through to that sign-in, so the operator lands back on what they scanned.
export function ChangePasswordPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirect = safeRedirectTarget(searchParams.get('redirect'));
  const redirectQuery = redirect ? `redirect=${encodeURIComponent(redirect)}` : '';
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const required = user?.passwordChangeRequired ?? false;
  const mismatch = confirmPassword.length > 0 && newPassword !== confirmPassword;

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (newPassword !== confirmPassword) return;
    setError(null);
    setIsSubmitting(true);
    try {
      await changePasswordRequest({ currentPassword, newPassword });
      await logoutRequest();
      logout();
      navigate(`/login?reason=password-changed${redirectQuery ? `&${redirectQuery}` : ''}`, { replace: true });
    } catch (err) {
      setError(extractErrorMessage(err) ?? 'The password could not be changed.');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function signOut(): Promise<void> {
    await logoutRequest();
    logout();
    navigate(redirectQuery ? `/login?${redirectQuery}` : '/login', { replace: true });
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface px-4">
      <div className="w-full max-w-sm space-y-6">
        <Logo />
        <div>
          <h1 className="text-xl font-semibold text-neutral-900">Change your password</h1>
          {user && <p className="mt-1 text-sm text-neutral-500">Signed in as {user.fullName}</p>}
          {required && (
            <p className="mt-3 rounded-md bg-warning-100 px-3 py-2 text-sm text-warning-700">
              Your password has expired or was set by an administrator. Choose a new one to continue.
            </p>
          )}
        </div>
        <form onSubmit={handleSubmit} className="space-y-4">
          <FormField label="Current password" htmlFor="current-password">
            <Input id="current-password" type="password" autoComplete="current-password" required value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} />
          </FormField>
          <FormField label="New password" htmlFor="new-password">
            <Input id="new-password" type="password" autoComplete="new-password" required value={newPassword} onChange={(event) => setNewPassword(event.target.value)} />
          </FormField>
          <FormField label="Confirm new password" htmlFor="confirm-password">
            <Input id="confirm-password" type="password" autoComplete="new-password" required invalid={mismatch} value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
          </FormField>
          {mismatch && <p className="text-sm text-danger-600">The new passwords do not match.</p>}
          {error && <p className="text-sm text-danger-600">{error}</p>}
          <div className="flex items-center justify-between gap-2">
            <button type="button" onClick={() => void signOut()} className="text-sm text-neutral-600 hover:underline">
              Sign out
            </button>
            <Button type="submit" variant="primary" isLoading={isSubmitting} disabled={!currentPassword || !newPassword || mismatch}>
              Change password
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
