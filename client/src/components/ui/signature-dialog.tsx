import { SIGNATURE_MEANING_LABELS, type SignatureMeaning } from '@pharmaqms/shared';
import { useState, type FormEvent } from 'react';
import { extractErrorMessage } from '../../lib/api-error';
import { challengeSignature } from '../../lib/esign-api';
import { Button } from './button';
import { Input } from './form-controls';
import { Modal } from './modal';

export interface SignatureDialogProps {
  meaning: SignatureMeaning;
  // The dialog only gets a fresh signingToken (PLT-3's challenge) and hands it to the caller —
  // it does not itself decide what gets signed. A plain e-sign caller wires this to
  // createSignature(); PLT-4's approve action wires it to POST /workflow/instances/:id/act
  // instead, since a workflow step's signature must be created as part of advancing the step.
  onSign: (signingToken: string) => Promise<void>;
  onCancel: () => void;
}

// PLT-3 / Iron Rule 4: always re-challenges for a fresh credential — a valid session is never
// enough to sign. Shared across every regulated entity's approve/review/train/verify action.
// Only the chrome moved onto <Modal> — the challenge/error/submit logic below is unchanged.
// PLT-3: Escape/click-outside are disabled while the challenge + onSign are in flight, exactly
// like the Cancel button — otherwise the dialog would close while the signature still completes.
export function SignatureDialog({ meaning, onSign, onCancel }: SignatureDialogProps) {
  const [credential, setCredential] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      const { signingToken } = await challengeSignature(credential);
      await onSign(signingToken);
    } catch (err) {
      setError(extractErrorMessage(err) ?? 'Signing failed. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Modal
      title={SIGNATURE_MEANING_LABELS[meaning]}
      description="Re-enter your password to sign. A valid session alone is not enough."
      onClose={onCancel}
      dismissible={!isSubmitting}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="signature-credential" className="block text-sm font-medium text-neutral-700">
            Password
          </label>
          <Input
            id="signature-credential"
            type="password"
            required
            autoFocus
            value={credential}
            onChange={(event) => setCredential(event.target.value)}
            className="mt-1"
          />
        </div>

        {error && <p className="text-sm text-danger-600">{error}</p>}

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
