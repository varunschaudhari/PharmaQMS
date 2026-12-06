import type { QualityDocumentVersionData } from '@pharmaqms/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/form-controls';
import { documentVersionLabel as versionLabel } from '../../../lib/document-version-label';
import { searchDocumentVersions } from '../../../lib/quality-api';

// DEV-1 / CHG-1 / CAPA-6: choose a current (Effective) document version by number or title.
export function DocumentVersionPicker({
  id,
  value,
  onChange,
}: {
  id: string;
  value: QualityDocumentVersionData | null;
  onChange: (version: QualityDocumentVersionData | null) => void;
}) {
  const [search, setSearch] = useState('');
  const { data: results = [], isFetching } = useQuery({
    queryKey: ['document-version-search', search],
    queryFn: () => searchDocumentVersions(search),
    enabled: !value && search.trim().length >= 2,
  });

  if (value) {
    return (
      <div className="flex items-center gap-2 text-sm">
        <span className="rounded bg-neutral-100 px-2 py-1">{versionLabel(value)}</span>
        <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)}>
          Remove
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <Input id={id} placeholder="Type a document number or title…" value={search} onChange={(event) => setSearch(event.target.value)} />
      {search.trim().length >= 2 && (
        <ul className="max-h-48 overflow-y-auto rounded-md border border-neutral-200 bg-surface text-sm shadow-raised" role="listbox" aria-label="Matching documents">
          {!isFetching && results.length === 0 && <li className="px-3 py-2 text-neutral-500">No current document matches.</li>}
          {results.map((version) => (
            <li key={version.versionId}>
              <button
                type="button"
                role="option"
                aria-selected={false}
                className="w-full px-3 py-2 text-left hover:bg-neutral-50"
                onClick={() => {
                  onChange(version);
                  setSearch('');
                }}
              >
                {versionLabel(version)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
