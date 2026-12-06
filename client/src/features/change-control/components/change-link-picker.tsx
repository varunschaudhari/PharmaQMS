import type { AddChangeLinkRequest, QualityDocumentVersionData, QualityEntityOptionData } from '@pharmaqms/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '../../../components/ui/button';
import { Input, Select } from '../../../components/ui/form-controls';
import { searchQualityEntities } from '../../../lib/quality-api';
import { useAuth } from '../../auth/context/auth-context';
import { DocumentVersionPicker } from '../../deviations/components/document-version-picker';

type EntityKind = 'Equipment' | 'Room' | 'MaterialLot' | 'Document';

export interface PendingChangeLink extends Required<Pick<AddChangeLinkRequest, 'entityType' | 'entityId'>> {
  label: string;
  requalificationRequired: boolean;
}

const KIND_LABELS: Record<EntityKind, string> = { Equipment: 'Equipment', Room: 'Room', MaterialLot: 'Material lot', Document: 'Document' };

// CHG-1 / CHG-8: choose a record a change request is about — equipment, rooms and lots from the QR
// registry, documents from current versions. Equipment can be flagged for requalification.
export function ChangeLinkPicker({ onAdd }: { onAdd: (link: PendingChangeLink) => void }) {
  const { user } = useAuth();
  const canPickDocuments = user?.permissions.includes('documents:view') ?? false;
  const [kind, setKind] = useState<EntityKind>('Equipment');
  const [search, setSearch] = useState('');
  const [requalify, setRequalify] = useState(false);
  const [document, setDocument] = useState<QualityDocumentVersionData | null>(null);

  const { data: results = [], isFetching } = useQuery({
    queryKey: ['quality-entities', kind, search],
    queryFn: () => searchQualityEntities(kind as 'Equipment' | 'Room' | 'MaterialLot', search),
    enabled: kind !== 'Document' && search.trim().length >= 2,
  });

  function add(option: QualityEntityOptionData): void {
    onAdd({
      entityType: option.entityType as EntityKind,
      entityId: option.entityId,
      label: `${option.entityCode} — ${option.entityName}`,
      requalificationRequired: kind === 'Equipment' && requalify,
    });
    setSearch('');
    setRequalify(false);
  }

  return (
    <div className="space-y-2 rounded-lg border border-neutral-200 bg-neutral-50 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Select aria-label="Link type" value={kind} onChange={(e) => setKind(e.target.value as EntityKind)} className="w-40">
          {(Object.keys(KIND_LABELS) as EntityKind[])
            .filter((value) => value !== 'Document' || canPickDocuments)
            .map((value) => (
              <option key={value} value={value}>
                {KIND_LABELS[value]}
              </option>
            ))}
        </Select>
        {kind === 'Equipment' && (
          <label className="flex items-center gap-1 text-sm">
            <input type="checkbox" checked={requalify} onChange={(e) => setRequalify(e.target.checked)} />
            Requalification required before closure
          </label>
        )}
      </div>

      {kind === 'Document' ? (
        <div className="flex items-start gap-2">
          <div className="flex-1">
            <DocumentVersionPicker id="change-link-document" value={document} onChange={setDocument} />
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!document}
            onClick={() => {
              if (!document) return;
              onAdd({ entityType: 'Document', entityId: document.documentId, label: `${document.docNumber} — ${document.title}`, requalificationRequired: false });
              setDocument(null);
            }}
          >
            Add document
          </Button>
        </div>
      ) : (
        <>
          <Input aria-label={`Search ${KIND_LABELS[kind].toLowerCase()}`} placeholder="Type a code or name…" value={search} onChange={(e) => setSearch(e.target.value)} />
          {search.trim().length >= 2 && (
            <ul className="max-h-48 overflow-y-auto rounded-md border border-neutral-200 bg-surface text-sm shadow-raised" role="listbox" aria-label="Matching records">
              {!isFetching && results.length === 0 && <li className="px-3 py-2 text-neutral-500">Nothing matches.</li>}
              {results.map((option) => (
                <li key={option.entityId}>
                  <button type="button" role="option" aria-selected={false} className="w-full px-3 py-2 text-left hover:bg-neutral-50" onClick={() => add(option)}>
                    {option.entityCode} — {option.entityName}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
