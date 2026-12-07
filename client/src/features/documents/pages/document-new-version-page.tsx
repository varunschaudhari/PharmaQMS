import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button } from '../../../components/ui/button';
import { Input, Textarea } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { PageHeader } from '../../../components/ui/page-header';
import { extractErrorMessage } from '../../../lib/api-error';
import { createDocumentVersion, fetchDocument } from '../../../lib/documents-api';

// DOC-2/DOC-8: draft a new version (also DOC-6's "revise" review outcome). The change summary
// is mandatory — it becomes the version_created audit reason and shows in version history.
export function DocumentNewVersionPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { data: document } = useQuery({
    queryKey: ['document', id],
    queryFn: () => fetchDocument(id as string),
    enabled: Boolean(id),
  });

  const [bump, setBump] = useState<'major' | 'minor'>('major');
  const [changeSummary, setChangeSummary] = useState('');
  // DOC-1/DOC-2: the title is part of a version's approved content — a new title comes with a new
  // version. Null = unchanged (the document's current title).
  const [title, setTitle] = useState<string | null>(null);
  const shownTitle = title ?? document?.title ?? '';
  const newTitle = title !== null && title.trim() && title.trim() !== document?.title ? title.trim() : undefined;
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: () => createDocumentVersion(id as string, { bump, changeSummary, file: file as File, title: newTitle }),
    onSuccess: () => navigate(`/documents/${id}`),
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to create version.'),
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!file) {
      setError('A PDF or DOCX file is required.');
      return;
    }
    createMutation.mutate();
  }

  return (
    <div className="max-w-lg space-y-6">
      <PageHeader
        backTo={{ to: document ? `/documents/${document.id}` : '/documents', label: 'Back' }}
        title={`New version${document ? ` — ${document.docNumber}` : ''}`}
      />
      <form onSubmit={handleSubmit} className="space-y-4 rounded-lg border border-neutral-200 bg-surface p-5 shadow-card">
        <fieldset>
          <legend className="text-sm font-medium text-neutral-700">Version bump</legend>
          <label className="mr-4 mt-1 inline-flex items-center gap-2 text-sm">
            <input type="radio" checked={bump === 'major'} onChange={() => setBump('major')} />
            Major (content change)
          </label>
          <label className="inline-flex items-center gap-2 text-sm">
            <input type="radio" checked={bump === 'minor'} onChange={() => setBump('minor')} />
            Minor (editorial)
          </label>
        </fieldset>

        <FormField label="Title" htmlFor="version-title">
          <Input id="version-title" value={shownTitle} onChange={(event) => setTitle(event.target.value)} />
        </FormField>
        {newTitle && (
          <p className="-mt-2 text-xs text-neutral-500">The document takes this title when this version becomes Effective.</p>
        )}

        <FormField label="Change summary — what changed and why (required)" htmlFor="version-change-summary" required>
          <Textarea id="version-change-summary" required rows={3} value={changeSummary} onChange={(event) => setChangeSummary(event.target.value)} />
        </FormField>

        <FormField label="File (PDF or DOCX)" htmlFor="version-file">
          <input
            id="version-file"
            type="file"
            accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            className="mt-1 w-full text-sm"
          />
        </FormField>

        {error && <p className="text-sm text-danger-600">{error}</p>}
        <Button type="submit" variant="primary" disabled={!changeSummary.trim() || !shownTitle.trim()} isLoading={createMutation.isPending}>
          Create draft version
        </Button>
      </form>
    </div>
  );
}
