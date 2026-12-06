import { ChangeRequestStatus, ChangeRisk, ChangeType, type ChangeRequestData } from '@pharmaqms/shared';
import { useQuery } from '@tanstack/react-query';
import { GitPullRequestArrow } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { StatusBadge } from '../../../components/ui/badge';
import { Button, ButtonLink } from '../../../components/ui/button';
import { Card } from '../../../components/ui/card';
import { EmptyState } from '../../../components/ui/empty-state';
import { Input, Select } from '../../../components/ui/form-controls';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { exportChangeRequests, fetchAssignedChangeRequests, fetchChangeAgeing, fetchChangeRequests, type ChangeFilters } from '../../../lib/quality-api';
import { CHANGE_REQUEST_STATUS_TONE, toneFor } from '../../../lib/status-tone';
import { formatDate } from '../../../lib/tenant-time';
import { useAuth } from '../../auth/context/auth-context';

const words = (value: string | null): string => (value ? value.replace(/_/g, ' ') : '—');

// CHG-9: the change-control register with ageing and CSV / PDF export. People without
// change_control:view see the requests they raised, assess or hold a task on.
export function ChangeRequestsListPage() {
  const { user } = useAuth();
  const canView = user?.permissions.includes('change_control:view') ?? false;
  const canCreate = user?.permissions.includes('change_control:create') ?? false;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Change control"
        actions={
          canCreate && (
            <ButtonLink to="/quality/change-control/new" variant="primary">
              Raise change
            </ButtonLink>
          )
        }
      />
      {canView ? <Register /> : <AssignedList />}
    </div>
  );
}

function Register() {
  const [filters, setFilters] = useState<ChangeFilters>({});
  const [exportError, setExportError] = useState<string | null>(null);
  const set = (patch: Partial<ChangeFilters>) => setFilters((current) => ({ ...current, ...patch }));
  const { data, isLoading } = useQuery({ queryKey: ['change-requests', filters], queryFn: () => fetchChangeRequests(filters) });
  const { data: ageing } = useQuery({ queryKey: ['change-ageing', filters], queryFn: () => fetchChangeAgeing(filters) });

  async function runExport(format: 'csv' | 'pdf'): Promise<void> {
    setExportError(null);
    try {
      await exportChangeRequests(filters, format);
    } catch {
      setExportError('The export could not be generated.');
    }
  }

  return (
    <>
      {ageing && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Metric label="Change requests" value={ageing.total} />
          <Metric label="Open" value={ageing.open} />
          <Metric label="Closed" value={ageing.closed} />
          <Metric label="Open > 90 days" value={ageing.ageing.find((bucket) => bucket.bucket === '>90')?.count ?? 0} />
        </div>
      )}
      <Card>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Input aria-label="Search change requests" placeholder="Number or title…" value={filters.search ?? ''} onChange={(e) => set({ search: e.target.value })} />
          <Select aria-label="Status" value={filters.status ?? ''} onChange={(e) => set({ status: e.target.value || undefined })}>
            <option value="">All statuses</option>
            {Object.values(ChangeRequestStatus).map((status) => (
              <option key={status} value={status}>
                {toneFor(CHANGE_REQUEST_STATUS_TONE, status).label}
              </option>
            ))}
          </Select>
          <Select aria-label="Change type" value={filters.changeType ?? ''} onChange={(e) => set({ changeType: e.target.value || undefined })}>
            <option value="">All types</option>
            {Object.values(ChangeType).map((value) => (
              <option key={value} value={value}>
                {words(value)}
              </option>
            ))}
          </Select>
          <Select aria-label="Risk" value={filters.risk ?? ''} onChange={(e) => set({ risk: e.target.value || undefined })}>
            <option value="">All risks</option>
            <option value={ChangeRisk.MINOR}>Minor</option>
            <option value={ChangeRisk.MAJOR}>Major</option>
          </Select>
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
      <ChangeTable rows={data?.data ?? []} isLoading={isLoading} />
    </>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <Card>
      <p className="text-xs uppercase tracking-wide text-neutral-500">{label}</p>
      <p className="mt-1 text-xl font-semibold text-neutral-900">{value}</p>
    </Card>
  );
}

function AssignedList() {
  const { data, isLoading } = useQuery({ queryKey: ['change-requests-assigned'], queryFn: fetchAssignedChangeRequests });
  return (
    <>
      <p className="text-sm text-neutral-600">Change requests you raised, assess or hold a task on.</p>
      <ChangeTable rows={data ?? []} isLoading={isLoading} />
    </>
  );
}

function ChangeTable({ rows, isLoading }: { rows: ChangeRequestData[]; isLoading: boolean }) {
  if (!isLoading && rows.length === 0) return <EmptyState icon={GitPullRequestArrow} title="No change requests to show." />;
  return (
    <Table>
      <thead>
        <tr>
          <Th>Number</Th>
          <Th>Title</Th>
          <Th>Type</Th>
          <Th>Risk</Th>
          <Th>Raised</Th>
          <Th>Status</Th>
        </tr>
      </thead>
      <tbody>
        {isLoading
          ? Array.from({ length: 5 }, (_, index) => <SkeletonRow key={index} columns={6} />)
          : rows.map((change) => (
              <Tr key={change.id}>
                <Td className="font-medium">
                  <Link to={`/quality/change-control/${change.id}`} className="text-brand-700 hover:underline">
                    {change.changeNumber}
                  </Link>
                </Td>
                <Td>{change.title}</Td>
                <Td className="capitalize">{words(change.changeType)}</Td>
                <Td className="capitalize">{words(change.riskClassification)}</Td>
                <Td>{formatDate(change.createdAt)}</Td>
                <Td>
                  <StatusBadge {...toneFor(CHANGE_REQUEST_STATUS_TONE, change.status)} />
                </Td>
              </Tr>
            ))}
      </tbody>
    </Table>
  );
}
