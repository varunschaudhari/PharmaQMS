import { useQuery } from '@tanstack/react-query';
import { Building2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { StatusBadge } from '../../../components/ui/badge';
import { ButtonLink } from '../../../components/ui/button';
import { EmptyState } from '../../../components/ui/empty-state';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { fetchCalibrationAgencies } from '../../../lib/calibration-agency-api';
import { CALIBRATION_AGENCY_STATUS_TONE, toneFor } from '../../../lib/status-tone';
import { formatDate } from '../../../lib/tenant-time';

// EQP-11: external calibration agency register.
export function CalibrationAgenciesListPage() {
  const { data: agencies, isLoading } = useQuery({ queryKey: ['calibration-agencies'], queryFn: fetchCalibrationAgencies });
  const rows = agencies ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Calibration Agencies"
        actions={
          <>
            <Link to="/equipment/calibration-agencies/due" className="text-sm text-neutral-600 hover:underline">
              Due by agency
            </Link>
            <Link to="/equipment/calibration-agencies/certificates" className="text-sm text-neutral-600 hover:underline">
              Certificate registry
            </Link>
            <ButtonLink to="/equipment/calibration-agencies/new" variant="primary">
              New agency
            </ButtonLink>
          </>
        }
      />

      {!isLoading && rows.length === 0 ? (
        <EmptyState icon={Building2} title="No calibration agencies configured yet." />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Name</Th>
              <Th>Accreditation No.</Th>
              <Th>Valid until</Th>
              <Th>Status</Th>
            </tr>
          </thead>
          <tbody>
            {isLoading
              ? Array.from({ length: 4 }, (_, index) => <SkeletonRow key={index} columns={4} />)
              : rows.map((agency) => {
                  const expired = agency.accreditationValidUntil !== null && new Date(agency.accreditationValidUntil) < new Date();
                  return (
                    <Tr key={agency.id}>
                      <Td className="font-medium">
                        <Link to={`/equipment/calibration-agencies/${agency.id}`} className="text-brand-700 hover:underline">
                          {agency.name}
                        </Link>
                      </Td>
                      <Td>{agency.accreditationNumber ?? '—'}</Td>
                      <Td className={expired ? 'font-semibold text-danger-600' : ''}>
                        {agency.accreditationValidUntil ? formatDate(agency.accreditationValidUntil) : '—'}
                        {expired && ' (expired)'}
                      </Td>
                      <Td>
                        <StatusBadge {...toneFor(CALIBRATION_AGENCY_STATUS_TONE, agency.status)} />
                      </Td>
                    </Tr>
                  );
                })}
          </tbody>
        </Table>
      )}
    </div>
  );
}
