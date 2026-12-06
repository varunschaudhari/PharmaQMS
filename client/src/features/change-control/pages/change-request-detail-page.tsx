import {
  ChangeRequestStatus,
  ChangeRisk,
  ChangeTaskStatus,
  SignatureMeaning,
  type ChangeImpactAssessmentData,
  type ChangeRequestData,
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
  addChangeLink,
  addChangeTask,
  assignChangeAssessors,
  cancelChangeRequest,
  classifyChangeRisk,
  completeChangeTask,
  downloadChangeRequestRecordPdf,
  downloadChangeTaskEvidence,
  fetchChangeRequest,
  fetchQualityLookups,
  recordChangeImpact,
  removeChangeLink,
  removeChangeTask,
  returnChangeToImplementation,
  reviseChangeRequest,
  setChangeLinkRequalification,
  startChangeImplementation,
  submitChangeForApproval,
  submitChangeForAssessment,
  submitChangeForClosure,
  uploadChangeTaskEvidence,
  verifyChangeClosure,
} from '../../../lib/quality-api';
import { CHANGE_REQUEST_STATUS_TONE, toneFor } from '../../../lib/status-tone';
import { formatDate, formatDateTime } from '../../../lib/tenant-time';
import { useAuth } from '../../auth/context/auth-context';
import { ChangeLinkPicker } from '../components/change-link-picker';
import { formatEnumLabel } from '../../../lib/humanize';

const calendarDate = (iso: string | null): string => (iso ? iso.slice(0, 10) : '—');
const PRE_APPROVAL: ChangeRequestStatus[] = [ChangeRequestStatus.DRAFT, ChangeRequestStatus.IMPACT_ASSESSMENT];
const TASK_PLANNING: ChangeRequestStatus[] = [...PRE_APPROVAL, ChangeRequestStatus.APPROVED, ChangeRequestStatus.IMPLEMENTATION];

// CHG (SPEC.md §7.7): the change request workbench — links (CHG-1/8), impact assessment and risk
// (CHG-2, e-signed per function), approval through PLT-4 (CHG-3), implementation tasks (CHG-4),
// linked document revisions and their training (CHG-6/7), e-signed closure verification (CHG-5),
// the signature manifest and the mandatory HistoryTab.
export function ChangeRequestDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'cancel' | 'return' | 'verify' | null>(null);

  const permissions = user?.permissions ?? [];
  const canEdit = permissions.includes('change_control:edit');
  const canReview = permissions.includes('change_control:review');
  const canApprove = permissions.includes('change_control:approve');

  const { data: change, isLoading, error: loadError } = useQuery({ queryKey: ['change-request', id], queryFn: () => fetchChangeRequest(id as string), enabled: Boolean(id) });
  const { data: signatures } = useQuery({ queryKey: ['signatures', 'ChangeRequest', id], queryFn: () => fetchSignatures('ChangeRequest', id as string), enabled: Boolean(id) });
  const { data: lookups } = useQuery({ queryKey: ['quality-lookups'], queryFn: fetchQualityLookups });

  function refresh(next?: ChangeRequestData): void {
    if (next) queryClient.setQueryData(['change-request', id], next);
    void queryClient.invalidateQueries({ queryKey: ['change-request', id] });
    void queryClient.invalidateQueries({ queryKey: ['signatures', 'ChangeRequest', id] });
    void queryClient.invalidateQueries({ queryKey: ['audit-history', 'ChangeRequest', id] });
  }

  async function run(action: () => Promise<ChangeRequestData>): Promise<boolean> {
    setError(null);
    try {
      refresh(await action());
      return true;
    } catch (err) {
      setError(extractErrorMessage(err) ?? 'The change could not be saved.');
      return false;
    }
  }

  if (isLoading) return <p className="text-sm text-neutral-500">Loading…</p>;
  if (!change) return <p className="text-sm text-danger-600">{extractErrorMessage(loadError) ?? 'Change request not found.'}</p>;

  const isInitiator = change.initiatorUserId === user?.userId;
  const canDrive = canEdit || isInitiator;
  const status = change.status;

  return (
    <div className="space-y-6">
      <PageHeader
        backTo={{ to: '/quality/change-control', label: 'Change control' }}
        eyebrow={`${change.changeNumber} — ${toneFor(CHANGE_REQUEST_STATUS_TONE, status).label}`}
        title={change.title}
        description={`Raised by ${change.initiatorName} on ${formatDate(change.createdAt)}`}
        actions={
          <>
            <Button type="button" variant="secondary" onClick={() => void downloadChangeRequestRecordPdf(change.id, change.changeNumber)}>
              Download PDF
            </Button>
            {status === ChangeRequestStatus.DRAFT && canDrive && (
              <>
                <Button type="button" variant="primary" onClick={() => void run(() => submitChangeForAssessment(change.id))}>
                  Submit for impact assessment
                </Button>
                <Button type="button" variant="secondary" onClick={() => setDialog('cancel')}>
                  Cancel draft
                </Button>
              </>
            )}
            {status === ChangeRequestStatus.REJECTED && canDrive && (
              <Button type="button" variant="primary" onClick={() => void run(() => reviseChangeRequest(change.id))}>
                Revise
              </Button>
            )}
            {status === ChangeRequestStatus.APPROVED && canDrive && (
              <Button type="button" variant="primary" onClick={() => void run(() => startChangeImplementation(change.id))}>
                Start implementation
              </Button>
            )}
            {status === ChangeRequestStatus.IMPLEMENTATION && canDrive && (
              <Button type="button" variant="primary" onClick={() => void run(() => submitChangeForClosure(change.id))}>
                Submit for closure verification
              </Button>
            )}
            {status === ChangeRequestStatus.PENDING_CLOSURE_VERIFICATION && canApprove && (
              <>
                <Button type="button" variant="primary" onClick={() => setDialog('verify')}>
                  Verify and close
                </Button>
                <Button type="button" variant="secondary" onClick={() => setDialog('return')}>
                  Return to implementation
                </Button>
              </>
            )}
          </>
        }
      />

      {error && <p className="text-sm text-danger-600">{error}</p>}
      {status === ChangeRequestStatus.REJECTED && change.rejectionComment && (
        <p role="status" className="rounded-md border border-danger-300 bg-danger-50 px-3 py-2 text-sm text-danger-700">
          Rejected: {change.rejectionComment}
        </p>
      )}

      <Card>
        <CardHeader title="Change" />
        <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
          <Field label="Type">{formatEnumLabel(change.changeType)}</Field>
          <Field label="Duration">{formatEnumLabel(change.duration)}</Field>
          <Field label="Proposed implementation">{calendarDate(change.proposedImplementationDate)}</Field>
          <Field label="Risk">{formatEnumLabel(change.riskClassification)}</Field>
          <Field label="Approved">{change.approvedAt ? formatDateTime(change.approvedAt) : '—'}</Field>
          <Field label="Closed">{change.closedAt ? formatDateTime(change.closedAt) : '—'}</Field>
        </dl>
        <h3 className="mt-4 text-xs font-semibold uppercase tracking-wider text-neutral-500">Description</h3>
        <p className="whitespace-pre-wrap text-sm text-neutral-800">{change.description}</p>
        <h3 className="mt-3 text-xs font-semibold uppercase tracking-wider text-neutral-500">Justification</h3>
        <p className="whitespace-pre-wrap text-sm text-neutral-800">{change.justification}</p>
      </Card>

      <LinksCard change={change} editable={PRE_APPROVAL.includes(status) && canDrive} run={run} />

      {change.impactAssessments.length > 0 && (
        <ImpactCard change={change} lookups={lookups} canReview={canReview} userId={user?.userId} run={run} onError={setError} />
      )}

      <TasksCard change={change} canPlan={canEdit && TASK_PLANNING.includes(status)} userId={user?.userId} lookups={lookups} run={run} />

      <Card>
        <CardHeader title="Document revisions" description="Versions that reference this change request, and training on them." />
        {change.documentRevisions.length === 0 ? (
          <p className="mt-2 text-sm text-neutral-500">No document version references this change request yet.</p>
        ) : (
          <ul className="mt-2 space-y-1 text-sm">
            {change.documentRevisions.map((revision) => (
              <li key={revision.versionId}>
                <Link to={`/documents/${revision.documentId}`} className="font-medium text-brand-700 hover:underline">
                  {revision.docNumber} v{revision.versionLabel}
                </Link>{' '}
                — {revision.title} <span className="text-neutral-500">({formatEnumLabel(revision.state)})</span>
                {revision.training.assigned > 0 && (
                  <span className="text-neutral-500">
                    {' '}
                    · trained {revision.training.completed} of {revision.training.assigned}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader title="Signatures" />
        <div className="mt-2">
          <SignatureManifest signatures={signatures ?? []} />
        </div>
      </Card>

      <Card>
        <HistoryTab entityType="ChangeRequest" entityId={change.id} />
      </Card>

      {dialog === 'cancel' && (
        <ChangeReasonDialog
          title="Cancel this draft change request"
          description="The draft is kept on record as Cancelled — it is never deleted."
          confirmLabel="Cancel draft"
          onConfirm={async (reason) => {
            refresh(await cancelChangeRequest(change.id, reason));
            setDialog(null);
          }}
          onCancel={() => setDialog(null)}
        />
      )}
      {dialog === 'return' && (
        <ChangeReasonDialog
          title="Return to implementation"
          confirmLabel="Return"
          onConfirm={async (reason) => {
            refresh(await returnChangeToImplementation(change.id, reason));
            setDialog(null);
          }}
          onCancel={() => setDialog(null)}
        />
      )}
      {dialog === 'verify' && <VerifyClosureDialog change={change} onDone={(next) => (refresh(next), setDialog(null))} onError={setError} onCancel={() => setDialog(null)} />}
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

type Run = (action: () => Promise<ChangeRequestData>) => Promise<boolean>;

// CHG-1 / CHG-8
function LinksCard({ change, editable, run }: { change: ChangeRequestData; editable: boolean; run: Run }) {
  return (
    <Card>
      <CardHeader title="Affected records" />
      <ul className="mt-2 space-y-1 text-sm">
        {change.links.length === 0 && <li className="text-neutral-500">None linked.</li>}
        {change.links.map((link) => (
          <li key={`${link.entityType}:${link.entityId}`} className="flex flex-wrap items-center gap-2">
            <span className="text-xs uppercase text-neutral-500">{link.entityType === 'MaterialLot' ? 'Lot' : link.entityType}</span>
            <span className="font-medium">{link.entityCode}</span> — {link.entityName}
            {link.entityType === 'Equipment' &&
              (editable ? (
                <label className="flex items-center gap-1 text-xs">
                  <input
                    type="checkbox"
                    checked={link.requalificationRequired}
                    onChange={(e) => void run(() => setChangeLinkRequalification(change.id, link.entityType, link.entityId, e.target.checked))}
                  />
                  requalification required
                </label>
              ) : (
                link.requalificationRequired && (
                  <StatusBadge
                    tone={link.requalifiedOn ? 'success' : 'warning'}
                    label={link.requalifiedOn ? `requalified ${calendarDate(link.requalifiedOn)}` : 'requalification pending'}
                  />
                )
              ))}
            {editable && (
              <Button type="button" variant="ghost" size="sm" onClick={() => void run(() => removeChangeLink(change.id, link.entityType, link.entityId))}>
                Remove
              </Button>
            )}
          </li>
        ))}
      </ul>
      {editable && (
        <div className="mt-3">
          <ChangeLinkPicker onAdd={(link) => void run(() => addChangeLink(change.id, { entityType: link.entityType, entityId: link.entityId, requalificationRequired: link.requalificationRequired }))} />
        </div>
      )}
    </Card>
  );
}

// CHG-2 / CHG-3: assessors (reviewers assign), each assessor signs their function, risk, submission.
function ImpactCard({
  change,
  lookups,
  canReview,
  userId,
  run,
  onError,
}: {
  change: ChangeRequestData;
  lookups?: QualityLookupsData;
  canReview: boolean;
  userId?: string;
  run: Run;
  onError: (message: string) => void;
}) {
  const assessing = change.status === ChangeRequestStatus.IMPACT_ASSESSMENT;
  const [assignments, setAssignments] = useState<Record<string, string>>({});
  const [signing, setSigning] = useState<{ row: ChangeImpactAssessmentData; step: 'note' | 'sign' } | null>(null);
  const [impact, setImpact] = useState<'yes' | 'no'>('yes');
  const [notes, setNotes] = useState('');
  const [risk, setRisk] = useState<ChangeRisk>(change.riskClassification ?? ChangeRisk.MINOR);
  const [rationale, setRationale] = useState(change.riskRationale ?? '');

  async function saveAssessors(): Promise<void> {
    const list = Object.entries(assignments)
      .filter(([, assessorUserId]) => assessorUserId)
      .map(([assessmentId, assessorUserId]) => ({ assessmentId, assessorUserId }));
    if (list.length && (await run(() => assignChangeAssessors(change.id, list)))) setAssignments({});
  }

  async function saveRisk(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    await run(() => classifyChangeRisk(change.id, { risk, rationale: rationale.trim() }));
  }

  return (
    <Card>
      <CardHeader title="Impact assessment" description="Each impacted function's assessor records and e-signs the impact." />
      <div className="mt-2">
        <Table>
          <thead>
            <tr>
              <Th>Function</Th>
              <Th>Assessor</Th>
              <Th>Impact</Th>
              <Th>Notes</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {change.impactAssessments.map((row) => (
              <Tr key={row.id}>
                <Td className="font-medium">{row.function}</Td>
                <Td>
                  {assessing && canReview && !row.assessedAt ? (
                    <Select
                      aria-label={`Assessor for ${row.function}`}
                      value={assignments[row.id] ?? row.assessorUserId ?? ''}
                      onChange={(e) => setAssignments({ ...assignments, [row.id]: e.target.value })}
                    >
                      <option value="">Choose…</option>
                      {(lookups?.users ?? []).map((entry) => (
                        <option key={entry.id} value={entry.id}>
                          {entry.fullName}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    (row.assessorName ?? '—')
                  )}
                </Td>
                <Td>{row.impact === null ? '—' : row.impact ? 'Yes' : 'No'}</Td>
                <Td className="whitespace-pre-wrap">{row.notes ?? '—'}</Td>
                <Td>
                  {row.assessedAt ? (
                    <span className="text-xs text-neutral-500">Signed {formatDateTime(row.assessedAt)}</span>
                  ) : (
                    assessing &&
                    row.assessorUserId === userId && (
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        onClick={() => {
                          setImpact('yes');
                          setNotes('');
                          setSigning({ row, step: 'note' });
                        }}
                      >
                        Sign assessment
                      </Button>
                    )
                  )}
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      </div>
      {assessing && canReview && Object.keys(assignments).length > 0 && (
        <Button type="button" variant="secondary" size="sm" className="mt-2" onClick={() => void saveAssessors()}>
          Save assessors
        </Button>
      )}

      {assessing && canReview && (
        <form onSubmit={(event) => void saveRisk(event)} className="mt-4 grid grid-cols-1 gap-4 border-t border-neutral-100 pt-4 sm:grid-cols-4">
          <FormField label="Risk" htmlFor="chg-risk" required>
            <Select id="chg-risk" value={risk} onChange={(e) => setRisk(e.target.value as ChangeRisk)}>
              <option value={ChangeRisk.MINOR}>Minor</option>
              <option value={ChangeRisk.MAJOR}>Major</option>
            </Select>
          </FormField>
          <div className="sm:col-span-2">
            <FormField label="Risk rationale" htmlFor="chg-risk-rationale" required>
              <Input id="chg-risk-rationale" required value={rationale} onChange={(e) => setRationale(e.target.value)} />
            </FormField>
          </div>
          <div className="flex items-end">
            <Button type="submit" variant="secondary">
              Save risk
            </Button>
          </div>
        </form>
      )}
      {assessing && canReview && (
        <Button type="button" variant="primary" className="mt-3" onClick={() => void run(() => submitChangeForApproval(change.id))}>
          Submit for approval
        </Button>
      )}

      {signing && (
        <TwoStepSignDialog
          step={signing.step}
          onStepChange={(step) => setSigning({ ...signing, step })}
          title={`Impact on ${signing.row.function}`}
          meaning={SignatureMeaning.REVIEWED_BY}
          noteValid={notes.trim().length > 0}
          onSign={async (signingToken) => {
            try {
              await run(() => recordChangeImpact(change.id, signing.row.id, signingToken, impact === 'yes', notes.trim()));
            } catch (err) {
              onError(extractErrorMessage(err) ?? 'The assessment could not be signed.');
            }
            setSigning(null);
          }}
          onCancel={() => setSigning(null)}
        >
          <FormField label="Impacted" htmlFor="chg-impacted" required>
            <Select id="chg-impacted" value={impact} onChange={(e) => setImpact(e.target.value as 'yes' | 'no')}>
              <option value="yes">Yes — this function is impacted</option>
              <option value="no">No impact on this function</option>
            </Select>
          </FormField>
          <FormField label="Assessment notes" htmlFor="chg-assessment-notes" hint="Recorded on the e-signature." required>
            <Textarea id="chg-assessment-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </FormField>
        </TwoStepSignDialog>
      )}
    </Card>
  );
}

// CHG-4
function TasksCard({ change, canPlan, userId, lookups, run }: { change: ChangeRequestData; canPlan: boolean; userId?: string; lookups?: QualityLookupsData; run: Run }) {
  const [description, setDescription] = useState('');
  const [ownerUserId, setOwnerUserId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const implementing = change.status === ChangeRequestStatus.IMPLEMENTATION;
  const removable = PRE_APPROVAL.includes(change.status);

  async function add(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (await run(() => addChangeTask(change.id, { description, ownerUserId, dueDate }))) {
      setDescription('');
      setDueDate('');
    }
  }

  function upload(taskId: string, event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0];
    if (file) void run(() => uploadChangeTaskEvidence(change.id, taskId, file));
    event.target.value = '';
  }

  return (
    <Card>
      <CardHeader title="Implementation tasks" description="The change cannot be closed until every task is complete." />
      <ul className="mt-2 space-y-2 text-sm">
        {change.tasks.length === 0 && <li className="text-neutral-500">No tasks yet.</li>}
        {change.tasks.map((task) => {
          const mine = task.ownerUserId === userId;
          const open = task.status === ChangeTaskStatus.OPEN;
          return (
            <li key={task.id} className="rounded-md border border-neutral-200 bg-surface px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{task.description}</span>
                <span className="text-neutral-500">— {task.ownerName}, due</span>
                <span className={task.isOverdue ? 'font-semibold text-danger-600' : 'text-neutral-500'}>{calendarDate(task.dueDate)}</span>
                <StatusBadge tone={open ? 'warning' : 'success'} label={open ? 'Open' : `Completed ${formatDate(task.completedAt)}`} />
                {removable && canPlan && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => void run(() => removeChangeTask(change.id, task.id))}>
                    Remove
                  </Button>
                )}
              </div>
              {task.completionNote && <p className="mt-1 text-xs text-neutral-600">Completion: {task.completionNote}</p>}
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                {task.evidenceFileName && (
                  <button type="button" className="text-brand-700 hover:underline" onClick={() => void downloadChangeTaskEvidence(change.id, task.id, task.evidenceFileName as string)}>
                    {task.evidenceFileName}
                  </button>
                )}
                {implementing && open && mine && (
                  <>
                    <label className="cursor-pointer font-medium text-brand-700 hover:underline">
                      {task.evidenceFileName ? 'Replace evidence' : 'Attach evidence'}
                      <input type="file" className="sr-only" accept=".pdf,.jpg,.jpeg,.png,.docx,.xlsx" aria-label={`Evidence for ${task.description}`} onChange={(e) => upload(task.id, e)} />
                    </label>
                    <Input
                      aria-label={`Completion note for ${task.description}`}
                      placeholder="Completion note…"
                      value={notes[task.id] ?? ''}
                      onChange={(e) => setNotes({ ...notes, [task.id]: e.target.value })}
                      className="w-64"
                    />
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      disabled={!task.evidenceFileName || !(notes[task.id] ?? '').trim()}
                      onClick={() => void run(() => completeChangeTask(change.id, task.id, (notes[task.id] ?? '').trim()))}
                    >
                      Complete task
                    </Button>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {canPlan && (
        <form onSubmit={(event) => void add(event)} className="mt-4 grid grid-cols-1 gap-4 border-t border-neutral-100 pt-4 sm:grid-cols-4">
          <div className="sm:col-span-2">
            <FormField label="Task description" htmlFor="chg-task-description" required>
              <Input id="chg-task-description" required value={description} onChange={(e) => setDescription(e.target.value)} />
            </FormField>
          </div>
          <FormField label="Task owner" htmlFor="chg-task-owner" required>
            <Select id="chg-task-owner" required value={ownerUserId} onChange={(e) => setOwnerUserId(e.target.value)}>
              <option value="">Select an owner…</option>
              {(lookups?.users ?? []).map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.fullName}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="Due date" htmlFor="chg-task-due" required>
            <Input id="chg-task-due" type="date" required value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </FormField>
          <div className="flex justify-end sm:col-span-4">
            <Button type="submit" variant="secondary">
              Add task
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}

// CHG-5 / Iron Rule 4: closure is an e-signature ("Verified by").
function VerifyClosureDialog({
  change,
  onDone,
  onError,
  onCancel,
}: {
  change: ChangeRequestData;
  onDone: (next: ChangeRequestData) => void;
  onError: (message: string) => void;
  onCancel: () => void;
}) {
  const [step, setStep] = useState<'note' | 'sign'>('note');
  const [comment, setComment] = useState('');
  return (
    <TwoStepSignDialog
      step={step}
      onStepChange={setStep}
      title={`Verify and close ${change.changeNumber}`}
      meaning={SignatureMeaning.VERIFIED_BY}
      noteValid
      onSign={async (signingToken) => {
        try {
          onDone(await verifyChangeClosure(change.id, signingToken, comment.trim()));
        } catch (err) {
          onError(extractErrorMessage(err) ?? 'The change could not be closed.');
          onCancel();
        }
      }}
      onCancel={onCancel}
    >
      <p className="text-sm text-neutral-700">
        Closing confirms every task is complete, every linked document revision is Effective and any required requalification is done.
      </p>
      <FormField label="Verification comment" htmlFor="chg-verification-comment" hint="Optional.">
        <Textarea id="chg-verification-comment" rows={3} value={comment} onChange={(e) => setComment(e.target.value)} />
      </FormField>
    </TwoStepSignDialog>
  );
}
