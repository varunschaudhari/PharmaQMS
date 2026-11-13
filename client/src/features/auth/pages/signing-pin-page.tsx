import { CredentialType, SIGNING_PIN_LENGTH, signingPinSchema } from '@pharmaqms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Button } from '../../../components/ui/button';
import { Card, CardHeader } from '../../../components/ui/card';
import { Input } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { PageHeader } from '../../../components/ui/page-header';
import { extractErrorMessage } from '../../../lib/api-error';
import { formatDateTime } from '../../../lib/tenant-time';
import { fetchSigningPinStatus, setSigningPin } from '../api/auth-api';

// PLT-3 (SPEC.md §5.2 "password or PIN re-entry (configurable per tenant)"): each user sets their
// own 6-digit signing PIN, confirmed with their current password. The PIN is checked locally
// against the same shared rule the server enforces (6 digits, not all-one-digit or a straight run).
export function SigningPinPage() {
  const queryClient = useQueryClient();
  const [currentPassword, setCurrentPassword] = useState('');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const { data: status } = useQuery({ queryKey: ['signing-pin-status'], queryFn: fetchSigningPinStatus });

  const mutation = useMutation({
    mutationFn: () => setSigningPin({ currentPassword, pin }),
    onSuccess: () => {
      setCurrentPassword('');
      setPin('');
      setConfirmPin('');
      setSaved(true);
      void queryClient.invalidateQueries({ queryKey: ['signing-pin-status'] });
    },
    onError: (err) => setError(extractErrorMessage(err) ?? 'Could not save your signing PIN.'),
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    setError(null);
    setSaved(false);
    const check = signingPinSchema.safeParse(pin);
    if (!check.success) {
      setError(check.error.issues[0]?.message ?? 'Invalid PIN.');
      return;
    }
    if (pin !== confirmPin) {
      setError('The two PIN entries do not match.');
      return;
    }
    mutation.mutate();
  }

  return (
    <div className="max-w-lg space-y-6">
      <PageHeader
        title="Signing PIN"
        description="Your personal 6-digit PIN for e-signatures. Never share it — a signature made with it is legally yours."
      />

      <Card>
        <CardHeader title="Status" />
        <p className="mt-2 text-sm text-neutral-700">
          {status?.isSet ? `PIN set on ${formatDateTime(status.setAt)}.` : 'You have not set a signing PIN yet.'}
          {status && (
            <span className="block text-neutral-500">
              {status.signatureCredential === CredentialType.PIN
                ? 'Your organisation signs with PINs.'
                : 'Your organisation currently signs with passwords; a PIN is only used if that changes.'}
            </span>
          )}
        </p>
      </Card>

      <Card>
        <CardHeader title={status?.isSet ? 'Change your PIN' : 'Set your PIN'} />
        <form onSubmit={handleSubmit} className="mt-3 space-y-3">
          <FormField label="Current password" htmlFor="pin-current-password" required>
            <Input
              id="pin-current-password"
              type="password"
              autoComplete="current-password"
              required
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
            />
          </FormField>
          <FormField label="New 6-digit PIN" htmlFor="pin-new" required>
            <Input
              id="pin-new"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={SIGNING_PIN_LENGTH}
              required
              value={pin}
              onChange={(event) => setPin(event.target.value.replace(/\D/g, ''))}
            />
          </FormField>
          <FormField label="Confirm PIN" htmlFor="pin-confirm" required>
            <Input
              id="pin-confirm"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={SIGNING_PIN_LENGTH}
              required
              value={confirmPin}
              onChange={(event) => setConfirmPin(event.target.value.replace(/\D/g, ''))}
            />
          </FormField>
          {error && <p className="text-sm text-danger-600">{error}</p>}
          {saved && <p role="status" className="text-sm text-success-700">Your signing PIN has been saved.</p>}
          <Button type="submit" variant="primary" isLoading={mutation.isPending} disabled={!currentPassword || !pin || !confirmPin}>
            Save PIN
          </Button>
        </form>
      </Card>
    </div>
  );
}
