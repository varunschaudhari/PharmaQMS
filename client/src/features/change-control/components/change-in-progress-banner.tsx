import type { ChangeLinkEntityType } from '@pharmaqms/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { fetchOpenChangeRequestsFor } from '../../../lib/quality-api';
import { CHANGE_REQUEST_STATUS_TONE, toneFor } from '../../../lib/status-tone';

// CHG-8: linking equipment to a change flags it "change in progress" until the change closes.
// Informational only — it never blocks use (the site decided so; see validation-pack CHANGELOG).
export function ChangeInProgressBanner({ entityType, entityId, linkToRequests = true }: { entityType: ChangeLinkEntityType; entityId: string; linkToRequests?: boolean }) {
  const { data: open = [] } = useQuery({
    queryKey: ['open-change-requests', entityType, entityId],
    queryFn: () => fetchOpenChangeRequestsFor(entityType, entityId),
    enabled: Boolean(entityId),
  });
  if (open.length === 0) return null;
  return (
    <div role="status" className="rounded-md border border-warning-300 bg-warning-100 px-3 py-2 text-sm text-warning-700">
      <strong>Change in progress:</strong>{' '}
      {open.map((change, index) => (
        <span key={change.id}>
          {index > 0 && '; '}
          {linkToRequests ? (
            <Link to={`/quality/change-control/${change.id}`} className="font-medium underline">
              {change.changeNumber}
            </Link>
          ) : (
            <span className="font-medium">{change.changeNumber}</span>
          )}{' '}
          {change.title} ({toneFor(CHANGE_REQUEST_STATUS_TONE, change.status).label.toLowerCase()})
        </span>
      ))}
    </div>
  );
}
