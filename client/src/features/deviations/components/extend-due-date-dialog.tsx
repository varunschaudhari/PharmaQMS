import { useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '../../../components/ui/button';
import { Input, Textarea } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { Modal } from '../../../components/ui/modal';
import { extractErrorMessage } from '../../../lib/api-error';

const calendarDate = (iso: string | null): string => (iso ? iso.slice(0, 10) : '—');

// DEV-7 / CAPA-5: a later due date plus the mandatory reason.
export function ExtendDueDateDialog({
  currentDueDate,
  onConfirm,
  onCancel,
  children,
}: {
  currentDueDate: string | null;
  onConfirm: (dueDate: string, reason: string) => Promise<void>;
  onCancel: () => void;
  children?: ReactNode;
}) {
  const [dueDate, setDueDate] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await onConfirm(dueDate, reason.trim());
    } catch (err) {
      setError(extractErrorMessage(err) ?? 'The due date could not be extended.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title="Extend due date" description={`Current due date: ${calendarDate(currentDueDate)}`} onClose={onCancel} dismissible={!saving} widthClassName="max-w-md">
      <form onSubmit={(event) => void submit(event)} className="space-y-3">
        {children}
        <FormField label="New due date" htmlFor="extend-due" required>
          <Input id="extend-due" type="date" required value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </FormField>
        <FormField label="Reason" htmlFor="extend-reason" required>
          <Textarea id="extend-reason" required rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
        </FormField>
        {error && <p className="text-sm text-danger-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onCancel} disabled={saving}>
            Close
          </Button>
          <Button type="submit" variant="primary" disabled={!dueDate || !reason.trim()} isLoading={saving}>
            Extend
          </Button>
        </div>
      </form>
    </Modal>
  );
}
