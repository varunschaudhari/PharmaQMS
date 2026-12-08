import { History, PenLine, QrCode, type LucideIcon } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { BRAND_NAME, Logo } from '../../../components/ui/logo';
import { extractErrorCode, extractErrorMessage } from '../../../lib/api-error';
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
        : reason === 'password-changed'
          ? 'Your password was changed. Sign in with your new password.'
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
    } catch (err) {
      // A deactivated or locked account is named (only after the password checked out, for the former).
      const code = extractErrorCode(err);
      setError(code === 'AUTH_ACCOUNT_INACTIVE' || code === 'AUTH_ACCOUNT_LOCKED' ? (extractErrorMessage(err) ?? 'Invalid email or password.') : 'Invalid email or password.');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen bg-surface">
      {/* Brand panel: navy in both themes (theme-sidebar re-points the colour variables). */}
      <aside className="theme-sidebar relative hidden w-[44%] max-w-[640px] flex-col justify-between overflow-hidden bg-sidebar px-12 py-10 lg:flex">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          <div className="absolute -right-32 -top-32 h-[28rem] w-[28rem] rounded-full bg-brand-500/20 blur-3xl" />
          <div className="absolute -bottom-40 -left-24 h-[26rem] w-[26rem] rounded-full bg-navy-700/60 blur-3xl" />
          <HexagonPattern />
        </div>

        <Logo size="lg" className="relative" />

        <div className="relative max-w-md">
          <h2 className="text-[2rem] font-semibold leading-tight tracking-[-0.02em] text-white">
            Quality management for regulated manufacturing
          </h2>
          <p className="mt-4 text-[15px] leading-relaxed text-neutral-600">
            Documents, training, equipment, deviations, CAPA and change control in one place. Every change is recorded and
            every approval is signed.
          </p>
          <ul className="mt-10 space-y-5">
            {FEATURES.map(({ icon: Icon, title, body }) => (
              <li key={title} className="flex gap-4">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-neutral-200 bg-neutral-50 text-brand-500">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <span>
                  <span className="block text-sm font-semibold text-white">{title}</span>
                  <span className="mt-0.5 block text-sm text-neutral-500">{body}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative text-xs text-neutral-400">{BRAND_NAME} · Electronic quality management</p>
      </aside>

      <main className="flex flex-1 flex-col items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm">
          <Logo size="md" className="mb-10 lg:hidden" />

          <h1 className="text-2xl font-semibold tracking-[-0.02em] text-neutral-900">Sign in</h1>
          <p className="mt-1.5 text-sm text-neutral-500">Use your work email and password.</p>

          <form onSubmit={handleSubmit} className="mt-8 space-y-5">
            {/* PLT-1: explain why the session ended (idle timeout, or locked after failed unlocks). */}
            {signOutReason && (
              <p role="status" className="rounded-md border border-warning-300 bg-warning-100 px-3 py-2 text-sm text-neutral-700">
                {signOutReason}
              </p>
            )}

            <FormField label="Email" htmlFor="email">
              <Input
                id="email"
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </FormField>

            <FormField label="Password" htmlFor="password">
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </FormField>

            <label className="flex items-center gap-2 text-sm text-neutral-600">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-neutral-300 accent-brand-600"
                checked={rememberDevice}
                onChange={(event) => setRememberDevice(event.target.checked)}
              />
              Remember this device
            </label>

            {error && (
              <p role="alert" className="rounded-md border border-danger-200 bg-danger-50 px-3 py-2 text-sm text-danger-700">
                {error}
              </p>
            )}

            <Button type="submit" variant="primary" isLoading={isSubmitting} className="w-full py-2.5">
              Sign in
            </Button>
          </form>

          <p className="mt-10 border-t border-neutral-200 pt-5 text-xs leading-relaxed text-neutral-400">
            For authorised users only. Sign-ins are recorded in the audit trail.
          </p>
        </div>
      </main>
    </div>
  );
}

const FEATURES: { icon: LucideIcon; title: string; body: string }[] = [
  { icon: History, title: 'Audit trail on every record', body: 'Who changed what, when, and why.' },
  { icon: PenLine, title: 'Electronic signatures', body: 'Credentials are entered again at every signature.' },
  { icon: QrCode, title: 'Built for the shop floor', body: 'Scan equipment, rooms and materials from a phone.' },
];

// Faint benzene-ring tiling behind the brand panel copy.
function HexagonPattern() {
  return (
    <svg className="absolute inset-0 h-full w-full opacity-[0.07]" aria-hidden="true">
      <defs>
        <pattern id="login-hex" width="56" height="97" patternUnits="userSpaceOnUse" patternTransform="scale(1.1)">
          <path d="M28 2 L52 16 L52 44 L28 58 L4 44 L4 16 Z M28 58 L28 95" fill="none" stroke="white" strokeWidth="1.2" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#login-hex)" />
    </svg>
  );
}
