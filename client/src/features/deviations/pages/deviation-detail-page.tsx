import {
  DeviationClassification,
  DeviationStatus,
  RootCauseCategory,
  RootCauseMethod,
  SignatureMeaning,
  type DeviationData,
  type QualityLookupsData,
} from '@pharmaqms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { StatusBadge } from '../../../components/ui/badge';
import { Button, ButtonLink } from '../../../components/ui/button';
import { Card, CardHeader } from '../../../components/ui/card';
import { ChangeReasonDialog } from '../../../components/ui/change-reason-dialog';
import { Input, Select, Textarea } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { HistoryTab } from '../../../components/ui/history-tab';
import { PageHeader } from '../../../components/ui/page-header';
import { SignatureManifest } from '../../../components/ui/signature-manifest';
import { TwoStepSignDialog } from '../../../components/ui/two-step-sign-dialog';
import { extractErrorMessage } from '../../../lib/api-error';
import { fetchSignatures } from '../../../lib/esign-api';
import {
  addDeviationAddendum,
  cancelDeviation,
  downloadDeviationAttachment,
  downloadDeviationRecordPdf,
  extendDeviationDueDate,
  fetchCapas,
  fetchDeviation,
  fetchQualityLookups,
  linkDeviationCapa,
  logDeviation,
  submitDeviationForClosure,
  triageDeviation,
  updateDeviationInvestigation,
  uploadDeviationAttachment,
} from '../../../lib/quality-api';
import { CAPA_STATUS_TONE, DEVIATION_CLASSIFICATION_TONE, DEVIATION_STATUS_TONE, toneFor } from '../../../lib/status-tone';
import { formatDate, formatDateTime } from '../../../lib/tenant-time';
import { useAuth } from '../../auth/context/auth-context';
import { ExtendDueDateDialog } from '../components/extend-due-date-dialog';
import { formatEnumLabel } from '../../../lib/humanize';

const calendarDate = (iso: string | null): string => (iso ? iso.slice(0, 10) : '—');
const OPEN_STATUSES: DeviationStatus[] = [DeviationStatus.LOGGED, DeviationStatus.UNDER_INVESTIGATION, DeviationStatus.PENDING_QA_CLOSURE];

// DEV (SPEC.md §7.5): deviation detail — triage (e-signed, DEV-3), investigation and attachments
// (DEV-4), CAPA links (DEV-5), closure through the PLT-4 workflow and addenda (DEV-6), due-date
// extensions (DEV-7), the signature manifest and the mandatory HistoryTab.
export function DeviationDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'cancel' | 'extend' | null>(null);

  const permissions = user?.permissions ?? [];
  const canEdit = permissions.includes('deviations:edit');
  const canApprove = permissions.includes('deviations:approve');

  const { data: deviation, isLoading, error: loadError } = useQuery({
    queryKey: ['deviation', id],
    queryFn: () => fetchDeviation(id as string),
    enabled: Boolean(id),
  });
  const { data: signatures } = useQuery({
    queryKey: ['signatures', 'Deviation', id],
    queryFn: () => fetchSignatures('Deviation', id as string),
    enabled: Boolean(id),
  });
  const { data: lookups } = useQuery({ queryKey: ['quality-lookups'], queryFn: fetchQualityLookups });

  function refresh(next?: DeviationData): void {
    if (next) queryClient.setQueryData(['deviation', id], next);
    void queryClient.invalidateQueries({ queryKey: ['deviation', id] });
    void queryClient.invalidateQueries({ queryKey: ['signatures', 'Deviation', id] });
    void queryClient.invalidateQueries({ queryKey: ['audit-history', 'Deviation', id] });
  }

  const simpleMutation = useMutation({
    mutationFn: (action: () => Promise<DeviationData>) => action(),
    onSuccess: (next) => {
      setError(null);
      refresh(next);
    },
    onError: (err) => setError(extractErrorMessage(err) ?? 'The change could not be saved.'),
  });

  if (isLoading) return <p className="text-sm text-neutral-500">Loading…</p>;
  if (!deviation) return <p className="text-sm text-danger-600">{extractErrorMessage(loadError) ?? 'Deviation not found.'}</p>;

  const isReporter = deviation.reportedByUserId === user?.userId;
  const isInvestigator = deviation.investigatorUserId === user?.userId;
  const departmentName = lookups?.departments.find((department) => department.id === deviation.departmentId)?.name;
  const status = deviation.status;

  return (
    <div className="space-y-6">
      <PageHeader
        backTo={{ to: '/quality/deviations', label: 'Deviations' }}
        eyebrow={`${deviation.deviationNumber} — ${toneFor(DEVIATION_STATUS_TONE, status).label}`}
        title={deviation.title}
        description={`Reported by ${deviation.reportedByName} on ${formatDate(deviation.createdAt)}`}
        actions={
          <>
            <Button type="button" variant="secondary" onClick={() => void downloadDeviationRecordPdf(deviation.id, deviation.deviationNumber)}>
              Download PDF
            </Button>
            {status === DeviationStatus.DRAFT && (canEdit || isReporter) && (
              <>
                <Button type="button" variant="primary" onClick={() => simpleMutation.mutate(() => logDeviation(deviation.id))}>
                  Log deviation
                </Button>
                <Button type="button" variant="secondary" onClick={() => setDialog('cancel')}>
                  Cancel draft
                </Button>
              </>
            )}
            {canApprove && (status === DeviationStatus.UNDER_INVESTIGATION || status === DeviationStatus.PENDING_QA_CLOSURE) && (
              <Button type="button" variant="secondary" onClick={() => setDialog('extend')}>
                Extend due date
              </Button>
            )}
          </>
        }
      />

      {error && <p className="text-sm text-danger-600">{error}</p>}

      <Card>
        <CardHeader title="Report" />
        <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          <Field label="Type">{formatEnumLabel(deviation.type)}</Field>
          <Field label="Classification">
            {deviation.classification ? <StatusBadge {...toneFor(DEVIATION_CLASSIFICATION_TONE, deviation.classification)} /> : 'Not triaged'}
          </Field>
          <Field label="Occurred">{formatDateTime(deviation.occurredAt)}</Field>
          <Field label="Discovered">{calendarDate(deviation.discoveredOn)}</Field>
          <Field label="Department">{departmentName ?? '—'}</Field>
          <Field label="Product / batch">{deviation.productBatchRef ?? '—'}</Field>
          <Field label="Linked to">
            {deviation.links.length ? deviation.links.map((link) => `${link.entityCode} — ${link.entityName}`).join('; ') : '—'}
          </Field>
          <Field label="Related document">{deviation.documentVersionLabel ?? '—'}</Field>
          <Field label="Due">
            <span className={deviation.isOverdue ? 'font-semibold text-danger-600' : undefined}>
              {calendarDate(deviation.dueDate)}
              {deviation.isOverdue ? ' (overdue)' : ''}
            </span>
          </Field>
        </dl>
        <p className="mt-3 whitespace-pre-wrap text-sm text-neutral-800">{deviation.description}</p>
        {deviation.calibrationRecordId && <p className="mt-2 text-xs text-neutral-500">Raised from a failed calibration record.</p>}
      </Card>

      {status === DeviationStatus.LOGGED && canApprove && <TriageCard deviation={deviation} lookups={lookups} onDone={refresh} />}

      {deviation.triagedAt && (
        <Card>
          <CardHeader title="Triage" description={`Triaged ${formatDateTime(deviation.triagedAt)}`} />
          <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <Field label="Investigator">{deviation.investigatorName ?? '—'}</Field>
            <Field label="Immediate action / containment">{deviation.immediateAction ?? '—'}</Field>
            <Field label="Initial impact assessment">{deviation.initialImpactAssessment ?? '—'}</Field>
          </dl>
        </Card>
      )}

      {deviation.triagedAt && (
        <InvestigationCard
          deviation={deviation}
          editable={status === DeviationStatus.UNDER_INVESTIGATION && (canEdit || isInvestigator)}
          onSaved={refresh}
          onSubmitForClosure={() => simpleMutation.mutate(() => submitDeviationForClosure(deviation.id))}
        />
      )}

      <CapaLinksCard deviation={deviation} canLink={canEdit && OPEN_STATUSES.includes(status)} onLinked={refresh} />

      {status !== DeviationStatus.DRAFT && status !== DeviationStatus.CANCELLED && (
        <AddendaCard deviation={deviation} canAdd={canEdit} onAdded={refresh} />
      )}

      <Card>
        <CardHeader title="Signatures" />
        <div className="mt-2">
          <SignatureManifest signatures={signatures ?? []} />
        </div>
      </Card>

      <Card>
        <HistoryTab entityType="Deviation" entityId={deviation.id} />
      </Card>

      {dialog === 'cancel' && (
        <ChangeReasonDialog
          title="Cancel this draft deviation"
          description="The draft is kept on record as Cancelled — it is never deleted."
          confirmLabel="Cancel draft"
          onConfirm={async (reason) => {
            refresh(await cancelDeviation(deviation.id, reason));
            setDialog(null);
          }}
          onCancel={() => setDialog(null)}
        />
      )}
      {dialog === 'extend' && (
        <ExtendDueDateDialog
          currentDueDate={deviation.dueDate}
          onConfirm={async (dueDate, reason) => {
            refresh(await extendDeviationDueDate(deviation.id, dueDate, reason));
            setDialog(null);
          }}
          onCancel={() => setDialog(null)}
        />
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-neutral-500">{label}</dt>
      <dd className="text-neutral-900">{children}</dd>
    </div>
  );
}

// DEV-3: classification, containment, impact, investigator and (optionally) a due date other than
// the tenant default — then a fresh e-signature ("Reviewed by").
function TriageCard({ deviation, lookups, onDone }: { deviation: DeviationData; lookups?: QualityLookupsData; onDone: (next: DeviationData) => void }) {
  const [step, setStep] = useState<'note' | 'sign' | null>(null);
  const [classification, setClassification] = useState<DeviationClassification>(DeviationClassification.MINOR);
  const [immediateAction, setImmediateAction] = useState('');
  const [initialImpactAssessment, setInitialImpactAssessment] = useState('');
  const [investigatorUserId, setInvestigatorUserId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [error, setError] = useState<string | null>(null);

  const valid = immediateAction.trim() && initialImpactAssessment.trim() && investigatorUserId;

  return (
    <Card>
      <CardHeader
        title="QA triage"
        description="Classify, contain and assign an investigator. Triage is an e-signature."
        actions={
          <Button type="button" variant="primary" onClick={() => setStep('note')}>
            Triage
          </Button>
        }
      />
      {error && <p className="mt-2 text-sm text-danger-600">{error}</p>}
      {step && (
        <TwoStepSignDialog
          step={step}
          onStepChange={setStep}
          title={`Triage ${deviation.deviationNumber}`}
          meaning={SignatureMeaning.REVIEWED_BY}
          noteValid={Boolean(valid)}
          onSign={async (signingToken) => {
            try {
              onDone(
                await triageDeviation(deviation.id, {
                  signingToken,
                  classification,
                  immediateAction: immediateAction.trim(),
                  initialImpactAssessment: initialImpactAssessment.trim(),
                  investigatorUserId,
                  ...(dueDate ? { dueDate } : {}),
                }),
              );
              setError(null);
            } catch (err) {
              setError(extractErrorMessage(err) ?? 'Triage failed.');
            }
            setStep(null);
          }}
          onCancel={() => setStep(null)}
        >
          <FormField label="Classification" htmlFor="triage-class" required>
            <Select id="triage-class" value={classification} onChange={(e) => setClassification(e.target.value as DeviationClassification)}>
              {Object.values(DeviationClassification).map((value) => (
                <option key={value} value={value}>
                  {toneFor(DEVIATION_CLASSIFICATION_TONE, value).label}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="Immediate action / containment" htmlFor="triage-action" required>
            <Textarea id="triage-action" rows={2} value={immediateAction} onChange={(e) => setImmediateAction(e.target.value)} />
          </FormField>
          <FormField label="Initial impact assessment" htmlFor="triage-impact" required>
            <Textarea id="triage-impact" rows={2} value={initialImpactAssessment} onChange={(e) => setInitialImpactAssessment(e.target.value)} />
          </FormField>
          <FormField label="Investigator" htmlFor="triage-investigator" required>
            <Select id="triage-investigator" value={investigatorUserId} onChange={(e) => setInvestigatorUserId(e.target.value)}>
              <option value="">Choose…</option>
              {(lookups?.users ?? []).map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.fullName}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="Due date" htmlFor="triage-due" hint="Leave blank to use the site default for this class.">
            <Input id="triage-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </FormField>
        </TwoStepSignDialog>
      )}
    </Card>
  );
}

// DEV-4: root cause and product impact, attachments, then hand-off to QA closure (DEV-6).
function InvestigationCard({
  deviation,
  editable,
  onSaved,
  onSubmitForClosure,
}: {
  deviation: DeviationData;
  editable: boolean;
  onSaved: (next: DeviationData) => void;
  onSubmitForClosure: () => void;
}) {
  const [rootCauseMethod, setRootCauseMethod] = useState<RootCauseMethod | ''>(deviation.rootCauseMethod ?? '');
  const [rootCauseAnalysis, setRootCauseAnalysis] = useState(deviation.rootCauseAnalysis ?? '');
  const [rootCauseCategory, setRootCauseCategory] = useState<RootCauseCategory | ''>(deviation.rootCauseCategory ?? '');
  const [productImpactAssessment, setProductImpactAssessment] = useState(deviation.productImpactAssessment ?? '');
  const [message, setMessage] = useState<string | null>(null);

  const saveMutation = useMutation({
    mutationFn: () =>
      updateDeviationInvestigation(deviation.id, {
        ...(rootCauseMethod ? { rootCauseMethod } : {}),
        rootCauseAnalysis,
        ...(rootCauseCategory ? { rootCauseCategory } : {}),
        productImpactAssessment,
      }),
    onSuccess: (next) => {
      setMessage('Investigation saved.');
      onSaved(next);
    },
    onError: (err) => setMessage(extractErrorMessage(err) ?? 'Could not save the investigation.'),
  });

  const uploadMutation = useMutation({
    mutationFn: (file: File) => uploadDeviationAttachment(deviation.id, file),
    onSuccess: onSaved,
    onError: (err) => setMessage(extractErrorMessage(err) ?? 'Could not attach the file.'),
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    setMessage(null);
    saveMutation.mutate();
  }

  function handleFile(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0];
    if (file) uploadMutation.mutate(file);
    event.target.value = '';
  }

  return (
    <Card>
      <CardHeader
        title="Investigation"
        actions={
          editable && (
            <Button type="button" variant="primary" onClick={onSubmitForClosure}>
              Submit for QA closure
            </Button>
          )
        }
      />
      {editable ? (
        <form onSubmit={handleSubmit} className="mt-2 space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField label="Root-cause method" htmlFor="rc-method">
              <Select id="rc-method" value={rootCauseMethod} onChange={(e) => setRootCauseMethod(e.target.value as RootCauseMethod)}>
                <option value="">Choose…</option>
                <option value={RootCauseMethod.FIVE_WHY}>5-Why</option>
                <option value={RootCauseMethod.FISHBONE}>Fishbone</option>
                <option value={RootCauseMethod.OTHER}>Other</option>
              </Select>
            </FormField>
            <FormField label="Root-cause category" htmlFor="rc-category">
              <Select id="rc-category" value={rootCauseCategory} onChange={(e) => setRootCauseCategory(e.target.value as RootCauseCategory)}>
                <option value="">Choose…</option>
                {Object.values(RootCauseCategory).map((value) => (
                  <option key={value} value={value}>
                    {formatEnumLabel(value)}
                  </option>
                ))}
              </Select>
            </FormField>
          </div>
          <FormField label="Root-cause analysis" htmlFor="rc-analysis">
            <Textarea id="rc-analysis" rows={4} value={rootCauseAnalysis} onChange={(e) => setRootCauseAnalysis(e.target.value)} />
          </FormField>
          <FormField label="Product impact assessment" htmlFor="rc-impact">
            <Textarea id="rc-impact" rows={3} value={productImpactAssessment} onChange={(e) => setProductImpactAssessment(e.target.value)} />
          </FormField>
          <Button type="submit" variant="secondary" isLoading={saveMutation.isPending}>
            Save investigation
          </Button>
        </form>
      ) : (
        <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          <Field label="Method">{formatEnumLabel(deviation.rootCauseMethod)}</Field>
          <Field label="Category">{formatEnumLabel(deviation.rootCauseCategory)}</Field>
          <Field label="Analysis">
            <span className="whitespace-pre-wrap">{deviation.rootCauseAnalysis ?? '—'}</span>
          </Field>
          <Field label="Product impact">
            <span className="whitespace-pre-wrap">{deviation.productImpactAssessment ?? '—'}</span>
          </Field>
        </dl>
      )}
      {message && <p className="mt-2 text-sm text-neutral-700">{message}</p>}

      <div className="mt-4 border-t border-neutral-100 pt-3">
        <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500">Attachments</p>
        <ul className="mt-1 space-y-1 text-sm">
          {deviation.attachments.length === 0 && <li className="text-neutral-500">None yet.</li>}
          {deviation.attachments.map((attachment) => (
            <li key={attachment.id}>
              <button
                type="button"
                className="text-brand-700 hover:underline"
                onClick={() => void downloadDeviationAttachment(deviation.id, attachment.id, attachment.fileName)}
              >
                {attachment.fileName}
              </button>
              <span className="text-neutral-500">
                {' '}
                — {attachment.uploadedByName}, {formatDateTime(attachment.uploadedAt)}
              </span>
            </li>
          ))}
        </ul>
        {editable && (
          <label className="mt-2 inline-block cursor-pointer text-sm font-medium text-brand-700 hover:underline">
            Attach a file (PDF, image, Word or Excel, up to 20 MB)
            <input type="file" className="sr-only" accept=".pdf,.jpg,.jpeg,.png,.docx,.xlsx" onChange={handleFile} />
          </label>
        )}
      </div>
    </Card>
  );
}

// DEV-5: CAPAs raised from or linked to this deviation; "required" ones block closure.
function CapaLinksCard({ deviation, canLink, onLinked }: { deviation: DeviationData; canLink: boolean; onLinked: (next: DeviationData) => void }) {
  const { user } = useAuth();
  const canCreateCapa = user?.permissions.includes('capa:create') ?? false;
  const canViewCapa = user?.permissions.includes('capa:view') ?? false;
  const [capaId, setCapaId] = useState('');
  const [required, setRequired] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const open = OPEN_STATUSES.includes(deviation.status);

  const { data: capas } = useQuery({
    queryKey: ['capas', 'link-picker'],
    queryFn: () => fetchCapas({}, 1, 100),
    enabled: canLink && canViewCapa,
  });
  const linked = new Set(deviation.capaLinks.map((link) => link.capaId));

  async function link(): Promise<void> {
    setError(null);
    try {
      onLinked(await linkDeviationCapa(deviation.id, capaId, required));
      setCapaId('');
    } catch (err) {
      setError(extractErrorMessage(err) ?? 'Could not link the CAPA.');
    }
  }

  return (
    <Card>
      <CardHeader
        title="CAPAs"
        actions={
          open &&
          canCreateCapa && (
            <ButtonLink to={`/quality/capa/new?deviationId=${deviation.id}&deviationNumber=${encodeURIComponent(deviation.deviationNumber)}`} variant="secondary">
              Raise CAPA
            </ButtonLink>
          )
        }
      />
      <ul className="mt-2 space-y-1 text-sm">
        {deviation.capaLinks.length === 0 && <li className="text-neutral-500">No CAPAs linked.</li>}
        {deviation.capaLinks.map((link) => (
          <li key={link.capaId} className="flex flex-wrap items-center gap-2">
            <Link to={`/quality/capa/${link.capaId}`} className="font-medium text-brand-700 hover:underline">
              {link.capaNumber}
            </Link>
            <span>{link.title}</span>
            <StatusBadge {...toneFor(CAPA_STATUS_TONE, link.status)} />
            {link.requiredForClosure && <span className="text-xs text-neutral-500">required for closure</span>}
          </li>
        ))}
      </ul>
      {canLink && canViewCapa && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Select aria-label="Existing CAPA" value={capaId} onChange={(e) => setCapaId(e.target.value)} className="w-72">
            <option value="">Link an existing CAPA…</option>
            {(capas?.data ?? [])
              .filter((capa) => !linked.has(capa.id))
              .map((capa) => (
                <option key={capa.id} value={capa.id}>
                  {capa.capaNumber} — {capa.title}
                </option>
              ))}
          </Select>
          <label className="flex items-center gap-1 text-sm">
            <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} />
            Required for closure
          </label>
          <Button type="button" variant="secondary" size="sm" disabled={!capaId} onClick={() => void link()}>
            Link
          </Button>
        </div>
      )}
      {error && <p className="mt-2 text-sm text-danger-600">{error}</p>}
    </Card>
  );
}

// DEV-6: corrections are appended, never edited in place.
function AddendaCard({ deviation, canAdd, onAdded }: { deviation: DeviationData; canAdd: boolean; onAdded: (next: DeviationData) => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function add(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    try {
      onAdded(await addDeviationAddendum(deviation.id, text.trim()));
      setText('');
    } catch (err) {
      setError(extractErrorMessage(err) ?? 'Could not add the addendum.');
    }
  }

  return (
    <Card>
      <CardHeader title="Addenda" description="Corrections after logging are added here; the original record is never edited." />
      <ul className="mt-2 space-y-2 text-sm">
        {deviation.addenda.length === 0 && <li className="text-neutral-500">No addenda.</li>}
        {deviation.addenda.map((addendum) => (
          <li key={addendum.id} className="rounded bg-neutral-50 px-3 py-2">
            <p className="whitespace-pre-wrap">{addendum.text}</p>
            <p className="mt-1 text-xs text-neutral-500">
              {addendum.addedByName}, {formatDateTime(addendum.addedAt)}
            </p>
          </li>
        ))}
      </ul>
      {canAdd && (
        <form onSubmit={(event) => void add(event)} className="mt-3 space-y-2">
          <Textarea aria-label="Addendum" rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Add an addendum…" />
          <Button type="submit" variant="secondary" size="sm" disabled={!text.trim()}>
            Add addendum
          </Button>
        </form>
      )}
      {error && <p className="mt-2 text-sm text-danger-600">{error}</p>}
    </Card>
  );
}
