import { WorkflowAction } from '@pharmaqms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { Button, ButtonLink } from '../../../components/ui/button';
import { Card } from '../../../components/ui/card';
import { Input, Textarea } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { HistoryTab } from '../../../components/ui/history-tab';
import { PageHeader } from '../../../components/ui/page-header';
import { SignatureDialog } from '../../../components/ui/signature-dialog';
import { useToast } from '../../../components/ui/toast';
import { WorkflowStepper } from '../../../components/ui/workflow-stepper';
import { useAuth } from '../../auth/context/auth-context';
import { extractErrorMessage } from '../../../lib/api-error';
import { fetchDocumentVersion } from '../../../lib/documents-api';
import { actOnWorkflowStep, fetchMyPendingTasks, fetchWorkflowInstance } from '../../../lib/workflow-api';
import { plantToday } from '../../../lib/tenant-time';
import { workflowEntityTypeLabel } from '../../../lib/workflow-labels';

// DEV-6 / CAPA-3 / CHG-3: approvers open the record they are signing off before they sign.
// DOC-3 document versions are resolved to their document separately (see below).
const DOCUMENT_VERSION_ENTITY_TYPE = 'DocumentVersion';
const RECORD_ROUTES: Record<string, (entityId: string) => string> = {
  Deviation: (entityId) => `/quality/deviations/${entityId}`,
  Capa: (entityId) => `/quality/capa/${entityId}`,
  ChangeRequest: (entityId) => `/quality/change-control/${entityId}`,
};

export function WorkflowInstancePage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { data: instance, isLoading } = useQuery({
    queryKey: ['workflow-instance', id],
    queryFn: () => fetchWorkflowInstance(id as string),
    enabled: Boolean(id),
  });
  // PLT-4: record labels come only with the caller's own queue, so the title names the record
  // when this approval is theirs to act on, and falls back to type and id otherwise.
  const { data: pendingTasks } = useQuery({ queryKey: ['my-pending-tasks'], queryFn: fetchMyPendingTasks });
  const entityLabel = pendingTasks?.find((task) => task.id === id)?.entityLabel ?? null;
  // DOC-3: a document version's page lives under its document, so look the document up first
  // (only for users who may view documents — the record route would refuse them anyway).
  const { user } = useAuth();
  const isDocumentVersion = instance?.entityType === DOCUMENT_VERSION_ENTITY_TYPE;
  const { data: documentVersion } = useQuery({
    queryKey: ['document-version', instance?.entityId],
    queryFn: () => fetchDocumentVersion(instance?.entityId as string),
    enabled: isDocumentVersion && (user?.permissions.includes('documents:view') ?? false),
    retry: false,
  });

  const [showSignatureDialog, setShowSignatureDialog] = useState(false);
  const [rejectComment, setRejectComment] = useState('');
  const [showRejectForm, setShowRejectForm] = useState(false);
  // DOC-2: the plant-local day a document version becomes Effective, chosen at its final approval.
  const [effectiveDate, setEffectiveDate] = useState(plantToday());
  const [error, setError] = useState<string | null>(null);

  const rejectMutation = useMutation({
    mutationFn: () => actOnWorkflowStep(id as string, { action: WorkflowAction.REJECT, comment: rejectComment }),
    onSuccess: () => {
      setShowRejectForm(false);
      setRejectComment('');
      void queryClient.invalidateQueries({ queryKey: ['workflow-instance', id] });
      void queryClient.invalidateQueries({ queryKey: ['my-pending-tasks'] });
      showToast('Rejected and returned to the author.');
    },
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to reject.'),
  });

  const isFinalDocumentApproval =
    isDocumentVersion && instance !== undefined && instance.currentStepIndex === instance.totalSteps - 1;

  async function handleSign(signingToken: string): Promise<void> {
    await actOnWorkflowStep(id as string, {
      action: WorkflowAction.APPROVE,
      signingToken,
      entitySnapshot: instance ? { entityType: instance.entityType, entityId: instance.entityId } : {},
      ...(isFinalDocumentApproval ? { effectiveDate } : {}),
    });
    setShowSignatureDialog(false);
    void queryClient.invalidateQueries({ queryKey: ['workflow-instance', id] });
    void queryClient.invalidateQueries({ queryKey: ['my-pending-tasks'] });
    showToast('Signed and approved successfully.');
  }

  if (isLoading || !instance) {
    return <p className="text-sm text-neutral-500">Loading…</p>;
  }

  // PLT-4 segregation of duties (the server refuses it too): a document version's author and its
  // submitter never approve or reject it. Other record types have no such rule yet.
  const isOwnRecord =
    isDocumentVersion &&
    Boolean(user?.userId) &&
    (instance.submittedByUserId === user?.userId || documentVersion?.createdByUserId === user?.userId);
  const canAct = instance.status === 'in_progress' && instance.currentStep && !isOwnRecord;
  const recordRoute =
    RECORD_ROUTES[instance.entityType]?.(instance.entityId) ??
    (isDocumentVersion && documentVersion ? `/documents/${documentVersion.documentId}` : null);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={workflowEntityTypeLabel(instance.entityType)}
        title={entityLabel ?? instance.entityId}
        actions={
          recordRoute && (
            <ButtonLink to={recordRoute} variant="secondary">
              Open record
            </ButtonLink>
          )
        }
      />

      <WorkflowStepper instance={instance} />

      {error && <p className="text-sm text-danger-600">{error}</p>}

      {instance.status === 'in_progress' && isOwnRecord && (
        <p className="text-sm text-neutral-600">You submitted or wrote this record, so another user must approve or reject it.</p>
      )}

      {canAct && isFinalDocumentApproval && (
        <div className="max-w-xs">
          <FormField label="Effective date" htmlFor="effective-date">
            <Input id="effective-date" type="date" min={plantToday()} value={effectiveDate} onChange={(event) => setEffectiveDate(event.target.value)} />
          </FormField>
          <p className="mt-1 text-xs text-neutral-500">Today makes it Effective as soon as you sign; a later day keeps it Approved until then.</p>
        </div>
      )}

      {canAct && (
        <div className="flex gap-2">
          <Button type="button" variant="primary" onClick={() => setShowSignatureDialog(true)}>
            Approve
          </Button>
          <Button type="button" variant="secondary" onClick={() => setShowRejectForm(true)}>
            Reject
          </Button>
        </div>
      )}

      {showRejectForm && (
        <Card>
          <FormField label="Reason for rejection (required)" htmlFor="reject-comment">
            <Textarea id="reject-comment" required value={rejectComment} onChange={(event) => setRejectComment(event.target.value)} rows={3} />
          </FormField>
          <div className="mt-2 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setShowRejectForm(false)}>
              Cancel
            </Button>
            <Button type="button" variant="danger" disabled={!rejectComment} isLoading={rejectMutation.isPending} onClick={() => rejectMutation.mutate()}>
              Confirm rejection
            </Button>
          </div>
        </Card>
      )}

      {showSignatureDialog && instance.currentStep && (
        <SignatureDialog
          meaning={instance.currentStep.signatureMeaning}
          onSign={handleSign}
          onCancel={() => setShowSignatureDialog(false)}
        />
      )}

      {/* PLT-2/PLT-4: workflow actions are audited against the underlying business entity (not
          the WorkflowInstance itself — see WorkflowController.submit/actOnStep), so this is the
          exact same history an approver would see on that entity's own detail page. */}
      <Card>
        <HistoryTab entityType={instance.entityType} entityId={instance.entityId} />
      </Card>
    </div>
  );
}
