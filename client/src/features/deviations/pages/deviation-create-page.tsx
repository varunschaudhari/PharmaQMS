import type { QualityLinkEntityType } from '@pharmaqms/shared';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { PageHeader } from '../../../components/ui/page-header';
import { DeviationReportForm, type PrefilledLink } from '../components/deviation-report-form';

const LINK_PARAMS: Array<[string, QualityLinkEntityType]> = [
  ['equipmentId', 'Equipment'],
  ['roomId', 'Room'],
  ['materialLotId', 'MaterialLot'],
];

// DEV-1 / DEV-8: report a deviation. `?equipmentId=…&linkLabel=…&calibrationRecordId=…` arrives
// from the calibration panel's "Raise deviation" (DEV-8).
export function DeviationCreatePage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const linkParam = LINK_PARAMS.find(([param]) => searchParams.get(param));
  const link: PrefilledLink | undefined = linkParam
    ? { entityType: linkParam[1], entityId: searchParams.get(linkParam[0]) as string, label: searchParams.get('linkLabel') ?? linkParam[1] }
    : undefined;

  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader backTo={{ to: '/quality/deviations', label: 'Deviations' }} title="Report a deviation" />
      <div className="rounded-lg border border-neutral-200 bg-surface p-5 shadow-card">
        <DeviationReportForm
          link={link}
          calibrationRecordId={searchParams.get('calibrationRecordId') ?? undefined}
          onCreated={(deviation) => navigate(`/quality/deviations/${deviation.id}`)}
        />
      </div>
    </div>
  );
}
