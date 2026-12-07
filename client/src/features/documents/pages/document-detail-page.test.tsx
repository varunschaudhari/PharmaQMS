import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../../auth/context/auth-context';
import { ToastProvider } from '../../../components/ui/toast';
import { signFakeAccessTokenForTest } from '../../../lib/jwt.test-helpers';
import { DocumentDetailPage } from './document-detail-page';

const {
  fetchDocument,
  fetchDocumentVersions,
  fetchVersionWorkflow,
  submitDocumentVersion,
  cancelDocumentVersion,
  withdrawDocumentVersion,
  obsoleteDocument,
  downloadVersionFile,
  downloadControlledCopy,
  updateDocumentDistribution,
} = vi.hoisted(() => ({
  cancelDocumentVersion: vi.fn(),
  withdrawDocumentVersion: vi.fn(),
  fetchDocument: vi.fn(),
  fetchDocumentVersions: vi.fn(),
  fetchVersionWorkflow: vi.fn(),
  submitDocumentVersion: vi.fn(),
  obsoleteDocument: vi.fn(),
  downloadVersionFile: vi.fn(),
  downloadControlledCopy: vi.fn(),
  updateDocumentDistribution: vi.fn(),
}));
const { fetchLinkableChangeRequests, linkVersionChangeRequest } = vi.hoisted(() => ({
  fetchLinkableChangeRequests: vi.fn().mockResolvedValue([]),
  linkVersionChangeRequest: vi.fn(),
}));
const { fetchSignatures } = vi.hoisted(() => ({ fetchSignatures: vi.fn() }));
const { fetchAuditHistory } = vi.hoisted(() => ({ fetchAuditHistory: vi.fn() }));
const { fetchRoles, fetchDepartments } = vi.hoisted(() => ({ fetchRoles: vi.fn(), fetchDepartments: vi.fn() }));
const { fetchTrainingAssessmentForAuthoring } = vi.hoisted(() => ({ fetchTrainingAssessmentForAuthoring: vi.fn() }));

vi.mock('../../../lib/documents-api', () => ({
  fetchDocument,
  fetchDocumentVersions,
  fetchVersionWorkflow,
  submitDocumentVersion,
  cancelDocumentVersion,
  withdrawDocumentVersion,
  obsoleteDocument,
  downloadVersionFile,
  downloadControlledCopy,
  updateDocumentDistribution,
  // CHG-6: the change-request card shown on drafts to users with documents:edit.
  fetchLinkableChangeRequests,
  linkVersionChangeRequest,
}));
vi.mock('../../../lib/esign-api', () => ({ fetchSignatures }));
vi.mock('../../../lib/audit-api', () => ({ fetchAuditHistory }));
vi.mock('../../../lib/admin-api', () => ({ fetchRoles, fetchDepartments }));
vi.mock('../../../lib/training-assessment-api', () => ({ fetchTrainingAssessmentForAuthoring }));

const draftVersion = {
  id: 'ver-1',
  tenantId: 't1',
  documentId: 'doc-1',
  majorVersion: 1,
  minorVersion: 0,
  versionLabel: '1.0',
  state: 'draft',
  changeSummary: null,
  fileName: 'sop.pdf',
  fileContentType: 'application/pdf',
  fileSize: 100,
  effectiveDate: null,
  createdByUserId: 'u1',
  createdAt: '2026-07-11T00:00:00.000Z',
};

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <MemoryRouter initialEntries={['/documents/doc-1']}>
            <Routes>
              <Route path="/documents/:id" element={<DocumentDetailPage />} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

describe('DOC-3 DocumentDetailPage', () => {
  it('DOC-3: a draft document shows version history, HistoryTab, and submits for review', async () => {
    localStorage.clear();
    localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ permissions: ['training:edit'] }));
    fetchTrainingAssessmentForAuthoring.mockResolvedValue(null);
    const user = userEvent.setup();
    fetchDocument.mockResolvedValue({
      id: 'doc-1',
      tenantId: 't1',
      docNumber: 'SOP-QA-001',
      title: 'Cleaning of pH meters',
      docType: 'sop',
      departmentId: 'dept-1',
      reviewFrequencyMonths: 12,
      authorId: 'u1',
      distributionRoleIds: [],
      distributionDepartmentIds: [],
      status: 'draft',
      effectiveVersion: null,
      latestVersion: draftVersion,
      nextReviewDate: null,
      createdAt: '2026-07-11T00:00:00.000Z',
    });
    fetchDocumentVersions.mockResolvedValue([draftVersion]);
    fetchVersionWorkflow.mockResolvedValue(null);
    fetchSignatures.mockResolvedValue([]);
    fetchRoles.mockResolvedValue([{ id: 'role-1', name: 'Operator' }]);
    fetchDepartments.mockResolvedValue([{ id: 'dept-1', tenantId: 't1', name: 'Quality Assurance', code: 'QA', headUserId: null, isActive: true }]);
    fetchAuditHistory.mockResolvedValue({
      data: [
        {
          id: 'evt-1',
          tenantId: 't1',
          actorId: 'u1',
          actorName: 'QA Executive',
          entityType: 'Document',
          entityId: 'doc-1',
          action: 'create',
          changes: [],
          reason: null,
          occurredAt: '2026-07-11T00:00:00.000Z',
        },
      ],
      meta: { page: 1, limit: 20, total: 1 },
    });
    submitDocumentVersion.mockResolvedValue({ ...draftVersion, state: 'under_review' });

    renderPage();

    await waitFor(() => expect(screen.getByText('SOP-QA-001 — Cleaning of pH meters')).toBeInTheDocument());
    expect(screen.getByText('1.0')).toBeInTheDocument();
    expect(screen.getByText('Initial issue')).toBeInTheDocument();
    expect(await screen.findByText('QA Executive')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /submit for review/i }));
    await waitFor(() => expect(submitDocumentVersion).toHaveBeenCalledWith('doc-1', 'ver-1'));
  });
  it('DOC-7: while a newer version is in progress the page explains why the document cannot be obsoleted and offers no obsolete action', async () => {
    localStorage.clear();
    localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ permissions: ['documents:approve'] }));
    fetchTrainingAssessmentForAuthoring.mockResolvedValue(null);
    const effectiveVersion = { ...draftVersion, id: 'ver-1', state: 'effective', effectiveDate: '2026-07-12T00:00:00.000Z' };
    const revision = { ...draftVersion, id: 'ver-2', majorVersion: 2, versionLabel: '2.0', state: 'draft', changeSummary: 'Rewrite.' };
    fetchDocument.mockResolvedValue({
      id: 'doc-1',
      tenantId: 't1',
      docNumber: 'SOP-QA-001',
      title: 'Cleaning of pH meters',
      docType: 'sop',
      departmentId: 'dept-1',
      reviewFrequencyMonths: 12,
      authorId: 'u1',
      distributionRoleIds: [],
      distributionDepartmentIds: [],
      status: 'under_revision',
      effectiveVersion,
      latestVersion: revision,
      nextReviewDate: '2027-07-12T00:00:00.000Z',
      createdAt: '2026-07-11T00:00:00.000Z',
    });
    fetchDocumentVersions.mockResolvedValue([revision, effectiveVersion]);
    fetchVersionWorkflow.mockResolvedValue(null);
    fetchSignatures.mockResolvedValue([]);
    fetchRoles.mockResolvedValue([]);
    fetchDepartments.mockResolvedValue([]);
    fetchAuditHistory.mockResolvedValue({ data: [], meta: { page: 1, limit: 20, total: 0 } });

    renderPage();

    expect(await screen.findByText('Obsolete this document')).toBeInTheDocument();
    expect(screen.getByText(/Version 2\.0 is draft — finish or cancel it before obsoleting this document\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /obsolete with e-signature/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Reason for obsolescence')).not.toBeInTheDocument();
  });
  function draftDocument(overrides: Record<string, unknown> = {}) {
    return {
      id: 'doc-1',
      tenantId: 't1',
      docNumber: 'SOP-QA-001',
      title: 'Cleaning of pH meters',
      docType: 'sop',
      departmentId: 'dept-1',
      reviewFrequencyMonths: 12,
      authorId: 'u1',
      distributionRoleIds: [],
      distributionDepartmentIds: [],
      status: 'draft',
      effectiveVersion: null,
      latestVersion: draftVersion,
      nextReviewDate: null,
      createdAt: '2026-07-11T00:00:00.000Z',
      ...overrides,
    };
  }

  function mockPageData(document: ReturnType<typeof draftDocument>, versions: unknown[], workflow: unknown = null) {
    localStorage.clear();
    localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ permissions: ['documents:edit'] }));
    fetchTrainingAssessmentForAuthoring.mockResolvedValue(null);
    fetchDocument.mockResolvedValue(document);
    fetchDocumentVersions.mockResolvedValue(versions);
    fetchVersionWorkflow.mockResolvedValue(workflow);
    fetchSignatures.mockResolvedValue([]);
    fetchRoles.mockResolvedValue([]);
    fetchDepartments.mockResolvedValue([]);
    fetchAuditHistory.mockResolvedValue({ data: [], meta: { page: 1, limit: 20, total: 0 } });
  }

  it('DOC-2 (Iron Rule 3): a draft can be cancelled, with an optional reason, instead of being deleted', async () => {
    mockPageData(draftDocument(), [draftVersion]);
    cancelDocumentVersion.mockResolvedValue({ ...draftVersion, state: 'cancelled' });
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: /cancel draft…/i }));
    await user.type(screen.getByLabelText('Reason for cancelling'), 'Rejected: wrong template.');
    await user.click(screen.getByRole('button', { name: /^cancel draft$/i }));

    await waitFor(() => expect(cancelDocumentVersion).toHaveBeenCalledWith('doc-1', 'ver-1', 'Rejected: wrong template.'));
  });

  it('DOC-3: a rejected draft explains how to correct it — cancel it and draft a new version — or resubmit it unchanged', async () => {
    mockPageData(draftDocument(), [draftVersion], { id: 'wf-1', status: 'draft', currentStepIndex: -1, totalSteps: 2, steps: [], currentStep: null });
    renderPage();

    expect(await screen.findByText('Version 1.0 was returned to the author')).toBeInTheDocument();
    expect(screen.getByText(/cancel this draft and create a new version/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /submit for review/i })).toBeInTheDocument();
    // No other version may be drafted while this draft is open.
    expect(screen.queryByRole('link', { name: /new version/i })).not.toBeInTheDocument();
  });

  it('DOC-2: once its only draft is cancelled, the document offers a new version', async () => {
    const cancelled = { ...draftVersion, state: 'cancelled' };
    mockPageData(draftDocument({ status: 'cancelled', latestVersion: cancelled }), [cancelled]);
    renderPage();

    const link = await screen.findByRole('link', { name: 'New version' });
    expect(link).toHaveAttribute('href', '/documents/doc-1/new-version');
    expect(screen.queryByRole('button', { name: /submit for review/i })).not.toBeInTheDocument();
  });
  it('DOC-2: an approved version shows the day it becomes Effective, and the document offers no new version or obsolete action meanwhile', async () => {
    const effectiveVersion = { ...draftVersion, id: 'ver-1', state: 'effective', effectiveDate: '2026-07-12T00:00:00.000Z' };
    const approved = { ...draftVersion, id: 'ver-2', majorVersion: 2, versionLabel: '2.0', state: 'approved', changeSummary: 'New method.', plannedEffectiveDate: '2026-12-19T18:30:00.000Z' };
    mockPageData(draftDocument({ status: 'under_revision', effectiveVersion, latestVersion: approved }), [approved, effectiveVersion]);
    renderPage();

    // 19 Dec 18:30 UTC is 20 Dec 00:00 at the plant (IST).
    expect(await screen.findByText('Version 2.0 is approved — Effective from 2026-12-20')).toBeInTheDocument();
    expect(screen.getByText('from 2026-12-20 (scheduled)')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /new version/i })).not.toBeInTheDocument();
    expect(screen.getByText(/Version 2\.0 is approved and becomes Effective on 2026-12-20/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /obsolete with e-signature/i })).not.toBeInTheDocument();
  });
  it('DOC-1 / DOC-2: version history shows the title a version carries when it differs from the document title', async () => {
    const effectiveVersion = { ...draftVersion, id: 'ver-1', state: 'effective', title: 'Gowning procedure', effectiveDate: '2026-07-12T00:00:00.000Z' };
    const revision = { ...draftVersion, id: 'ver-2', majorVersion: 2, versionLabel: '2.0', state: 'draft', title: 'Gowning and degowning', changeSummary: 'Adds degowning.' };
    mockPageData(draftDocument({ title: 'Gowning procedure', status: 'under_revision', effectiveVersion, latestVersion: revision }), [revision, effectiveVersion]);
    renderPage();

    expect(await screen.findByText('Title: Gowning and degowning')).toBeInTheDocument();
    expect(screen.queryByText('Title: Gowning procedure')).not.toBeInTheDocument();
  });
  it('DOC-3: the author of a version under review can withdraw it to Draft, giving a reason', async () => {
    // The signed-in test user is user-1, the version's author.
    const underReview = { ...draftVersion, state: 'under_review', createdByUserId: 'user-1' };
    mockPageData(draftDocument({ status: 'under_review', latestVersion: underReview }), [underReview], {
      id: 'wf-1', status: 'in_progress', currentStepIndex: 0, totalSteps: 2, currentStep: null, submittedByUserId: 'user-1',
    });
    withdrawDocumentVersion.mockResolvedValue({ ...underReview, state: 'draft' });
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: /withdraw…/i }));
    const confirm = screen.getByRole('button', { name: /^withdraw$/i });
    expect(confirm).toBeDisabled();
    await user.type(screen.getByLabelText('Reason for withdrawing'), 'Wrong attachment.');
    await user.click(confirm);
    await waitFor(() => expect(withdrawDocumentVersion).toHaveBeenCalledWith('doc-1', 'ver-1', 'Wrong attachment.'));
  });

  it('DOC-3: someone who neither wrote nor submitted the version gets no Withdraw', async () => {
    const underReview = { ...draftVersion, state: 'under_review', createdByUserId: 'author-9' };
    mockPageData(draftDocument({ status: 'under_review', latestVersion: underReview }), [underReview], {
      id: 'wf-1', status: 'in_progress', currentStepIndex: 0, totalSteps: 2, currentStep: null, submittedByUserId: 'author-9',
    });
    renderPage();
    expect(await screen.findByText('SOP-QA-001 — Cleaning of pH meters')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /withdraw…/i })).not.toBeInTheDocument();
  });
});
