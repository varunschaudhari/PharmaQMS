import { SignatureMeaning } from '@pharmaqms/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileCheck2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../../components/ui/button';
import { EmptyState } from '../../../components/ui/empty-state';
import { Input } from '../../../components/ui/form-controls';
import { PageHeader } from '../../../components/ui/page-header';
import { SignatureDialog } from '../../../components/ui/signature-dialog';
import { Skeleton } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { useToast } from '../../../components/ui/toast';
import { extractErrorMessage } from '../../../lib/api-error';
import { fetchReviewDue, reaffirmDocument } from '../../../lib/documents-api';
import { formatDueRelative } from '../../../lib/relative-time';
import { formatDate } from '../../../lib/tenant-time';

// DOC-6: QA dashboard widget — documents past (or approaching) their periodic review, with the
// two outcomes: reaffirm (e-signed, minor version) or revise (starts a new version draft).
export function ReviewDuePage() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { data: documents, isLoading } = useQuery({ queryKey: ['review-due'], queryFn: fetchReviewDue });

  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [signingDocumentId, setSigningDocumentId] = useState<string | null>(null);

  async function handleReaffirmSign(signingToken: string): Promise<void> {
    if (!signingDocumentId) return;
    try {
      await reaffirmDocument(signingDocumentId, { signingToken, note: notes[signingDocumentId] ?? '' });
      setSigningDocumentId(null);
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['review-due'] });
      showToast('Reaffirmed successfully.');
    } catch (err) {
      setSigningDocumentId(null);
      setError(extractErrorMessage(err) ?? 'Failed to reaffirm.');
    }
  }

  const rows = documents ?? [];

  return (
    <div className="space-y-6">
      <PageHeader title="Periodic review due" />
      {error && <p className="text-sm text-danger-600">{error}</p>}

      {!isLoading && rows.length === 0 ? (
        <EmptyState icon={FileCheck2} title="No documents due for review." />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Number</Th>
              <Th>Title</Th>
              <Th>Review due</Th>
              <Th>Outcome</Th>
            </tr>
          </thead>
          <tbody>
            {isLoading
              ? Array.from({ length: 4 }, (_, index) => <SkeletonRow key={index} />)
              : rows.map((document) => {
                  const overdue = document.nextReviewDate ? new Date(document.nextReviewDate) <= new Date() : false;
                  const note = notes[document.id] ?? '';
                  return (
                    <Tr key={document.id}>
                      <Td className="font-medium">
                        <Link to={`/documents/${document.id}`} className="text-brand-700 hover:underline">
                          {document.docNumber}
                        </Link>
                      </Td>
                      <Td>{document.title}</Td>
                      <Td className={overdue ? 'font-semibold text-danger-600' : ''}>
                        {formatDate(document.nextReviewDate)}
                        {document.nextReviewDate && <span className="font-normal text-neutral-400"> ({formatDueRelative(document.nextReviewDate)})</span>}
                      </Td>
                      <Td>
                        <div className="flex items-center gap-2">
                          <Input
                            aria-label={`Review note for ${document.docNumber}`}
                            placeholder="Review note…"
                            value={note}
                            onChange={(event) => setNotes((current) => ({ ...current, [document.id]: event.target.value }))}
                            className="w-44 py-1 text-xs"
                          />
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={!note.trim()}
                            onClick={() => setSigningDocumentId(document.id)}
                          >
                            Reaffirm…
                          </Button>
                          <Link to={`/documents/${document.id}/new-version`} className="text-xs text-neutral-600 hover:underline">
                            Revise
                          </Link>
                        </div>
                      </Td>
                    </Tr>
                  );
                })}
          </tbody>
        </Table>
      )}

      {signingDocumentId && (
        <SignatureDialog
          meaning={SignatureMeaning.REVIEWED_BY}
          onSign={handleReaffirmSign}
          onCancel={() => setSigningDocumentId(null)}
        />
      )}
    </div>
  );
}

function SkeletonRow() {
  return (
    <tr>
      {Array.from({ length: 4 }, (_, index) => (
        <td key={index} className="px-3 py-2">
          <Skeleton className="h-4 w-full" />
        </td>
      ))}
    </tr>
  );
}
