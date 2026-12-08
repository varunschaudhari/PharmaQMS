import { useState, type FormEvent, type ReactNode } from 'react';
import { extractErrorMessage } from '../../lib/api-error';
import { Button } from './button';
import { Textarea } from './form-controls';
import { Modal } from './modal';

export interface ChangeReasonDialogProps {
  title: string;
  description?: string;
  confirmLabel?: string;
  onConfirm: (reason: string) => Promise<void>;
  onCancel: () => void;
  // Extra fields the change needs besides its reason (e.g. a temporary password), shown above it.
  children?: ReactNode;
  // True while those extra fields are not yet complete.
  confirmDisabled?: boolean;
}

// SPEC.md §5.1: every edit or status change to a live record carries a mandatory "why", recorded
// on the audit event. One prompt for every such action, so the rule (non-blank, trimmed, can't be
// skipped, can't be dismissed mid-save) is implemented once.
export function ChangeReasonDialog({ title, description, confirmLabel = 'Save', onConfirm, onCancel, children, confirmDisabled = false }: ChangeReasonDialogProps) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const trimmed = reason.trim();

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!trimmed || confirmDisabled) return;
    setError(null);
    setIsSubmitting(true);
    try {
      await onConfirm(trimmed);
    } catch (err) {
      setError(extractErrorMessage(err) ?? 'The change could not be saved.');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Modal title={title} description={description} onClose={onCancel} dismissible={!isSubmitting} widthClassName="max-w-md">
      <form onSubmit={handleSubmit} className="space-y-3">
        {children}
        <div>
          <label htmlFor="change-reason" className="block text-sm font-medium text-neutral-700">
            Reason for change <span className="text-danger-600">*</span>
          </label>
          <Textarea
            id="change-reason"
            required
            autoFocus
            rows={3}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Why is this change being made? (recorded in the audit trail)"
            className="mt-1"
          />
        </div>
        {error && <p className="text-sm text-danger-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onCancel} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={!trimmed || confirmDisabled} isLoading={isSubmitting}>
            {confirmLabel}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
