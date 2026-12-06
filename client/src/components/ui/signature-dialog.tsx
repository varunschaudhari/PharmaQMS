import { CredentialType, SIGNATURE_MEANING_LABELS, SIGNING_PIN_LENGTH, type SignatureMeaning } from '@pharmaqms/shared';
import { useState, type FormEvent } from 'react';
import { extractErrorCode, extractErrorMessage } from '../../lib/api-error';
import { challengeSignature } from '../../lib/esign-api';
import { getSignatureCredential } from '../../lib/signature-credential';
import { Button } from './button';
import { Input } from './form-controls';
import { Modal } from './modal';

export interface SignatureDialogProps {
  meaning: SignatureMeaning;
  // The dialog only gets a fresh signingToken (PLT-3's challenge) and hands it to the caller —
  // it does not itself decide what gets signed. Each caller sends the token with its own e-signed
  // action (e.g. PLT-4's approve -> POST /workflow/instances/:id/act); the signature is created
  // as part of that action. There is no general "create a signature" endpoint (PLT-3).
  onSign: (signingToken: string) => Promise<void>;
  onCancel: () => void;
}

// PLT-3 / Iron Rule 4: always re-challenges for a fresh credential — a valid session is never
// enough to sign. Shared across every regulated entity's approve/review/train/verify action.
// Only the chrome moved onto <Modal> — the challenge/error/submit logic below is unchanged.
// PLT-3: Escape/click-outside are disabled while the challenge + onSign are in flight, exactly
// like the Cancel button — otherwise the dialog would close while the signature still completes.
// PLT-3 (SPEC §5.2 "password or PIN, configurable per tenant"): asks for whichever the tenant uses.
export function SignatureDialog({ meaning, onSign, onCancel }: SignatureDialogProps) {
  const [credential, setCredential] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pinNotSet, setPinNotSet] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isPin = getSignatureCredential() === CredentialType.PIN;

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    setPinNotSet(false);
    setIsSubmitting(true);
    try {
      const { signingToken } = await challengeSignature(credential);
      await onSign(signingToken);
    } catch (err) {
      setPinNotSet(extractErrorCode(err) === 'SIGNING_PIN_NOT_SET');
      setError(extractErrorMessage(err) ?? 'Signing failed. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Modal
      title={SIGNATURE_MEANING_LABELS[meaning]}
      description={
        isPin
          ? 'Enter your 6-digit signing PIN to sign. A valid session alone is not enough.'
          : 'Re-enter your password to sign. A valid session alone is not enough.'
      }
      onClose={onCancel}
      dismissible={!isSubmitting}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="signature-credential" className="block text-sm font-medium text-neutral-700">
            {isPin ? 'Signing PIN' : 'Password'}
          </label>
          <Input
            id="signature-credential"
            type="password"
            required
            autoFocus
            autoComplete={isPin ? 'off' : 'current-password'}
            inputMode={isPin ? 'numeric' : undefined}
            maxLength={isPin ? SIGNING_PIN_LENGTH : undefined}
            value={credential}
            onChange={(event) => setCredential(event.target.value)}
            className="mt-1"
          />
        </div>

        {error && <p className="text-sm text-danger-600">{error}</p>}
        {pinNotSet && (
          <a href="/account/signing-pin" className="text-sm font-medium text-brand-700 underline">
            Set your signing PIN
          </a>
        )}

        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onCancel} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={!credential} isLoading={isSubmitting}>
            Sign
          </Button>
        </div>
      </form>
    </Modal>
  );
}
