import { MaterialLotStatus } from '@pharmaqms/shared';
import { useQuery } from '@tanstack/react-query';
import { Package } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { StatusBadge } from '../../../components/ui/badge';
import { ButtonLink } from '../../../components/ui/button';
import { EmptyState } from '../../../components/ui/empty-state';
import { ExportAuditButton } from '../../../components/ui/export-audit-button';
import { SearchInput } from '../../../components/ui/form-controls';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { fetchMaterialLotList } from '../../../lib/material-lot-api';
import { MATERIAL_LOT_STATUS_TONE, toneFor } from '../../../lib/status-tone';
import { formatDate } from '../../../lib/tenant-time';

const STATUS_CHIPS: Array<{ value: MaterialLotStatus | ''; label: string }> = [
  { value: '', label: 'All' },
  { value: MaterialLotStatus.QUARANTINE, label: 'Quarantine' },
  { value: MaterialLotStatus.UNDER_TEST, label: 'Under Test' },
  { value: MaterialLotStatus.APPROVED, label: 'Approved' },
  { value: MaterialLotStatus.REJECTED, label: 'Rejected' },
];

// QRX-2: material lot register (SPEC.md §7.4) — status verification only, no quantities.
export function MaterialLotsListPage() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<MaterialLotStatus | ''>('');

  const { data, isLoading } = useQuery({
    queryKey: ['material-lots', search, status],
    queryFn: () => fetchMaterialLotList({ search: search || undefined, status: status || undefined, limit: 50 }),
  });

  const rows = data?.data ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Material Lots"
        actions={
          <>
            <ExportAuditButton entityType="MaterialLot" label="Export audit history" />
            <ButtonLink to="/materials/new" variant="primary">
              New lot
            </ButtonLink>
          </>
        }
      />

      <SearchInput
        aria-label="Search material lots"
        placeholder="Search lot code or material…"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        className="w-64"
      />

      <div role="group" aria-label="Filter by status" className="flex flex-wrap gap-2">
        {STATUS_CHIPS.map((chip) => (
          <button
            key={chip.value}
            type="button"
            onClick={() => setStatus(chip.value)}
            aria-pressed={status === chip.value}
            className={`rounded-full px-3 py-1 text-xs font-medium ${
              status === chip.value ? 'bg-brand-600 text-white' : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
            }`}
          >
            {chip.label}
          </button>
        ))}
      </div>

      {!isLoading && rows.length === 0 ? (
        <EmptyState icon={Package} title="No material lots match these filters." />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Lot code</Th>
              <Th>Material</Th>
              <Th>Manufacturer</Th>
              <Th>Received</Th>
              <Th>Status</Th>
            </tr>
          </thead>
          <tbody>
            {isLoading
              ? Array.from({ length: 5 }, (_, index) => <SkeletonRow key={index} columns={5} />)
              : rows.map((lot) => (
                  <Tr key={lot.id}>
                    <Td className="font-medium">
                      <Link to={`/materials/${lot.id}`} className="text-brand-700 hover:underline">
                        {lot.lotCode}
                      </Link>
                    </Td>
                    <Td>{lot.materialName}</Td>
                    <Td>{lot.manufacturer ?? '—'}</Td>
                    <Td>{formatDate(lot.receivedDate)}</Td>
                    <Td>
                      <StatusBadge {...toneFor(MATERIAL_LOT_STATUS_TONE, lot.status)} />
                    </Td>
                  </Tr>
                ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
