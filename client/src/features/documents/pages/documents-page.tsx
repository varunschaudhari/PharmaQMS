import type { DocumentType } from '@pharmaqms/shared';
import { useQuery } from '@tanstack/react-query';
import { FileText } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { StatusBadge } from '../../../components/ui/badge';
import { ButtonLink } from '../../../components/ui/button';
import { EmptyState } from '../../../components/ui/empty-state';
import { ExportAuditButton } from '../../../components/ui/export-audit-button';
import { SearchInput, Select } from '../../../components/ui/form-controls';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { fetchDocuments } from '../../../lib/documents-api';
import { DOCUMENT_STATUS_TONE, toneFor } from '../../../lib/status-tone';
import { formatDate } from '../../../lib/tenant-time';

const DOC_TYPE_LABELS: Record<string, string> = {
  sop: 'SOP',
  specification: 'Specification',
  protocol: 'Protocol',
  format: 'Format',
  policy: 'Policy',
};

// DOC-1/DOC-7: document register with filters; obsolete documents excluded unless requested.
export function DocumentsPage() {
  const [search, setSearch] = useState('');
  const [docType, setDocType] = useState<DocumentType | ''>('');
  const [includeObsolete, setIncludeObsolete] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['documents', search, docType, includeObsolete],
    queryFn: () =>
      fetchDocuments({
        search: search || undefined,
        docType: docType || undefined,
        includeObsolete,
        limit: 50,
      }),
  });

  const documents = data?.data ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Documents"
        actions={
          <>
            <ExportAuditButton entityType="Document" label="Export audit history" />
            <ButtonLink to="/documents/new" variant="primary" size="sm">
              New document
            </ButtonLink>
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <SearchInput
          aria-label="Search documents"
          placeholder="Search number or title…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="w-64"
        />
        <Select
          aria-label="Filter by type"
          value={docType}
          onChange={(event) => setDocType(event.target.value as DocumentType | '')}
          className="w-auto"
        >
          <option value="">All types</option>
          {Object.entries(DOC_TYPE_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
        <label className="flex items-center gap-2 text-sm text-neutral-600">
          <input
            type="checkbox"
            checked={includeObsolete}
            onChange={(event) => setIncludeObsolete(event.target.checked)}
          />
          Include obsolete
        </label>
      </div>

      {documents.length === 0 && !isLoading ? (
        <EmptyState icon={FileText} title="No documents found." description="Try adjusting your search or filters." />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Number</Th>
              <Th>Title</Th>
              <Th>Type</Th>
              <Th>Status</Th>
              <Th>Effective</Th>
              <Th>Next review</Th>
            </tr>
          </thead>
          <tbody>
            {isLoading
              ? Array.from({ length: 5 }, (_, index) => <SkeletonRow key={index} columns={6} />)
              : documents.map((document) => {
                  const { tone, label } = toneFor(DOCUMENT_STATUS_TONE, document.status);
                  return (
                    <Tr key={document.id}>
                      <Td className="font-medium">
                        <Link to={`/documents/${document.id}`} className="text-brand-700 hover:underline">
                          {document.docNumber}
                        </Link>
                      </Td>
                      <Td>{document.title}</Td>
                      <Td>{DOC_TYPE_LABELS[document.docType]}</Td>
                      <Td>
                        <StatusBadge tone={tone} label={label} />
                      </Td>
                      <Td>{document.effectiveVersion?.versionLabel ?? '—'}</Td>
                      <Td>{document.nextReviewDate ? formatDate(document.nextReviewDate) : '—'}</Td>
                    </Tr>
                  );
                })}
          </tbody>
        </Table>
      )}
    </div>
  );
}
