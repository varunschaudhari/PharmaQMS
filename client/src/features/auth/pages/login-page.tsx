import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { useAuth } from '../context/auth-context';

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberDevice, setRememberDevice] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const reason = searchParams.get('reason');
  const signOutReason =
    reason === 'idle'
      ? 'You were signed out after a period of inactivity. Sign in again to continue.'
      : reason === 'locked'
        ? 'This account is locked after too many failed password attempts. Try again later or contact your administrator.'
        : null;

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      await login(email, password, rememberDevice);
      // PLT-7: preserve a scanned /s/:code target through login. In-app relative paths only —
      // an absolute URL here would be an open-redirect hole.
      const redirect = searchParams.get('redirect');
      const target = redirect && redirect.startsWith('/') && !redirect.startsWith('//') ? redirect : '/';
      navigate(target, { replace: true });
    } catch {
      setError('Invalid email or password.');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-neutral-50">
      <form onSubmit={handleSubmit} className="w-full max-w-sm space-y-4 rounded-lg border border-neutral-200 bg-surface p-8 shadow-sm">
        <h1 className="text-lg font-semibold text-neutral-900">PharmaQMS</h1>

        {/* PLT-1: explain why the session ended (idle timeout, or locked after failed unlocks). */}
        {signOutReason && (
          <p role="status" className="rounded border border-warning-300 bg-warning-100 p-2 text-sm text-neutral-700">
            {signOutReason}
          </p>
        )}

        <FormField label="Email" htmlFor="email">
          <Input id="email" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
        </FormField>

        <FormField label="Password" htmlFor="password">
          <Input id="password" type="password" required value={password} onChange={(event) => setPassword(event.target.value)} />
        </FormField>

        <label className="flex items-center gap-2 text-sm text-neutral-600">
          <input type="checkbox" checked={rememberDevice} onChange={(event) => setRememberDevice(event.target.checked)} />
          Remember this device
        </label>

        {error && <p className="text-sm text-danger-600">{error}</p>}

        <Button type="submit" variant="primary" isLoading={isSubmitting} className="w-full">
          Sign in
        </Button>
      </form>
    </div>
  );
}
