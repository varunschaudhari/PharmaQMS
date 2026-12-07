import { SignatureMeaning, WorkflowInstanceStatus, type PermissionKey } from '@pharmaqms/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../../components/ui/toast';
import { signFakeAccessTokenForTest } from '../../../lib/jwt.test-helpers';
import { AuthProvider } from '../../auth/context/auth-context';
import { WorkflowInstancePage } from './workflow-instance-page';

const { fetchWorkflowInstance, actOnWorkflowStep, fetchMyPendingTasks } = vi.hoisted(() => ({
  fetchWorkflowInstance: vi.fn(),
  actOnWorkflowStep: vi.fn(),
  fetchMyPendingTasks: vi.fn().mockResolvedValue([]),
}));

const { fetchDocumentVersion } = vi.hoisted(() => ({
  fetchDocumentVersion: vi.fn(),
}));

vi.mock('../../../lib/documents-api', () => ({
  fetchDocumentVersion,
}));

const { challengeSignature } = vi.hoisted(() => ({
  challengeSignature: vi.fn(),
}));

const { fetchAuditHistory } = vi.hoisted(() => ({
  fetchAuditHistory: vi.fn().mockResolvedValue({ data: [], meta: { page: 1, limit: 20, total: 0 } }),
}));

vi.mock('../../../lib/workflow-api', () => ({
  fetchWorkflowInstance,
  actOnWorkflowStep,
  fetchMyPendingTasks,
}));

vi.mock('../../../lib/esign-api', () => ({
  challengeSignature,
}));

vi.mock('../../../lib/audit-api', () => ({
  fetchAuditHistory,
  downloadAuditRecordExport: vi.fn(),
  downloadAuditModuleExport: vi.fn(),
}));

function baseInstance() {
  return {
    id: 'instance-1',
    tenantId: 'tenant-1',
    templateId: 'template-1',
    entityType: 'dummy-record',
    entityId: 'DR-0001',
    status: WorkflowInstanceStatus.IN_PROGRESS,
    currentStepIndex: 0,
    currentStep: {
      name: 'Dept Head Review',
      roleId: 'role-1',
      signatureMeaning: SignatureMeaning.REVIEWED_BY,
      rejectToStepIndex: null,
    },
    overrideAssigneeUserId: null,
    totalSteps: 2,
    submittedByUserId: 'author-1',
  };
}

function renderPage(permissions: PermissionKey[] = []) {
  localStorage.clear();
  localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ permissions }));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <MemoryRouter initialEntries={['/workflow/instances/instance-1']}>
            <Routes>
              <Route path="/workflow/instances/:id" element={<WorkflowInstancePage />} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

describe('PLT-4 WorkflowInstancePage', () => {
  it('PLT-4: approves the current step after a successful signature challenge', async () => {
    const user = userEvent.setup();
    fetchWorkflowInstance.mockResolvedValue(baseInstance());
    challengeSignature.mockResolvedValue({ signingToken: 'signing-token-1', expiresAt: '2026-01-01T00:00:00.000Z' });
    actOnWorkflowStep.mockResolvedValue({ ...baseInstance(), currentStepIndex: 1 });

    renderPage();

    await waitFor(() => expect(screen.getByText('Step 1 of 2: Dept Head Review')).toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: /^approve$/i }));
    await user.type(screen.getByLabelText('Password'), 'Correct1!');
    await user.click(screen.getByRole('button', { name: /^sign$/i }));

    await waitFor(() =>
      expect(actOnWorkflowStep).toHaveBeenCalledWith('instance-1', {
        action: 'approve',
        signingToken: 'signing-token-1',
        entitySnapshot: { entityType: 'dummy-record', entityId: 'DR-0001' },
      }),
    );
  });

  it('PLT-4: rejects with a mandatory comment', async () => {
    const user = userEvent.setup();
    fetchWorkflowInstance.mockResolvedValue(baseInstance());
    actOnWorkflowStep.mockResolvedValue({ ...baseInstance(), status: WorkflowInstanceStatus.DRAFT, currentStep: null });

    renderPage();

    await waitFor(() => expect(screen.getByText('Step 1 of 2: Dept Head Review')).toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: /^reject$/i }));

    const confirmButton = screen.getByRole('button', { name: /confirm rejection/i });
    expect(confirmButton).toBeDisabled();

    await user.type(screen.getByLabelText(/reason for rejection/i), 'Missing signature page.');
    await user.click(confirmButton);

    await waitFor(() =>
      expect(actOnWorkflowStep).toHaveBeenCalledWith('instance-1', {
        action: 'reject',
        comment: 'Missing signature page.',
      }),
    );
  });

  it('PLT-2: includes the HistoryTab for the underlying entity (audited against entityType/entityId, not the instance id)', async () => {
    fetchWorkflowInstance.mockResolvedValue(baseInstance());

    renderPage();

    await waitFor(() => expect(screen.getByText('Step 1 of 2: Dept Head Review')).toBeInTheDocument());
    await waitFor(() => expect(fetchAuditHistory).toHaveBeenCalledWith('dummy-record', 'DR-0001', 1, 20));
  });

  it('PLT-4: titles the page with the record label when the approval is in the user\'s own queue, else type and id', async () => {
    fetchWorkflowInstance.mockResolvedValue({ ...baseInstance(), entityType: 'DocumentVersion', entityId: 'version-1' });
    fetchMyPendingTasks.mockResolvedValueOnce([
      { ...baseInstance(), entityType: 'DocumentVersion', entityId: 'version-1', entityLabel: 'SOP-QA-001 v1.0 — Gowning Procedure' },
    ]);

    const { unmount } = renderPage();

    expect(await screen.findByRole('heading', { level: 1, name: 'SOP-QA-001 v1.0 — Gowning Procedure' })).toBeInTheDocument();
    expect(screen.getByText('Document version')).toBeInTheDocument();
    unmount();

    // Not this user's task (e.g. an observer following a link): no label, so type and raw id.
    fetchMyPendingTasks.mockResolvedValueOnce([]);
    renderPage();
    expect(await screen.findByRole('heading', { level: 1, name: 'version-1' })).toBeInTheDocument();
  });

  it('DOC-3: an approver of a document version can open the document under review', async () => {
    fetchWorkflowInstance.mockResolvedValue({ ...baseInstance(), entityType: 'DocumentVersion', entityId: 'version-1' });
    fetchDocumentVersion.mockResolvedValue({ id: 'version-1', documentId: 'document-9', versionLabel: '1.0' });

    renderPage(['documents:view']);

    expect(await screen.findByRole('link', { name: 'Open record' })).toHaveAttribute('href', '/documents/document-9');
    expect(fetchDocumentVersion).toHaveBeenCalledWith('version-1');
  });

  it('DOC-3: without documents:view there is no document link and no lookup', async () => {
    fetchDocumentVersion.mockClear();
    fetchWorkflowInstance.mockResolvedValue({ ...baseInstance(), entityType: 'DocumentVersion', entityId: 'version-1' });

    renderPage([]);

    await waitFor(() => expect(screen.getByText('Step 1 of 2: Dept Head Review')).toBeInTheDocument());
    expect(screen.queryByRole('link', { name: 'Open record' })).not.toBeInTheDocument();
    expect(fetchDocumentVersion).not.toHaveBeenCalled();
  });
  it('PLT-4 / DOC-3: the user who submitted a document version is told another user must act, and gets no Approve/Reject', async () => {
    // The signed-in test user is user-1; the server names them as excluded.
    fetchWorkflowInstance.mockResolvedValue({
      ...baseInstance(),
      entityType: 'DocumentVersion',
      entityId: 'version-1',
      submittedByUserId: 'user-1',
      excludedApproverUserIds: ['author-1', 'user-1'],
    });
    fetchDocumentVersion.mockResolvedValue({ id: 'version-1', documentId: 'document-9', versionLabel: '1.0', createdByUserId: 'author-1' });

    renderPage(['documents:view']);

    expect(await screen.findByText('You submitted or wrote this record, so another user must approve or reject it.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^approve$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^reject$/i })).not.toBeInTheDocument();
  });

  it("PLT-4: a user the record's module does not exclude sees Approve and Reject — even if they submitted it (e.g. QA passing a change on)", async () => {
    fetchWorkflowInstance.mockResolvedValue({ ...baseInstance(), entityType: 'ChangeRequest', submittedByUserId: 'user-1', excludedApproverUserIds: ['initiator-1'] });

    renderPage();

    expect(await screen.findByRole('button', { name: /^approve$/i })).toBeInTheDocument();
    expect(screen.queryByText(/another user must approve or reject it/)).not.toBeInTheDocument();
  });

  it("PLT-4 / CHG-3: the originator of a quality record (here a change request's initiator) gets no Approve/Reject", async () => {
    fetchWorkflowInstance.mockResolvedValue({ ...baseInstance(), entityType: 'ChangeRequest', entityId: 'change-1', submittedByUserId: 'qa-1', excludedApproverUserIds: ['user-1'] });

    renderPage();

    expect(await screen.findByText('You submitted or wrote this record, so another user must approve or reject it.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^approve$/i })).not.toBeInTheDocument();
  });

  it('PLT-4 / DOC-3: the author of a document version gets no Approve/Reject even when someone else submitted it', async () => {
    fetchWorkflowInstance.mockResolvedValue({ ...baseInstance(), entityType: 'DocumentVersion', entityId: 'version-1', excludedApproverUserIds: ['user-1', 'submitter-1'] });
    fetchDocumentVersion.mockResolvedValue({ id: 'version-1', documentId: 'document-9', versionLabel: '1.0', createdByUserId: 'user-1' });

    renderPage(['documents:view']);

    expect(await screen.findByText('You submitted or wrote this record, so another user must approve or reject it.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^approve$/i })).not.toBeInTheDocument();
  });
  it('DOC-2: on the final approval of a document version the approver picks the effective date, sent with the signature', async () => {
    const user = userEvent.setup();
    const finalStep = {
      ...baseInstance(),
      entityType: 'DocumentVersion',
      entityId: 'version-1',
      currentStepIndex: 1,
      currentStep: { name: 'QA Head Approval', roleId: 'role-1', signatureMeaning: SignatureMeaning.APPROVED_BY, rejectToStepIndex: 0 },
    };
    fetchWorkflowInstance.mockResolvedValue(finalStep);
    fetchDocumentVersion.mockResolvedValue({ id: 'version-1', documentId: 'document-9', versionLabel: '2.0', createdByUserId: 'author-1' });
    challengeSignature.mockResolvedValue({ signingToken: 'signing-token-2', expiresAt: '2026-01-01T00:00:00.000Z' });
    actOnWorkflowStep.mockClear();
    actOnWorkflowStep.mockResolvedValue({ ...finalStep, status: 'approved' });

    renderPage(['documents:view']);

    const dateInput = await screen.findByLabelText('Effective date');
    await user.clear(dateInput);
    await user.type(dateInput, '2099-01-15');
    await user.click(screen.getByRole('button', { name: /^approve$/i }));
    await user.type(screen.getByLabelText('Password'), 'Correct1!');
    await user.click(screen.getByRole('button', { name: /^sign$/i }));

    await waitFor(() =>
      expect(actOnWorkflowStep).toHaveBeenCalledWith('instance-1', {
        action: 'approve',
        signingToken: 'signing-token-2',
        entitySnapshot: { entityType: 'DocumentVersion', entityId: 'version-1' },
        effectiveDate: '2099-01-15',
      }),
    );
  });

  it('DOC-2: review steps and other record types take no effective date', async () => {
    fetchWorkflowInstance.mockResolvedValue({ ...baseInstance(), entityType: 'DocumentVersion', entityId: 'version-1' });
    fetchDocumentVersion.mockResolvedValue({ id: 'version-1', documentId: 'document-9', versionLabel: '1.0', createdByUserId: 'author-1' });
    renderPage(['documents:view']);
    expect(await screen.findByRole('button', { name: /^approve$/i })).toBeInTheDocument();
    expect(screen.queryByLabelText('Effective date')).not.toBeInTheDocument();
  });
});
