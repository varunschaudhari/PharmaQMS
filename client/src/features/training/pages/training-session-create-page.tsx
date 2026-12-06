import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { PageHeader } from '../../../components/ui/page-header';
import { extractErrorMessage } from '../../../lib/api-error';
import { plantLocalInputToUtcIso } from '../../../lib/tenant-time';
import { createTrainingSession } from '../../../lib/training-api';

// TRN-8: schedule a new trainer-led session — gets a PLT-5 code and a QR code immediately, ready
// to print/display so attendees can scan it to mark their own presence.
export function TrainingSessionCreatePage() {
  const navigate = useNavigate();

  const [title, setTitle] = useState('');
  const [trainerName, setTrainerName] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');
  const [location, setLocation] = useState('');
  const [error, setError] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: () =>
      createTrainingSession({
        title,
        trainerName,
        // Iron Rule 6: the typed time is plant-local (tenant timezone), not the browser's zone.
        scheduledAt: plantLocalInputToUtcIso(scheduledAt),
        location: location || undefined,
      }),
    onSuccess: (session) => navigate(`/training/sessions/${session.id}`),
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to schedule the session.'),
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    createMutation.mutate();
  }

  return (
    <div className="max-w-lg space-y-6">
      <PageHeader backTo={{ to: '/training/sessions', label: 'Trainer-led sessions' }} title="Schedule a session" />
      <form onSubmit={handleSubmit} className="space-y-4 rounded-lg border border-neutral-200 bg-surface p-5 shadow-card">
        <FormField label="Title / topic" htmlFor="session-title" required>
          <Input id="session-title" required value={title} onChange={(event) => setTitle(event.target.value)} placeholder="e.g. GMP Awareness Refresher" />
        </FormField>

        <FormField label="Trainer" htmlFor="session-trainer" required>
          <Input id="session-trainer" required value={trainerName} onChange={(event) => setTrainerName(event.target.value)} />
        </FormField>

        <FormField label="Scheduled date & time (plant time)" htmlFor="session-scheduled-at" required>
          <Input id="session-scheduled-at" type="datetime-local" required value={scheduledAt} onChange={(event) => setScheduledAt(event.target.value)} />
        </FormField>

        <FormField label="Location (optional)" htmlFor="session-location">
          <Input id="session-location" value={location} onChange={(event) => setLocation(event.target.value)} />
        </FormField>

        {error && <p className="text-sm text-danger-600">{error}</p>}
        <Button type="submit" variant="primary" isLoading={createMutation.isPending}>
          Schedule session
        </Button>
      </form>
    </div>
  );
}
