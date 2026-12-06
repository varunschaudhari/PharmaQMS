import type { DocumentVersionData } from '@pharmaqms/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../../components/ui/button';
import { Card, CardHeader } from '../../../components/ui/card';
import { Select } from '../../../components/ui/form-controls';
import { extractErrorMessage } from '../../../lib/api-error';
import { fetchLinkableChangeRequests, linkVersionChangeRequest } from '../../../lib/documents-api';

// CHG-6: a draft version references the approved change request it implements. For document
// types the site has put under change control, submission is refused until it does.
export function ChangeRequestLinkCard({ documentId, version, onChanged }: { documentId: string; version: DocumentVersionData; onChanged: () => void }) {
  const [changeRequestId, setChangeRequestId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { data: options = [] } = useQuery({ queryKey: ['linkable-change-requests'], queryFn: fetchLinkableChangeRequests });

  async function link(next: string | null): Promise<void> {
    setError(null);
    try {
      await linkVersionChangeRequest(documentId, version.id, next);
      setChangeRequestId('');
      onChanged();
    } catch (err) {
      setError(extractErrorMessage(err) ?? 'The change request could not be linked.');
    }
  }

  return (
    <Card>
      <CardHeader title="Change control" description={`Version ${version.versionLabel} (draft)`} />
      {version.changeRequestId ? (
        <div className="mt-2 flex items-center gap-2 text-sm">
          Implements{' '}
          <Link to={`/quality/change-control/${version.changeRequestId}`} className="font-medium text-brand-700 hover:underline">
            {version.changeRequestNumber}
          </Link>
          <Button type="button" variant="ghost" size="sm" onClick={() => void link(null)}>
            Remove link
          </Button>
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Select aria-label="Approved change request" value={changeRequestId} onChange={(e) => setChangeRequestId(e.target.value)} className="w-80">
            <option value="">{options.length ? 'Choose an approved change request…' : 'No approved change requests'}</option>
            {options.map((option) => (
              <option key={option.changeRequestId} value={option.changeRequestId}>
                {option.changeNumber} — {option.title}
              </option>
            ))}
          </Select>
          <Button type="button" variant="secondary" size="sm" disabled={!changeRequestId} onClick={() => void link(changeRequestId)}>
            Link
          </Button>
        </div>
      )}
      {error && <p className="mt-2 text-sm text-danger-600">{error}</p>}
    </Card>
  );
}
