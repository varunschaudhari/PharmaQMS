import { EquipmentStatus } from '@pharmaqms/shared';
import { useQuery } from '@tanstack/react-query';
import { Wrench } from 'lucide-react';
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
import { EQUIPMENT_STATUS_TONE, toneFor } from '../../../lib/status-tone';
import { fetchEquipmentList } from '../../../lib/equipment-api';

const STATUS_CHIPS: Array<{ value: EquipmentStatus | ''; label: string }> = [
  { value: '', label: 'All' },
  { value: EquipmentStatus.ACTIVE, label: 'Active' },
  { value: EquipmentStatus.UNDER_MAINTENANCE, label: 'Under Maintenance' },
  { value: EquipmentStatus.UNDER_QUALIFICATION, label: 'Under Qualification' },
  { value: EquipmentStatus.DO_NOT_USE, label: 'Do Not Use' },
  { value: EquipmentStatus.RETIRED, label: 'Retired' },
];

// EQP-1: equipment register.
export function EquipmentListPage() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<EquipmentStatus | ''>('');

  const { data, isLoading } = useQuery({
    queryKey: ['equipment', search, status],
    queryFn: () => fetchEquipmentList({ search: search || undefined, status: status || undefined, limit: 50 }),
  });

  const rows = data?.data ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Equipment"
        actions={
          <>
            <ExportAuditButton entityType="Equipment" label="Export audit history" />
            <ButtonLink to="/equipment/new" variant="primary">
              New equipment
            </ButtonLink>
          </>
        }
      />

      <SearchInput
        aria-label="Search equipment"
        placeholder="Search code or name…"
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
        <EmptyState icon={Wrench} title="No equipment matches these filters." />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Code</Th>
              <Th>Name</Th>
              <Th>Location</Th>
              <Th>GMP-critical</Th>
              <Th>Status</Th>
            </tr>
          </thead>
          <tbody>
            {isLoading
              ? Array.from({ length: 5 }, (_, index) => <SkeletonRow key={index} columns={5} />)
              : rows.map((equipment) => (
                  <Tr key={equipment.id}>
                    <Td className="font-medium">
                      <Link to={`/equipment/${equipment.id}`} className="text-brand-700 hover:underline">
                        {equipment.equipmentCode}
                      </Link>
                    </Td>
                    <Td>{equipment.name}</Td>
                    <Td>{equipment.location}</Td>
                    <Td>{equipment.isGmpCritical ? 'Yes' : 'No'}</Td>
                    <Td>
                      <StatusBadge {...toneFor(EQUIPMENT_STATUS_TONE, equipment.status)} />
                    </Td>
                  </Tr>
                ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
