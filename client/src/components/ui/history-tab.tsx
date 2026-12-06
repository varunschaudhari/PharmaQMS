import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { fetchAuditHistory } from '../../lib/audit-api';
import { Button } from './button';
import { ExportAuditButton } from './export-audit-button';
import { Table, Td, Th, Tr } from './table';
import { formatAuditValue, humanizeIdentifier } from '../../lib/humanize';
import { formatDateTime } from '../../lib/tenant-time';

// A value with no content is shown as a muted "empty", not as "undefined" or "null".
function AuditValue({ value, className }: { value: unknown; className: string }) {
  const text = formatAuditValue(value);
  return text === null ? <em className="text-neutral-400">empty</em> : <span className={className}>{text}</span>;
}

export interface HistoryTabProps {
  entityType: string;
  entityId: string;
  pageSize?: number;
}

// PLT-2: shared audit-trail viewer — every regulated entity's detail page mounts this with its
// own entityType/entityId (CLAUDE.md: "every regulated entity detail page includes HistoryTab").
export function HistoryTab({ entityType, entityId, pageSize = 20 }: HistoryTabProps) {
  const [page, setPage] = useState(1);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['audit-history', entityType, entityId, page, pageSize],
    queryFn: () => fetchAuditHistory(entityType, entityId, page, pageSize),
  });

  if (isLoading) {
    return <p className="text-sm text-neutral-500">Loading history…</p>;
  }
  if (isError) {
    return <p className="text-sm text-danger-600">Failed to load history.</p>;
  }

  const events = data?.data ?? [];
  const total = data?.meta.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-neutral-900">History</h2>
        <ExportAuditButton entityType={entityType} entityId={entityId} />
      </div>

      {events.length === 0 ? (
        <p className="text-sm text-neutral-500">No history yet.</p>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>When</Th>
              <Th>Who</Th>
              <Th>Action</Th>
              <Th>Changes</Th>
              <Th>Reason</Th>
            </tr>
          </thead>
          <tbody>
            {events.map((event) => (
              <Tr key={event.id}>
                <Td className="whitespace-nowrap align-top text-neutral-600">{formatDateTime(event.occurredAt)}</Td>
                <Td className="align-top font-medium text-neutral-900">{event.actorName ?? '—'}</Td>
                {/* Readable labels on screen; the raw action / field code stays in the title so it
                    can be matched to the exported audit trail. Values are shown as stored. */}
                <Td className="align-top">
                  <span title={event.action} className="inline-flex whitespace-nowrap rounded-md bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-700">
                    {humanizeIdentifier(event.action)}
                  </span>
                </Td>
                <Td className="align-top">
                  {event.changes.length === 0 ? (
                    '—'
                  ) : (
                    <ul className="space-y-1">
                      {event.changes.map((change) => (
                        <li key={change.field} className="break-words">
                          <span title={change.field} className="font-medium text-neutral-700">
                            {humanizeIdentifier(change.field)}
                          </span>
                          {': '}
                          <AuditValue value={change.oldValue} className="text-neutral-500" />
                          <span aria-label="changed to" className="px-1.5 text-neutral-400">
                            →
                          </span>
                          <AuditValue value={change.newValue} className="text-neutral-900" />
                        </li>
                      ))}
                    </ul>
                  )}
                </Td>
                <Td className="align-top text-neutral-700">{event.reason ?? '—'}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}

      {totalPages > 1 && (
        <div className="flex items-center gap-2 text-sm text-neutral-600">
          <Button type="button" variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((current) => current - 1)}>
            Previous
          </Button>
          <span>
            Page {page} of {totalPages}
          </span>
          <Button type="button" variant="secondary" size="sm" disabled={page >= totalPages} onClick={() => setPage((current) => current + 1)}>
            Next
          </Button>
        </div>
      )}
    </div>
  );
}
