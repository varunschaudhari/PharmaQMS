import { useQuery } from '@tanstack/react-query';
import { FileText } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState } from '../../../components/ui/empty-state';
import { Input, Select } from '../../../components/ui/form-controls';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { fetchCalibrationAgencies, fetchCalibrationCertificateRegistry, openCalibrationRecordCertificate } from '../../../lib/calibration-agency-api';
import { formatDate } from '../../../lib/tenant-time';

// EQP-11 (e): certificate registry — every uploaded calibration certificate, filterable by
// agency/equipment/date.
export function CalibrationCertificateRegistryPage() {
  const [agencyId, setAgencyId] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const { data: agencies } = useQuery({ queryKey: ['calibration-agencies'], queryFn: fetchCalibrationAgencies });
  const { data: entries, isLoading } = useQuery({
    queryKey: ['calibration-certificate-registry', agencyId, fromDate, toDate],
    queryFn: () => fetchCalibrationCertificateRegistry({ agencyId: agencyId || undefined, fromDate: fromDate || undefined, toDate: toDate || undefined }),
  });
  const rows = entries ?? [];

  return (
    <div className="space-y-6">
      <PageHeader title="Calibration certificate registry" />

      <div className="flex flex-wrap items-center gap-3">
        <Select aria-label="Filter by agency" value={agencyId} onChange={(event) => setAgencyId(event.target.value)} className="w-auto">
          <option value="">All agencies</option>
          {(agencies ?? []).map((agency) => (
            <option key={agency.id} value={agency.id}>
              {agency.name}
            </option>
          ))}
        </Select>
        <Input aria-label="From date" type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} className="w-auto" />
        <Input aria-label="To date" type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} className="w-auto" />
      </div>

      {!isLoading && rows.length === 0 ? (
        <EmptyState icon={FileText} title="No calibration certificates match these filters." />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Equipment</Th>
              <Th>Agency</Th>
              <Th>Performed</Th>
              <Th>Result</Th>
              <Th>Certificate</Th>
            </tr>
          </thead>
          <tbody>
            {isLoading
              ? Array.from({ length: 4 }, (_, index) => <SkeletonRow key={index} columns={5} />)
              : rows.map((entry) => (
                  <Tr key={entry.recordId}>
                    <Td>
                      <Link to={`/equipment/${entry.equipmentId}`} className="text-brand-700 hover:underline">
                        {entry.equipmentCode} — {entry.equipmentName}
                      </Link>
                    </Td>
                    <Td>{entry.agencyName ?? '—'}</Td>
                    <Td>{formatDate(entry.performedDate)}</Td>
                    <Td className={entry.result === 'fail' ? 'font-semibold text-danger-600' : 'text-success-700'}>{entry.result.toUpperCase()}</Td>
                    <Td>
                      <button type="button" onClick={() => void openCalibrationRecordCertificate(entry.equipmentId, entry.recordId)} className="text-neutral-600 hover:underline">
                        {entry.certificateFileName}
                      </button>
                    </Td>
                  </Tr>
                ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
