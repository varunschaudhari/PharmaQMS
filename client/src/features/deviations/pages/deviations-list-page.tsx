import { DeviationClassification, DeviationStatus, RootCauseCategory, type DeviationData } from '@pharmaqms/shared';
import { useQuery } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { StatusBadge } from '../../../components/ui/badge';
import { Button, ButtonLink } from '../../../components/ui/button';
import { Card, CardHeader } from '../../../components/ui/card';
import { EmptyState } from '../../../components/ui/empty-state';
import { Input, SearchInput, Select } from '../../../components/ui/form-controls';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { exportDeviations, fetchAssignedDeviations, fetchDeviations, fetchDeviationTrend, type DeviationFilters } from '../../../lib/quality-api';
import { DEVIATION_CLASSIFICATION_TONE, DEVIATION_STATUS_TONE, toneFor } from '../../../lib/status-tone';
import { formatDate } from '../../../lib/tenant-time';
import { useAuth } from '../../auth/context/auth-context';
import { formatEnumLabel } from '../../../lib/humanize';

const calendarDate = (iso: string | null): string => (iso ? iso.slice(0, 10) : '—');

// DEV-9: the deviation register — filters, trend counts, CSV / PDF export. People without
// deviations:view see only what they reported or are investigating (DEV-1 / DEV-4).
export function DeviationsListPage() {
  const { user } = useAuth();
  const canView = user?.permissions.includes('deviations:view') ?? false;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Deviations"
        actions={
          <ButtonLink to="/quality/deviations/new" variant="primary">
            Report deviation
          </ButtonLink>
        }
      />
      {canView ? <Register /> : <AssignedList />}
    </div>
  );
}

function Register() {
  const [filters, setFilters] = useState<DeviationFilters>({});
  const [exportError, setExportError] = useState<string | null>(null);
  const set = (patch: Partial<DeviationFilters>) => setFilters((current) => ({ ...current, ...patch }));

  const { data, isLoading } = useQuery({ queryKey: ['deviations', filters], queryFn: () => fetchDeviations(filters) });
  const { data: trend } = useQuery({ queryKey: ['deviation-trend', filters], queryFn: () => fetchDeviationTrend(filters) });

  async function runExport(format: 'csv' | 'pdf'): Promise<void> {
    setExportError(null);
    try {
      await exportDeviations(filters, format);
    } catch {
      setExportError('The export could not be generated.');
    }
  }

  return (
    <>
      <Card>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <SearchInput aria-label="Search deviations" placeholder="Number, title or batch…" value={filters.search ?? ''} onChange={(e) => set({ search: e.target.value })} />
          <Select aria-label="Status" value={filters.status ?? ''} onChange={(e) => set({ status: e.target.value || undefined })}>
            <option value="">All statuses</option>
            {Object.values(DeviationStatus).map((status) => (
              <option key={status} value={status}>
                {toneFor(DEVIATION_STATUS_TONE, status).label}
              </option>
            ))}
          </Select>
          <Select aria-label="Classification" value={filters.classification ?? ''} onChange={(e) => set({ classification: e.target.value || undefined })}>
            <option value="">All classes</option>
            {Object.values(DeviationClassification).map((value) => (
              <option key={value} value={value}>
                {toneFor(DEVIATION_CLASSIFICATION_TONE, value).label}
              </option>
            ))}
          </Select>
          <Select aria-label="Root-cause category" value={filters.rootCauseCategory ?? ''} onChange={(e) => set({ rootCauseCategory: e.target.value || undefined })}>
            <option value="">All root causes</option>
            {Object.values(RootCauseCategory).map((value) => (
              <option key={value} value={value}>
                {formatEnumLabel(value)}
              </option>
            ))}
          </Select>
          <label className="flex items-center gap-2 text-sm text-neutral-700">
            From
            <Input aria-label="Occurred from" type="date" value={filters.from ?? ''} onChange={(e) => set({ from: e.target.value || undefined })} />
          </label>
          <label className="flex items-center gap-2 text-sm text-neutral-700">
            To
            <Input aria-label="Occurred to" type="date" value={filters.to ?? ''} onChange={(e) => set({ to: e.target.value || undefined })} />
          </label>
          <label className="flex items-center gap-2 text-sm text-neutral-700">
            <input type="checkbox" checked={Boolean(filters.overdue)} onChange={(e) => set({ overdue: e.target.checked || undefined })} />
            Overdue only
          </label>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => void runExport('csv')}>
              Export CSV
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={() => void runExport('pdf')}>
              Export PDF
            </Button>
          </div>
        </div>
        {exportError && <p className="mt-2 text-sm text-danger-600">{exportError}</p>}
      </Card>

      {trend && trend.total > 0 && (
        <Card>
          <CardHeader title={`Trend — ${trend.total} deviation${trend.total === 1 ? '' : 's'}`} />
          <div className="mt-2 grid grid-cols-1 gap-4 text-sm sm:grid-cols-3">
            <TrendList title="By class" counts={trend.byClassification} />
            <TrendList title="By root cause" counts={trend.byRootCauseCategory} />
            <TrendList title="By month" counts={Object.fromEntries(trend.byMonth.map(({ month, count }) => [month, count]))} />
          </div>
        </Card>
      )}

      <DeviationTable rows={data?.data ?? []} isLoading={isLoading} />
    </>
  );
}

function TrendList({ title, counts }: { title: string; counts: Record<string, number> }) {
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500">{title}</p>
      <ul className="mt-1 space-y-0.5">
        {Object.entries(counts).map(([key, count]) => (
          <li key={key} className="flex justify-between gap-2">
            <span className="text-neutral-700">{formatEnumLabel(key)}</span>
            <span className="font-medium">{count}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function AssignedList() {
  const { data, isLoading } = useQuery({ queryKey: ['deviations-assigned'], queryFn: fetchAssignedDeviations });
  return (
    <>
      <p className="text-sm text-neutral-600">Deviations you reported or are investigating.</p>
      <DeviationTable rows={data ?? []} isLoading={isLoading} />
    </>
  );
}

function DeviationTable({ rows, isLoading }: { rows: DeviationData[]; isLoading: boolean }) {
  if (!isLoading && rows.length === 0) {
    return <EmptyState icon={TriangleAlert} title="No deviations to show." />;
  }
  return (
    <Table>
      <thead>
        <tr>
          <Th>Number</Th>
          <Th>Title</Th>
          <Th>Class</Th>
          <Th>Occurred</Th>
          <Th>Due</Th>
          <Th>Status</Th>
        </tr>
      </thead>
      <tbody>
        {isLoading
          ? Array.from({ length: 5 }, (_, index) => <SkeletonRow key={index} columns={6} />)
          : rows.map((deviation) => (
              <Tr key={deviation.id}>
                <Td className="font-medium">
                  <Link to={`/quality/deviations/${deviation.id}`} className="text-brand-700 hover:underline">
                    {deviation.deviationNumber}
                  </Link>
                </Td>
                <Td>{deviation.title}</Td>
                <Td>{deviation.classification ? <StatusBadge {...toneFor(DEVIATION_CLASSIFICATION_TONE, deviation.classification)} /> : '—'}</Td>
                <Td>{formatDate(deviation.occurredAt)}</Td>
                <Td className={deviation.isOverdue ? 'font-semibold text-danger-600' : undefined}>
                  {calendarDate(deviation.dueDate)}
                  {deviation.isOverdue ? ' (overdue)' : ''}
                </Td>
                <Td>
                  <StatusBadge {...toneFor(DEVIATION_STATUS_TONE, deviation.status)} />
                </Td>
              </Tr>
            ))}
      </tbody>
    </Table>
  );
}
