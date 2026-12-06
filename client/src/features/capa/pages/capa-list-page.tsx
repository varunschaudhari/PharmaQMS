import { CapaSource, CapaStatus, type CapaData } from '@pharmaqms/shared';
import { useQuery } from '@tanstack/react-query';
import { ClipboardCheck } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { StatusBadge } from '../../../components/ui/badge';
import { Button, ButtonLink } from '../../../components/ui/button';
import { Card } from '../../../components/ui/card';
import { EmptyState } from '../../../components/ui/empty-state';
import { SearchInput, Select } from '../../../components/ui/form-controls';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { exportCapas, fetchAssignedCapas, fetchCapaMetrics, fetchCapas, type CapaFilters } from '../../../lib/quality-api';
import { CAPA_STATUS_TONE, toneFor } from '../../../lib/status-tone';
import { useAuth } from '../../auth/context/auth-context';
import { formatEnumLabel } from '../../../lib/humanize';

const calendarDate = (iso: string | null): string => (iso ? iso.slice(0, 10) : '—');
const percent = (value: number | null): string => (value === null ? '—' : `${value}%`);

// CAPA-8: the CAPA register with metrics (on-time closure, effectiveness, ageing) and CSV / PDF
// export. People without capa:view see the CAPAs they own or hold an action on (CAPA-2).
export function CapaListPage() {
  const { user } = useAuth();
  const canView = user?.permissions.includes('capa:view') ?? false;
  const canCreate = user?.permissions.includes('capa:create') ?? false;

  return (
    <div className="space-y-6">
      <PageHeader
        title="CAPA"
        actions={
          canCreate && (
            <ButtonLink to="/quality/capa/new" variant="primary">
              New CAPA
            </ButtonLink>
          )
        }
      />
      {canView ? <Register /> : <AssignedList />}
    </div>
  );
}

function Register() {
  const [filters, setFilters] = useState<CapaFilters>({});
  const [exportError, setExportError] = useState<string | null>(null);
  const set = (patch: Partial<CapaFilters>) => setFilters((current) => ({ ...current, ...patch }));

  const { data, isLoading } = useQuery({ queryKey: ['capas', filters], queryFn: () => fetchCapas(filters) });
  const { data: metrics } = useQuery({ queryKey: ['capa-metrics', filters], queryFn: () => fetchCapaMetrics(filters) });

  async function runExport(format: 'csv' | 'pdf'): Promise<void> {
    setExportError(null);
    try {
      await exportCapas(filters, format);
    } catch {
      setExportError('The export could not be generated.');
    }
  }

  return (
    <>
      {metrics && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <Metric label="CAPAs" value={String(metrics.total)} />
          <Metric label="Open" value={String(metrics.open)} />
          <Metric label="Closed on time" value={percent(metrics.onTimeClosureRate)} />
          <Metric label="Verified effective" value={percent(metrics.effectivenessRate)} />
          <Metric label="Open > 90 days" value={String(metrics.ageing.find((bucket) => bucket.bucket === '>90')?.count ?? 0)} />
        </div>
      )}

      <Card>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <SearchInput aria-label="Search CAPAs" placeholder="Number or title…" value={filters.search ?? ''} onChange={(e) => set({ search: e.target.value })} />
          <Select aria-label="Status" value={filters.status ?? ''} onChange={(e) => set({ status: e.target.value || undefined })}>
            <option value="">All statuses</option>
            {Object.values(CapaStatus).map((status) => (
              <option key={status} value={status}>
                {toneFor(CAPA_STATUS_TONE, status).label}
              </option>
            ))}
          </Select>
          <Select aria-label="Source" value={filters.source ?? ''} onChange={(e) => set({ source: e.target.value || undefined })}>
            <option value="">All sources</option>
            {Object.values(CapaSource).map((source) => (
              <option key={source} value={source}>
                {formatEnumLabel(source)}
              </option>
            ))}
          </Select>
          <label className="flex items-center gap-2 text-sm text-neutral-700">
            <input type="checkbox" checked={Boolean(filters.overdue)} onChange={(e) => set({ overdue: e.target.checked || undefined })} />
            Overdue only
          </label>
        </div>
        <div className="mt-3 flex gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={() => void runExport('csv')}>
            Export CSV
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={() => void runExport('pdf')}>
            Export PDF
          </Button>
        </div>
        {exportError && <p className="mt-2 text-sm text-danger-600">{exportError}</p>}
      </Card>

      <CapaTable rows={data?.data ?? []} isLoading={isLoading} />
    </>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <p className="text-xs uppercase tracking-wide text-neutral-500">{label}</p>
      <p className="mt-1 text-xl font-semibold text-neutral-900">{value}</p>
    </Card>
  );
}

function AssignedList() {
  const { data, isLoading } = useQuery({ queryKey: ['capas-assigned'], queryFn: fetchAssignedCapas });
  return (
    <>
      <p className="text-sm text-neutral-600">CAPAs you own or hold an action on.</p>
      <CapaTable rows={data ?? []} isLoading={isLoading} />
    </>
  );
}

function CapaTable({ rows, isLoading }: { rows: CapaData[]; isLoading: boolean }) {
  if (!isLoading && rows.length === 0) {
    return <EmptyState icon={ClipboardCheck} title="No CAPAs to show." />;
  }
  return (
    <Table>
      <thead>
        <tr>
          <Th>Number</Th>
          <Th>Title</Th>
          <Th>Owner</Th>
          <Th>Target</Th>
          <Th>Actions</Th>
          <Th>Status</Th>
        </tr>
      </thead>
      <tbody>
        {isLoading
          ? Array.from({ length: 5 }, (_, index) => <SkeletonRow key={index} columns={6} />)
          : rows.map((capa) => (
              <Tr key={capa.id}>
                <Td className="font-medium">
                  <Link to={`/quality/capa/${capa.id}`} className="text-brand-700 hover:underline">
                    {capa.capaNumber}
                  </Link>
                </Td>
                <Td>{capa.title}</Td>
                <Td>{capa.ownerName}</Td>
                <Td className={capa.isOverdue ? 'font-semibold text-danger-600' : undefined}>
                  {calendarDate(capa.targetDate)}
                  {capa.isOverdue ? ' (overdue)' : ''}
                </Td>
                <Td>
                  {capa.actions.filter((action) => action.status === 'completed').length}/{capa.actions.length}
                </Td>
                <Td>
                  <StatusBadge {...toneFor(CAPA_STATUS_TONE, capa.status)} />
                </Td>
              </Tr>
            ))}
      </tbody>
    </Table>
  );
}
