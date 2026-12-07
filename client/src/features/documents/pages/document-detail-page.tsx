import { DocumentVersionState, SignatureMeaning } from '@pharmaqms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../../auth/context/auth-context';
import { ChangeRequestLinkCard } from '../components/change-request-link-card';
import { Button, ButtonLink } from '../../../components/ui/button';
import { Card, CardHeader } from '../../../components/ui/card';
import { Textarea } from '../../../components/ui/form-controls';
import { HistoryTab } from '../../../components/ui/history-tab';
import { PageHeader } from '../../../components/ui/page-header';
import { SignatureDialog } from '../../../components/ui/signature-dialog';
import { SignatureManifest } from '../../../components/ui/signature-manifest';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { useToast } from '../../../components/ui/toast';
import { WorkflowStepper } from '../../../components/ui/workflow-stepper';
import { fetchDepartments, fetchRoles } from '../../../lib/admin-api';
import { extractErrorMessage } from '../../../lib/api-error';
import {
  downloadControlledCopy,
  downloadVersionFile,
  fetchDocument,
  fetchDocumentVersions,
  fetchVersionWorkflow,
  obsoleteDocument,
  submitDocumentVersion,
  updateDocumentDistribution,
} from '../../../lib/documents-api';
import { fetchSignatures } from '../../../lib/esign-api';
import { TrainingAssessmentPanel } from '../../training/components/training-assessment-panel';
import { formatDate } from '../../../lib/tenant-time';
import { formatEnumLabel } from '../../../lib/humanize';

// DOC-1/DOC-2/DOC-3/DOC-7: document detail — metadata, version history, workflow stepper,
// signature manifest, mandatory HistoryTab, e-signed obsolescence.
export function DocumentDetailPage() {
  const { user } = useAuth();
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [error, setError] = useState<string | null>(null);
  const [obsoleteReason, setObsoleteReason] = useState('');
  const [showObsoleteDialog, setShowObsoleteDialog] = useState(false);

  const { data: document } = useQuery({
    queryKey: ['document', id],
    queryFn: () => fetchDocument(id as string),
    enabled: Boolean(id),
  });
  const { data: versions } = useQuery({
    queryKey: ['document-versions', id],
    queryFn: () => fetchDocumentVersions(id as string),
    enabled: Boolean(id),
  });

  const latest = document?.latestVersion;
  const latestInFlight =
    latest &&
    [DocumentVersionState.UNDER_REVIEW, DocumentVersionState.UNDER_APPROVAL].includes(latest.state);

  const { data: workflow } = useQuery({
    queryKey: ['document-version-workflow', id, latest?.id],
    queryFn: () => fetchVersionWorkflow(id as string, latest!.id),
    enabled: Boolean(id && latest && latest.state !== DocumentVersionState.DRAFT),
  });

  const { data: documentSignatures } = useQuery({
    queryKey: ['signatures', 'Document', id],
    queryFn: () => fetchSignatures('Document', id as string),
    enabled: Boolean(id),
  });
  const { data: versionSignatures } = useQuery({
    queryKey: ['signatures', 'DocumentVersion', latest?.id],
    queryFn: () => fetchSignatures('DocumentVersion', latest!.id),
    enabled: Boolean(latest),
  });

  const { data: roles } = useQuery({ queryKey: ['roles'], queryFn: fetchRoles });
  const { data: departments } = useQuery({ queryKey: ['departments'], queryFn: fetchDepartments });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['document', id] });
    void queryClient.invalidateQueries({ queryKey: ['document-versions', id] });
    void queryClient.invalidateQueries({ queryKey: ['document-version-workflow', id] });
    void queryClient.invalidateQueries({ queryKey: ['audit-history', 'Document', id] });
  };

  const submitMutation = useMutation({
    mutationFn: () => submitDocumentVersion(id as string, latest!.id),
    onSuccess: () => {
      invalidate();
      showToast('Submitted for review.');
    },
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to submit.'),
  });

  const distributionMutation = useMutation({
    mutationFn: (payload: { roleIds: string[]; departmentIds: string[] }) =>
      updateDocumentDistribution(id as string, payload),
    onSuccess: invalidate,
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to update training distribution.'),
  });

  function toggleDistributionRole(roleId: string): void {
    if (!document) return;
    const current = document.distributionRoleIds;
    const next = current.includes(roleId) ? current.filter((r) => r !== roleId) : [...current, roleId];
    distributionMutation.mutate({ roleIds: next, departmentIds: document.distributionDepartmentIds });
  }

  function toggleDistributionDepartment(departmentId: string): void {
    if (!document) return;
    const current = document.distributionDepartmentIds;
    const next = current.includes(departmentId) ? current.filter((d) => d !== departmentId) : [...current, departmentId];
    distributionMutation.mutate({ roleIds: document.distributionRoleIds, departmentIds: next });
  }

  async function handleObsoleteSign(signingToken: string): Promise<void> {
    await obsoleteDocument(id as string, { signingToken, reason: obsoleteReason });
    setShowObsoleteDialog(false);
    setObsoleteReason('');
    invalidate();
    showToast('Document marked obsolete.');
  }

  if (!document || !versions) {
    return <p className="text-sm text-neutral-500">Loading…</p>;
  }

  const signatures = [...(versionSignatures ?? []), ...(documentSignatures ?? [])];
  // DOC-7: a newer version still on its way to Effective blocks obsolescence (the server refuses).
  const revisionInProgress =
    latest &&
    document.effectiveVersion &&
    latest.id !== document.effectiveVersion.id &&
    [DocumentVersionState.DRAFT, DocumentVersionState.UNDER_REVIEW, DocumentVersionState.UNDER_APPROVAL].includes(latest.state)
      ? latest
      : null;

  return (
    <div className="space-y-6">
      <PageHeader
        backTo={{ to: '/documents', label: 'Documents' }}
        eyebrow={`${document.docType.toUpperCase()} — ${document.status.replace('_', ' ')}`}
        title={`${document.docNumber} — ${document.title}`}
        description={
          <>
            Review every {document.reviewFrequencyMonths} months
            {document.nextReviewDate ? ` — next due ${formatDate(document.nextReviewDate)}` : ''}
          </>
        }
        actions={
          <>
            {latest?.state === DocumentVersionState.DRAFT && (
              <Button type="button" variant="primary" size="sm" onClick={() => submitMutation.mutate()} isLoading={submitMutation.isPending}>
                Submit for review
              </Button>
            )}
            {document.effectiveVersion && (
              <Button type="button" variant="secondary" size="sm" onClick={() => void downloadControlledCopy(document.id, document.effectiveVersion!)}>
                Print controlled copy
              </Button>
            )}
            {document.effectiveVersion && !latestInFlight && (
              <ButtonLink to={`/documents/${document.id}/new-version`} variant="secondary" size="sm">
                Revise (new version)
              </ButtonLink>
            )}
          </>
        }
      />

      {error && <p className="text-sm text-danger-600">{error}</p>}

      {latest?.state === DocumentVersionState.DRAFT && (user?.permissions.includes('documents:edit') ?? false) && (
        <ChangeRequestLinkCard documentId={document.id} version={latest} onChanged={invalidate} />
      )}

      {workflow && latestInFlight && (
        <Card>
          <CardHeader
            title="Approval workflow"
            actions={
              <Link to={`/workflow/instances/${workflow.id}`} className="text-sm text-neutral-600 underline">
                Open approval task
              </Link>
            }
          />
          <div className="mt-2">
            <WorkflowStepper instance={workflow} />
          </div>
        </Card>
      )}

      <Card>
        <CardHeader title="Version history" />
        <div className="mt-2">
          <Table>
            <thead>
              <tr>
                <Th>Version</Th>
                <Th>State</Th>
                <Th>Change summary</Th>
                <Th>Effective</Th>
                <Th>File</Th>
              </tr>
            </thead>
            <tbody>
              {versions.map((version) => (
                <Tr key={version.id}>
                  <Td className="font-medium">{version.versionLabel}</Td>
                  <Td>{formatEnumLabel(version.state)}</Td>
                  <Td>
                    {version.changeSummary ?? 'Initial issue'}
                    {version.changeRequestId && (
                      <Link to={`/quality/change-control/${version.changeRequestId}`} className="ml-2 text-xs text-brand-700 hover:underline">
                        via {version.changeRequestNumber}
                      </Link>
                    )}
                  </Td>
                  <Td>{version.effectiveDate ? formatDate(version.effectiveDate) : '—'}</Td>
                  <Td>
                    <button type="button" onClick={() => void downloadVersionFile(document.id, version)} className="text-neutral-600 underline">
                      {version.fileName}
                    </button>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </div>
      </Card>

      <Card>
        <CardHeader title="Signatures" />
        <div className="mt-2">
          <SignatureManifest signatures={signatures} />
        </div>
      </Card>

      {document.effectiveVersion && (
        // Deliberately a plain div, not <Card> — overriding Card's own border-neutral-200 via a
        // className string is a CSS-specificity gamble (source order in Tailwind's generated
        // stylesheet decides the winner, not class-list order), not worth it for this one
        // rare danger-tinted section.
        <div className="rounded-md border border-danger-200 bg-surface p-4">
          <h2 className="text-sm font-semibold text-danger-700">Obsolete this document</h2>
          <p className="mt-1 text-xs text-neutral-500">
            This cannot be undone — an obsoleted document cannot be reactivated; a superseding version is a new record.
            Requires QA disposition e-signature. The document leaves user-facing search but is retained and auditable.
          </p>
          {revisionInProgress ? (
            <p className="mt-2 text-sm text-neutral-700">
              Version {revisionInProgress.versionLabel} is {revisionInProgress.state.replace('_', ' ')} — finish or cancel it before
              obsoleting this document.
            </p>
          ) : (
            <>
              <Textarea
                aria-label="Reason for obsolescence"
                placeholder="Reason (required)…"
                value={obsoleteReason}
                onChange={(event) => setObsoleteReason(event.target.value)}
                rows={2}
                className="mt-2"
              />
              <Button type="button" variant="danger" size="sm" disabled={!obsoleteReason.trim()} onClick={() => setShowObsoleteDialog(true)} className="mt-2">
                Obsolete with e-signature…
              </Button>
            </>
          )}
        </div>
      )}

      <Card>
        <CardHeader title="Training distribution" description="Roles and departments checked here must read and understand this document." />
        <div className="mt-3 grid grid-cols-2 gap-4">
          <div>
            <p className="text-xs font-medium uppercase text-neutral-400">Roles</p>
            <ul className="mt-1 space-y-1">
              {(roles ?? []).map((role) => (
                <li key={role.id}>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={document.distributionRoleIds.includes(role.id)}
                      onChange={() => toggleDistributionRole(role.id)}
                    />
                    {role.name}
                  </label>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="text-xs font-medium uppercase text-neutral-400">Departments</p>
            <ul className="mt-1 space-y-1">
              {(departments ?? []).map((department) => (
                <li key={department.id}>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={document.distributionDepartmentIds.includes(department.id)}
                      onChange={() => toggleDistributionDepartment(department.id)}
                    />
                    {department.name}
                  </label>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Card>

      {latest && (
        <TrainingAssessmentPanel documentId={document.id} versionId={latest.id} versionLabel={latest.versionLabel} docNumber={document.docNumber} />
      )}

      <Card>
        <HistoryTab entityType="Document" entityId={document.id} />
      </Card>

      {showObsoleteDialog && (
        <SignatureDialog
          meaning={SignatureMeaning.QA_DISPOSITION}
          onSign={handleObsoleteSign}
          onCancel={() => setShowObsoleteDialog(false)}
        />
      )}
    </div>
  );
}
