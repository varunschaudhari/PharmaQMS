import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { fetchEquipmentUtilization } from '../../../lib/equipment-api';
import { fetchSpareParts } from '../../../lib/spare-part-api';
import { formatDateTime } from '../../../lib/tenant-time';

function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return `${hours}h ${remainder}m`;
}

// EQP-12: this equipment's own usage-based utilization (derived from EQP-6's logbook) and its
// linked spare parts — read-only here; linkage itself is edited on the spare part's own detail
// page (one editor, not duplicated across both sides of the relationship).
export function EquipmentUtilizationPanel({ equipmentId }: { equipmentId: string }) {
  const { data: utilization } = useQuery({
    queryKey: ['equipment-utilization', equipmentId],
    queryFn: () => fetchEquipmentUtilization(equipmentId),
  });

  const { data: spareParts } = useQuery({
    queryKey: ['spare-parts', 'for-equipment', equipmentId],
    queryFn: () => fetchSpareParts({ linkedEquipmentId: equipmentId, limit: 100 }),
  });

  return (
    <section className="space-y-4 rounded-lg border border-neutral-200 bg-surface p-5 shadow-card">
      <h2 className="text-sm font-semibold text-neutral-900">Utilization & spare parts</h2>

      {utilization && (
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div>
            <p className="text-xs uppercase text-neutral-400">Usage (all time)</p>
            <p className="font-medium">{formatMinutes(utilization.totalUsageMinutesAllTime)}</p>
          </div>
          <div>
            <p className="text-xs uppercase text-neutral-400">Sessions (all time)</p>
            <p className="font-medium">{utilization.sessionCountAllTime}</p>
          </div>
          <div>
            <p className="text-xs uppercase text-neutral-400">Usage (30 days)</p>
            <p className="font-medium">{formatMinutes(utilization.totalUsageMinutesLast30Days)}</p>
          </div>
          <div>
            <p className="text-xs uppercase text-neutral-400">Last used</p>
            <p className="font-medium">{utilization.lastUsedAt ? formatDateTime(utilization.lastUsedAt) : '—'}</p>
          </div>
        </div>
      )}

      <div>
        <p className="text-xs uppercase text-neutral-400">Linked spare parts</p>
        {!spareParts || spareParts.data.length === 0 ? (
          <p className="mt-1 text-sm text-neutral-500">No spare parts linked yet.</p>
        ) : (
          <ul className="mt-1 space-y-1 text-sm">
            {spareParts.data.map((part) => (
              <li key={part.id}>
                <Link to={`/equipment/spare-parts/${part.id}`} className="text-brand-700 hover:underline">
                  {part.partNumber}
                </Link>{' '}
                — {part.name}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
