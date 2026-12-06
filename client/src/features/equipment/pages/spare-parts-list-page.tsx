import { useQuery } from '@tanstack/react-query';
import { Cog } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { StatusBadge } from '../../../components/ui/badge';
import { ButtonLink } from '../../../components/ui/button';
import { EmptyState } from '../../../components/ui/empty-state';
import { SearchInput } from '../../../components/ui/form-controls';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { fetchSpareParts } from '../../../lib/spare-part-api';
import { SPARE_PART_STATUS_TONE, toneFor } from '../../../lib/status-tone';

// EQP-12: spare-parts catalog register (SPEC.md §7.3).
export function SparePartsListPage() {
  const [search, setSearch] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['spare-parts', search],
    queryFn: () => fetchSpareParts({ search: search || undefined, limit: 50 }),
  });

  const rows = data?.data ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Spare parts"
        actions={
          <ButtonLink to="/equipment/spare-parts/new" variant="primary">
            New spare part
          </ButtonLink>
        }
      />

      <SearchInput
        aria-label="Search spare parts"
        placeholder="Search part number, name, or supplier…"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        className="w-64"
      />

      {!isLoading && rows.length === 0 ? (
        <EmptyState icon={Cog} title="No spare parts match these filters." />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Part number</Th>
              <Th>Name</Th>
              <Th>Supplier</Th>
              <Th>Linked equipment</Th>
              <Th>Status</Th>
            </tr>
          </thead>
          <tbody>
            {isLoading
              ? Array.from({ length: 5 }, (_, index) => <SkeletonRow key={index} columns={5} />)
              : rows.map((part) => (
                  <Tr key={part.id}>
                    <Td className="font-medium">
                      <Link to={`/equipment/spare-parts/${part.id}`} className="text-brand-700 hover:underline">
                        {part.partNumber}
                      </Link>
                    </Td>
                    <Td>{part.name}</Td>
                    <Td>{part.supplier ?? '—'}</Td>
                    <Td>{part.linkedEquipmentIds.length}</Td>
                    <Td>
                      <StatusBadge {...toneFor(SPARE_PART_STATUS_TONE, part.status)} />
                    </Td>
                  </Tr>
                ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
