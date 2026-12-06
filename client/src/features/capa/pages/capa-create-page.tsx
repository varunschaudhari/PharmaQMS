import { CapaSource } from '@pharmaqms/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '../../../components/ui/button';
import { Input, Select, Textarea } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { PageHeader } from '../../../components/ui/page-header';
import { extractErrorMessage } from '../../../lib/api-error';
import { createCapa, fetchQualityLookups } from '../../../lib/quality-api';
import { formatEnumLabel } from '../../../lib/humanize';

// CAPA-1 (and DEV-5 "Raise CAPA" — `?deviationId=…&deviationNumber=…`). The CAPA starts as a
// draft; actions, effectiveness criteria and the check date can be completed on the detail page
// before the plan goes for approval (CAPA-3).
export function CapaCreatePage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const deviationId = searchParams.get('deviationId');
  const deviationNumber = searchParams.get('deviationNumber');

  const [title, setTitle] = useState('');
  const [source, setSource] = useState<CapaSource>(deviationId ? CapaSource.DEVIATION : CapaSource.OTHER);
  const [problemStatement, setProblemStatement] = useState('');
  const [ownerUserId, setOwnerUserId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [effectivenessCriteria, setEffectivenessCriteria] = useState('');
  const [effectivenessCheckDate, setEffectivenessCheckDate] = useState('');
  const [requiredForClosure, setRequiredForClosure] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const { data: lookups } = useQuery({ queryKey: ['quality-lookups'], queryFn: fetchQualityLookups });

  const createMutation = useMutation({
    mutationFn: () =>
      createCapa({
        title,
        source,
        problemStatement,
        deviationIds: deviationId ? [deviationId] : [],
        requiredForClosure,
        ownerUserId,
        departmentId: departmentId || undefined,
        targetDate,
        effectivenessCriteria: effectivenessCriteria || undefined,
        effectivenessCheckDate: effectivenessCheckDate || undefined,
        actions: [],
      }),
    onSuccess: (capa) => navigate(`/quality/capa/${capa.id}`),
    onError: (err) => setError(extractErrorMessage(err) ?? 'The CAPA could not be created.'),
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    setError(null);
    createMutation.mutate();
  }

  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader backTo={{ to: deviationId ? `/quality/deviations/${deviationId}` : '/quality/capa', label: deviationId ? 'Deviation' : 'CAPA' }} title="New CAPA" />
      <form onSubmit={handleSubmit} className="space-y-4 rounded-lg border border-neutral-200 bg-surface p-5 shadow-card">
        {deviationId && (
          <div className="rounded bg-neutral-100 px-3 py-2 text-sm text-neutral-700">
            Raised from <strong>{deviationNumber ?? 'deviation'}</strong>
            <label className="ml-4 inline-flex items-center gap-1">
              <input type="checkbox" checked={requiredForClosure} onChange={(e) => setRequiredForClosure(e.target.checked)} />
              Required before the deviation can close
            </label>
          </div>
        )}
        <FormField label="Title" htmlFor="capa-title" required>
          <Input id="capa-title" required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
        </FormField>
        <FormField label="Problem statement" htmlFor="capa-problem" required>
          <Textarea id="capa-problem" required rows={4} value={problemStatement} onChange={(e) => setProblemStatement(e.target.value)} />
        </FormField>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField label="Source" htmlFor="capa-source" required>
            <Select id="capa-source" value={source} onChange={(e) => setSource(e.target.value as CapaSource)}>
              {Object.values(CapaSource).map((value) => (
                <option key={value} value={value}>
                  {formatEnumLabel(value)}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="Owner" htmlFor="capa-owner" required>
            <Select id="capa-owner" required value={ownerUserId} onChange={(e) => setOwnerUserId(e.target.value)}>
              <option value="">Choose…</option>
              {(lookups?.users ?? []).map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.fullName}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="Department" htmlFor="capa-department">
            <Select id="capa-department" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
              <option value="">—</option>
              {(lookups?.departments ?? []).map((department) => (
                <option key={department.id} value={department.id}>
                  {department.name}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="Target date" htmlFor="capa-target" required>
            <Input id="capa-target" type="date" required value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />
          </FormField>
        </div>
        <FormField label="Effectiveness criteria" htmlFor="capa-criteria" hint="Required before the plan can be submitted for approval.">
          <Textarea id="capa-criteria" rows={2} value={effectivenessCriteria} onChange={(e) => setEffectivenessCriteria(e.target.value)} />
        </FormField>
        <FormField label="Effectiveness check date" htmlFor="capa-check-date">
          <Input id="capa-check-date" type="date" value={effectivenessCheckDate} onChange={(e) => setEffectivenessCheckDate(e.target.value)} />
        </FormField>
        {error && <p className="text-sm text-danger-600">{error}</p>}
        <Button type="submit" variant="primary" isLoading={createMutation.isPending}>
          Create draft CAPA
        </Button>
      </form>
    </div>
  );
}
