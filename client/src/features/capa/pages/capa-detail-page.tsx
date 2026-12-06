import {
  CapaActionKind,
  CapaActionStatus,
  CapaActionType,
  CapaStatus,
  EffectivenessOutcome,
  SignatureMeaning,
  type CapaActionData,
  type CapaData,
  type QualityDocumentVersionData,
  type QualityLookupsData,
} from '@pharmaqms/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { StatusBadge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Card, CardHeader } from '../../../components/ui/card';
import { ChangeReasonDialog } from '../../../components/ui/change-reason-dialog';
import { Input, Select, Textarea } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { HistoryTab } from '../../../components/ui/history-tab';
import { PageHeader } from '../../../components/ui/page-header';
import { SignatureManifest } from '../../../components/ui/signature-manifest';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { TwoStepSignDialog } from '../../../components/ui/two-step-sign-dialog';
import { extractErrorMessage } from '../../../lib/api-error';
import { fetchSignatures } from '../../../lib/esign-api';
import {
  addCapaAction,
  cancelCapa,
  completeCapaAction,
  downloadCapaEvidence,
  downloadCapaRecordPdf,
  extendCapaDueDate,
  fetchCapa,
  fetchDocumentVersionsOf,
  fetchQualityLookups,
  linkCapaActionRevision,
  recordCapaEffectiveness,
  removeCapaAction,
  submitCapaPlan,
  updateCapaDraft,
  uploadCapaEvidence,
} from '../../../lib/quality-api';
import { CAPA_STATUS_TONE, toneFor } from '../../../lib/status-tone';
import { formatDate, formatDateTime } from '../../../lib/tenant-time';
import { useAuth } from '../../auth/context/auth-context';
import { DocumentVersionPicker } from '../../deviations/components/document-version-picker';
import { ExtendDueDateDialog } from '../../deviations/components/extend-due-date-dialog';
import { formatEnumLabel } from '../../../lib/humanize';

const calendarDate = (iso: string | null): string => (iso ? iso.slice(0, 10) : '—');

// CAPA (SPEC.md §7.6): plan editing while draft, PLT-4 plan approval (CAPA-3), owner evidence +
// e-signed completion (CAPA-2), e-signed effectiveness verdict (CAPA-4), reasoned due-date
// extensions (CAPA-5), the signature manifest and the mandatory HistoryTab.
export function CapaDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'cancel' | 'extend' | 'effectiveness' | null>(null);

  const permissions = user?.permissions ?? [];
  const canEdit = permissions.includes('capa:edit');
  const canApprove = permissions.includes('capa:approve');

  const { data: capa, isLoading, error: loadError } = useQuery({ queryKey: ['capa', id], queryFn: () => fetchCapa(id as string), enabled: Boolean(id) });
  const { data: signatures } = useQuery({
    queryKey: ['signatures', 'Capa', id],
    queryFn: () => fetchSignatures('Capa', id as string),
    enabled: Boolean(id),
  });
  const { data: lookups } = useQuery({ queryKey: ['quality-lookups'], queryFn: fetchQualityLookups });

  function refresh(next?: CapaData): void {
    if (next) queryClient.setQueryData(['capa', id], next);
    void queryClient.invalidateQueries({ queryKey: ['capa', id] });
    void queryClient.invalidateQueries({ queryKey: ['signatures', 'Capa', id] });
    void queryClient.invalidateQueries({ queryKey: ['audit-history', 'Capa', id] });
  }

  async function run(action: () => Promise<CapaData>): Promise<void> {
    setError(null);
    try {
      refresh(await action());
    } catch (err) {
      setError(extractErrorMessage(err) ?? 'The change could not be saved.');
    }
  }

  if (isLoading) return <p className="text-sm text-neutral-500">Loading…</p>;
  if (!capa) return <p className="text-sm text-danger-600">{extractErrorMessage(loadError) ?? 'CAPA not found.'}</p>;

  const isDraft = capa.status === CapaStatus.DRAFT;
  const isLive = capa.status === CapaStatus.IN_PROGRESS || capa.status === CapaStatus.PENDING_EFFECTIVENESS_CHECK;

  return (
    <div className="space-y-6">
      <PageHeader
        backTo={{ to: '/quality/capa', label: 'CAPA' }}
        eyebrow={`${capa.capaNumber} — ${toneFor(CAPA_STATUS_TONE, capa.status).label}`}
        title={capa.title}
        description={`Owner ${capa.ownerName} · target ${calendarDate(capa.targetDate)}${capa.isOverdue ? ' (overdue)' : ''}`}
        actions={
          <>
            <Button type="button" variant="secondary" onClick={() => void downloadCapaRecordPdf(capa.id, capa.capaNumber)}>
              Download PDF
            </Button>
            {isDraft && canEdit && (
              <>
                <Button type="button" variant="primary" onClick={() => void run(() => submitCapaPlan(capa.id))}>
                  Submit plan for approval
                </Button>
                <Button type="button" variant="secondary" onClick={() => setDialog('cancel')}>
                  Cancel CAPA
                </Button>
              </>
            )}
            {isLive && canApprove && (
              <Button type="button" variant="secondary" onClick={() => setDialog('extend')}>
                Extend a due date
              </Button>
            )}
            {capa.status === CapaStatus.PENDING_EFFECTIVENESS_CHECK && canApprove && (
              <Button type="button" variant="primary" onClick={() => setDialog('effectiveness')}>
                Record effectiveness
              </Button>
            )}
          </>
        }
      />

      {error && <p className="text-sm text-danger-600">{error}</p>}

      <PlanCard capa={capa} editable={isDraft && canEdit} lookups={lookups} onSaved={refresh} />

      <ActionsCard capa={capa} editable={isDraft && canEdit} canEditAny={canEdit} lookups={lookups} userId={user?.userId} onChanged={refresh} />

      {capa.effectivenessOutcome && (
        <Card>
          <CardHeader title="Effectiveness check" />
          <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <Field label="Outcome">
              <StatusBadge tone={capa.effectivenessOutcome === EffectivenessOutcome.EFFECTIVE ? 'success' : 'danger'} label={formatEnumLabel(capa.effectivenessOutcome)} />
            </Field>
            <Field label="Verified by">
              {capa.effectivenessCheckedByName ?? '—'}, {formatDateTime(capa.effectivenessCheckedAt)}
            </Field>
            <Field label="Justification">
              <span className="whitespace-pre-wrap">{capa.effectivenessJustification ?? '—'}</span>
            </Field>
            {capa.followUpCapaId && (
              <Field label="Follow-up CAPA">
                <Link to={`/quality/capa/${capa.followUpCapaId}`} className="text-brand-700 hover:underline">
                  Open follow-up
                </Link>
              </Field>
            )}
          </dl>
        </Card>
      )}

      <Card>
        <CardHeader title="Signatures" />
        <div className="mt-2">
          <SignatureManifest signatures={signatures ?? []} />
        </div>
      </Card>

      <Card>
        <HistoryTab entityType="Capa" entityId={capa.id} />
      </Card>

      {dialog === 'cancel' && (
        <ChangeReasonDialog
          title="Cancel this CAPA"
          description="A draft CAPA is kept on record as Cancelled — it is never deleted."
          confirmLabel="Cancel CAPA"
          onConfirm={async (reason) => {
            refresh(await cancelCapa(capa.id, reason));
            setDialog(null);
          }}
          onCancel={() => setDialog(null)}
        />
      )}
      {dialog === 'extend' && <ExtendCapaDialog capa={capa} onDone={(next) => (refresh(next), setDialog(null))} onCancel={() => setDialog(null)} />}
      {dialog === 'effectiveness' && (
        <EffectivenessDialog capa={capa} onDone={(next) => (refresh(next), setDialog(null))} onError={setError} onCancel={() => setDialog(null)} />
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

// CAPA-1 / CAPA-4: problem, links, target and effectiveness criteria — editable only as a draft.
function PlanCard({ capa, editable, lookups, onSaved }: { capa: CapaData; editable: boolean; lookups?: QualityLookupsData; onSaved: (next: CapaData) => void }) {
  const [problemStatement, setProblemStatement] = useState(capa.problemStatement);
  const [ownerUserId, setOwnerUserId] = useState(capa.ownerUserId);
  const [targetDate, setTargetDate] = useState(capa.targetDate.slice(0, 10));
  const [effectivenessCriteria, setEffectivenessCriteria] = useState(capa.effectivenessCriteria ?? '');
  const [effectivenessCheckDate, setEffectivenessCheckDate] = useState(capa.effectivenessCheckDate?.slice(0, 10) ?? '');
  const [message, setMessage] = useState<string | null>(null);

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setMessage(null);
    try {
      onSaved(
        await updateCapaDraft(capa.id, {
          problemStatement,
          ownerUserId,
          targetDate,
          effectivenessCriteria,
          ...(effectivenessCheckDate ? { effectivenessCheckDate } : {}),
        }),
      );
      setMessage('Plan saved.');
    } catch (err) {
      setMessage(extractErrorMessage(err) ?? 'Could not save the plan.');
    }
  }

  const links = (
    <Field label="Linked deviations">
      {capa.deviationIds.length === 0
        ? '—'
        : capa.deviationIds.map((deviationId, index) => (
            <Link key={deviationId} to={`/quality/deviations/${deviationId}`} className="mr-2 text-brand-700 hover:underline">
              {capa.deviationNumbers[index]}
            </Link>
          ))}
    </Field>
  );

  if (!editable) {
    return (
      <Card>
        <CardHeader title="Plan" />
        <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          <Field label="Source">{formatEnumLabel(capa.source)}</Field>
          {links}
          <Field label="Effectiveness criteria">
            <span className="whitespace-pre-wrap">{capa.effectivenessCriteria ?? '—'}</span>
          </Field>
          <Field label="Effectiveness check date">{calendarDate(capa.effectivenessCheckDate)}</Field>
          {capa.predecessorCapaId && (
            <Field label="Follows up">
              <Link to={`/quality/capa/${capa.predecessorCapaId}`} className="text-brand-700 hover:underline">
                Previous (not effective) CAPA
              </Link>
            </Field>
          )}
        </dl>
        <p className="mt-3 whitespace-pre-wrap text-sm text-neutral-800">{capa.problemStatement}</p>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader title="Plan (draft)" description={`Source: ${formatEnumLabel(capa.source)}`} />
      <dl className="mt-2 text-sm">{links}</dl>
      <form onSubmit={(event) => void save(event)} className="mt-3 space-y-3">
        <FormField label="Problem statement" htmlFor="plan-problem" required>
          <Textarea id="plan-problem" rows={3} required value={problemStatement} onChange={(e) => setProblemStatement(e.target.value)} />
        </FormField>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <FormField label="Owner" htmlFor="plan-owner" required>
            <Select id="plan-owner" value={ownerUserId} onChange={(e) => setOwnerUserId(e.target.value)}>
              {!lookups?.users.some((entry) => entry.id === ownerUserId) && <option value={ownerUserId}>{capa.ownerName}</option>}
              {(lookups?.users ?? []).map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.fullName}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="Target date" htmlFor="plan-target" required>
            <Input id="plan-target" type="date" required value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />
          </FormField>
          <FormField label="Effectiveness check date" htmlFor="plan-check" required>
            <Input id="plan-check" type="date" value={effectivenessCheckDate} onChange={(e) => setEffectivenessCheckDate(e.target.value)} />
          </FormField>
        </div>
        <FormField label="Effectiveness criteria" htmlFor="plan-criteria" required>
          <Textarea id="plan-criteria" rows={2} value={effectivenessCriteria} onChange={(e) => setEffectivenessCriteria(e.target.value)} />
        </FormField>
        <Button type="submit" variant="secondary">
          Save plan
        </Button>
        {message && <p className="text-sm text-neutral-700">{message}</p>}
      </form>
    </Card>
  );
}

// CAPA-2: the action plan. Draft: add / remove lines. In progress: the owner attaches evidence and
// e-signs completion ("Action completed by").
function ActionsCard({
  capa,
  editable,
  canEditAny,
  lookups,
  userId,
  onChanged,
}: {
  capa: CapaData;
  editable: boolean;
  canEditAny: boolean;
  lookups?: QualityLookupsData;
  userId?: string;
  onChanged: (next: CapaData) => void;
}) {
  const [type, setType] = useState<CapaActionType>(CapaActionType.CORRECTIVE);
  const [description, setDescription] = useState('');
  const [ownerUserId, setOwnerUserId] = useState('');
  const [dueDate, setDueDate] = useState('');
  // CAPA-6 / CAPA-7
  const [kind, setKind] = useState<CapaActionKind>(CapaActionKind.GENERAL);
  const [version, setVersion] = useState<QualityDocumentVersionData | null>(null);
  const [userIds, setUserIds] = useState<string[]>([]);
  const [roleIds, setRoleIds] = useState<string[]>([]);
  const [completing, setCompleting] = useState<{ action: CapaActionData; step: 'note' | 'sign' } | null>(null);
  const [completionNote, setCompletionNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<CapaData>): Promise<boolean> {
    setError(null);
    try {
      onChanged(await action());
      return true;
    } catch (err) {
      setError(extractErrorMessage(err) ?? 'The change could not be saved.');
      return false;
    }
  }

  async function add(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const target =
      kind === CapaActionKind.RETRAINING
        ? { documentVersionId: version?.versionId, userIds, roleIds }
        : kind === CapaActionKind.DOCUMENT_REVISION
          ? { documentId: version?.documentId, userIds: [], roleIds: [] }
          : { userIds: [], roleIds: [] };
    if (await run(() => addCapaAction(capa.id, { type, kind, description, ownerUserId, dueDate, ...target }))) {
      setDescription('');
      setDueDate('');
      setVersion(null);
      setUserIds([]);
      setRoleIds([]);
    }
  }

  function handleEvidence(action: CapaActionData, event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0];
    if (file) void run(() => uploadCapaEvidence(capa.id, action.id, file));
    event.target.value = '';
  }

  const working = capa.status === CapaStatus.IN_PROGRESS;

  return (
    <Card>
      <CardHeader title="Actions" />
      <div className="mt-2">
        <Table>
          <thead>
            <tr>
              <Th>Type</Th>
              <Th>Action</Th>
              <Th>Owner</Th>
              <Th>Due</Th>
              <Th>Status</Th>
              <Th>Evidence</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {capa.actions.length === 0 && (
              <Tr>
                <Td colSpan={7} className="text-neutral-500">
                  No actions yet.
                </Td>
              </Tr>
            )}
            {capa.actions.map((action) => {
              const mine = action.ownerUserId === userId;
              const open = action.status === CapaActionStatus.OPEN;
              return (
                <Tr key={action.id}>
                  <Td>{formatEnumLabel(action.type)}</Td>
                  <Td>
                    {action.description}
                    <ActionTarget action={action} />
                    {action.kind === CapaActionKind.DOCUMENT_REVISION && working && open && (mine || canEditAny) && action.revision && (
                      <RevisionLinker
                        documentId={action.revision.documentId}
                        current={action.revision.versionId}
                        onLink={(versionId) => void run(() => linkCapaActionRevision(capa.id, action.id, versionId))}
                      />
                    )}
                    {action.completionNote && <p className="mt-1 text-xs text-neutral-500">Completion: {action.completionNote}</p>}
                  </Td>
                  <Td>{action.ownerName}</Td>
                  <Td className={action.isOverdue ? 'font-semibold text-danger-600' : undefined}>{calendarDate(action.dueDate)}</Td>
                  <Td>
                    {open ? 'Open' : `Completed ${formatDate(action.completedAt)} by ${action.completedByName ?? '—'}`}
                  </Td>
                  <Td>
                    {action.evidenceFileName ? (
                      <button
                        type="button"
                        className="text-brand-700 hover:underline"
                        onClick={() => void downloadCapaEvidence(capa.id, action.id, action.evidenceFileName as string)}
                      >
                        {action.evidenceFileName}
                      </button>
                    ) : (
                      '—'
                    )}
                    {working && open && mine && action.kind === CapaActionKind.GENERAL && (
                      <label className="ml-2 cursor-pointer text-xs font-medium text-brand-700 hover:underline">
                        {action.evidenceFileName ? 'Replace' : 'Attach evidence'}
                        <input
                          type="file"
                          className="sr-only"
                          accept=".pdf,.jpg,.jpeg,.png,.docx,.xlsx"
                          aria-label={`Evidence for ${action.description}`}
                          onChange={(event) => handleEvidence(action, event)}
                        />
                      </label>
                    )}
                  </Td>
                  <Td>
                    {editable && (
                      <Button type="button" variant="ghost" size="sm" onClick={() => void run(() => removeCapaAction(capa.id, action.id))}>
                        Remove
                      </Button>
                    )}
                    {working && open && mine && (
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        disabled={!readyToComplete(action)}
                        title={readyToComplete(action) ? undefined : completionHint(action)}
                        onClick={() => {
                          setCompletionNote('');
                          setCompleting({ action, step: 'note' });
                        }}
                      >
                        Sign completion
                      </Button>
                    )}
                  </Td>
                </Tr>
              );
            })}
          </tbody>
        </Table>
      </div>

      {editable && (
        <form onSubmit={(event) => void add(event)} className="mt-4 grid grid-cols-1 gap-4 border-t border-neutral-100 pt-4 sm:grid-cols-5">
          <div className="sm:col-span-5 sm:w-64">
            <FormField label="Action kind" htmlFor="capa-action-kind">
              <Select
                id="capa-action-kind"
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value as CapaActionKind);
                  setVersion(null);
                }}
              >
                <option value={CapaActionKind.GENERAL}>General action</option>
                <option value={CapaActionKind.RETRAINING}>Retraining</option>
                <option value={CapaActionKind.DOCUMENT_REVISION}>Document revision</option>
              </Select>
            </FormField>
          </div>
          {kind !== CapaActionKind.GENERAL && (
            <div className="sm:col-span-5">
              <FormField label="Document" htmlFor="capa-action-document" required>
                <DocumentVersionPicker id="capa-action-document" value={version} onChange={setVersion} />
              </FormField>
            </div>
          )}
          {kind === CapaActionKind.RETRAINING && (
            <>
              <div className="sm:col-span-3">
                <FormField label="People to retrain" htmlFor="capa-retrain-users" hint="Ctrl-click (Cmd-click on Mac) to choose several.">
                  <Select
                    id="capa-retrain-users"
                    multiple
                    value={userIds}
                    onChange={(e) => setUserIds(Array.from(e.target.selectedOptions, (option) => option.value))}
                    className="h-28"
                  >
                    {(lookups?.users ?? []).map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.fullName}
                      </option>
                    ))}
                  </Select>
                </FormField>
              </div>
              <div className="sm:col-span-2">
                <FormField label="Roles to retrain" htmlFor="capa-retrain-roles">
                  <Select
                    id="capa-retrain-roles"
                    multiple
                    value={roleIds}
                    onChange={(e) => setRoleIds(Array.from(e.target.selectedOptions, (option) => option.value))}
                    className="h-28"
                  >
                    {(lookups?.roles ?? []).map((role) => (
                      <option key={role.id} value={role.id}>
                        {role.name}
                      </option>
                    ))}
                  </Select>
                </FormField>
              </div>
            </>
          )}
          <FormField label="Action type" htmlFor="capa-action-type" required>
            <Select id="capa-action-type" value={type} onChange={(e) => setType(e.target.value as CapaActionType)}>
              <option value={CapaActionType.CORRECTIVE}>Corrective</option>
              <option value={CapaActionType.PREVENTIVE}>Preventive</option>
            </Select>
          </FormField>
          <div className="sm:col-span-2">
            <FormField label="Action description" htmlFor="capa-action-description" required>
              <Input id="capa-action-description" required value={description} onChange={(e) => setDescription(e.target.value)} />
            </FormField>
          </div>
          <FormField label="Action owner" htmlFor="capa-action-owner" required>
            <Select id="capa-action-owner" required value={ownerUserId} onChange={(e) => setOwnerUserId(e.target.value)}>
              <option value="">Select an owner…</option>
              {(lookups?.users ?? []).map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.fullName}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="Action due date" htmlFor="capa-action-due" required>
            <Input id="capa-action-due" type="date" required value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </FormField>
          <div className="flex justify-end sm:col-span-5">
            <Button type="submit" variant="secondary">
              Add action
            </Button>
          </div>
        </form>
      )}
      {error && <p className="mt-2 text-sm text-danger-600">{error}</p>}

      {completing && (
        <TwoStepSignDialog
          step={completing.step}
          onStepChange={(step) => setCompleting({ ...completing, step })}
          title="Complete action"
          meaning={SignatureMeaning.ACTION_COMPLETED}
          noteValid={completionNote.trim().length > 0}
          onSign={async (signingToken) => {
            await run(() => completeCapaAction(capa.id, completing.action.id, signingToken, completionNote.trim()));
            setCompleting(null);
          }}
          onCancel={() => setCompleting(null)}
        >
          <p className="text-sm text-neutral-700">{completing.action.description}</p>
          <FormField label="Completion note" htmlFor="capa-completion-note" hint="What was done. Recorded on the e-signature." required>
            <Textarea id="capa-completion-note" rows={3} value={completionNote} onChange={(e) => setCompletionNote(e.target.value)} />
          </FormField>
        </TwoStepSignDialog>
      )}
    </Card>
  );
}

// CAPA-5: target date, an open action's due date, or the effectiveness-check date.
function ExtendCapaDialog({ capa, onDone, onCancel }: { capa: CapaData; onDone: (next: CapaData) => void; onCancel: () => void }) {
  const [target, setTarget] = useState<'capa' | 'action' | 'effectiveness'>('capa');
  const openActions = capa.actions.filter((action) => action.status === CapaActionStatus.OPEN);
  const [actionId, setActionId] = useState(openActions[0]?.id ?? '');
  const current =
    target === 'capa' ? capa.targetDate : target === 'effectiveness' ? capa.effectivenessCheckDate : (openActions.find((a) => a.id === actionId)?.dueDate ?? null);

  return (
    <ExtendDueDateDialog
      currentDueDate={current}
      onConfirm={async (dueDate, reason) => onDone(await extendCapaDueDate(capa.id, { target, ...(target === 'action' ? { actionId } : {}), dueDate, reason }))}
      onCancel={onCancel}
    >
      <FormField label="Which date" htmlFor="extend-target">
        <Select id="extend-target" value={target} onChange={(e) => setTarget(e.target.value as typeof target)}>
          <option value="capa">CAPA target date</option>
          {openActions.length > 0 && capa.status === CapaStatus.IN_PROGRESS && <option value="action">An action due date</option>}
          <option value="effectiveness">Effectiveness check date</option>
        </Select>
      </FormField>
      {target === 'action' && (
        <FormField label="Action" htmlFor="extend-action">
          <Select id="extend-action" value={actionId} onChange={(e) => setActionId(e.target.value)}>
            {openActions.map((action) => (
              <option key={action.id} value={action.id}>
                {action.description}
              </option>
            ))}
          </Select>
        </FormField>
      )}
    </ExtendDueDateDialog>
  );
}

// CAPA-4 / Iron Rule 4: QA's verdict is an e-signature ("Verified by"). Not effective closes this
// CAPA as such and raises a linked follow-up draft.
function EffectivenessDialog({
  capa,
  onDone,
  onError,
  onCancel,
}: {
  capa: CapaData;
  onDone: (next: CapaData) => void;
  onError: (message: string) => void;
  onCancel: () => void;
}) {
  const [step, setStep] = useState<'note' | 'sign'>('note');
  const [outcome, setOutcome] = useState<EffectivenessOutcome>(EffectivenessOutcome.EFFECTIVE);
  const [justification, setJustification] = useState('');

  return (
    <TwoStepSignDialog
      step={step}
      onStepChange={setStep}
      title={`Effectiveness check — ${capa.capaNumber}`}
      meaning={SignatureMeaning.VERIFIED_BY}
      noteValid={justification.trim().length > 0}
      onSign={async (signingToken) => {
        try {
          onDone(await recordCapaEffectiveness(capa.id, signingToken, outcome, justification.trim()));
        } catch (err) {
          onError(extractErrorMessage(err) ?? 'The effectiveness check could not be recorded.');
          onCancel();
        }
      }}
      onCancel={onCancel}
    >
      <p className="text-sm text-neutral-700">
        <strong>Criteria:</strong> {capa.effectivenessCriteria ?? '—'}
      </p>
      <FormField label="Outcome" htmlFor="capa-effectiveness-outcome" required>
        <Select id="capa-effectiveness-outcome" value={outcome} onChange={(e) => setOutcome(e.target.value as EffectivenessOutcome)}>
          <option value={EffectivenessOutcome.EFFECTIVE}>Effective</option>
          <option value={EffectivenessOutcome.NOT_EFFECTIVE}>Not effective — raise a follow-up CAPA</option>
        </Select>
      </FormField>
      <FormField label="Justification" htmlFor="capa-effectiveness-justification" hint="Recorded on the e-signature." required>
        <Textarea id="capa-effectiveness-justification" rows={3} value={justification} onChange={(e) => setJustification(e.target.value)} />
      </FormField>
    </TwoStepSignDialog>
  );
}

// CAPA-6 / CAPA-7: what a retraining or document-revision action points at, and its progress.
function ActionTarget({ action }: { action: CapaActionData }) {
  if (action.retraining) {
    const { retraining } = action;
    return (
      <p className="mt-1 text-xs text-neutral-600">
        Retraining on {retraining.docNumber} v{retraining.versionLabel}
        {retraining.requestedAt ? ` — trained ${retraining.trained} of ${retraining.total}` : ' — assigned when the plan is approved'}
      </p>
    );
  }
  if (action.revision) {
    const { revision } = action;
    return (
      <p className="mt-1 text-xs text-neutral-600">
        Revise {revision.docNumber} — {revision.title}
        {revision.versionId ? ` · revision v${revision.versionLabel} (${formatEnumLabel(revision.state).toLowerCase()})` : ' · no revision linked yet'}
        {revision.changeNumber ? ` · via ${revision.changeNumber}` : ''}
      </p>
    );
  }
  return null;
}

function readyToComplete(action: CapaActionData): boolean {
  if (action.retraining) return action.retraining.total > 0 && action.retraining.trained >= action.retraining.total;
  if (action.revision) return action.revision.state === 'effective' || action.revision.state === 'superseded';
  return Boolean(action.evidenceFileName);
}

function completionHint(action: CapaActionData): string {
  if (action.retraining) return 'Everyone must complete retraining first';
  if (action.revision) return 'The linked revision must be Effective first';
  return 'Attach evidence first';
}

// CAPA-7: link the version of the action's document that implements it.
function RevisionLinker({ documentId, current, onLink }: { documentId: string; current: string | null; onLink: (versionId: string) => void }) {
  const [versionId, setVersionId] = useState(current ?? '');
  const { data: versions = [] } = useQuery({ queryKey: ['document-versions-of', documentId], queryFn: () => fetchDocumentVersionsOf(documentId) });
  const linkable = versions.filter((version) => version.state !== 'cancelled' && version.state !== 'obsolete');
  return (
    <div className="mt-1 flex items-center gap-2">
      <Select aria-label="Revision" value={versionId} onChange={(e) => setVersionId(e.target.value)} className="w-56">
        <option value="">Choose the revision…</option>
        {linkable.map((version) => (
          <option key={version.versionId} value={version.versionId}>
            v{version.versionLabel} ({formatEnumLabel(version.state).toLowerCase()})
          </option>
        ))}
      </Select>
      <Button type="button" variant="secondary" size="sm" disabled={!versionId || versionId === current} onClick={() => onLink(versionId)}>
        Link revision
      </Button>
    </div>
  );
}
