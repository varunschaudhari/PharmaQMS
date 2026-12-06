import type { ChangeRequestData } from '@pharmaqms/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signFakeAccessTokenForTest } from '../../../lib/jwt.test-helpers';
import { AuthProvider } from '../../auth/context/auth-context';
import { ChangeRequestDetailPage } from './change-request-detail-page';

const api = vi.hoisted(() => ({
  fetchChangeRequest: vi.fn(),
  fetchQualityLookups: vi.fn(),
  searchQualityEntities: vi.fn(),
  searchDocumentVersions: vi.fn(),
  addChangeLink: vi.fn(),
  addChangeTask: vi.fn(),
  assignChangeAssessors: vi.fn(),
  cancelChangeRequest: vi.fn(),
  classifyChangeRisk: vi.fn(),
  completeChangeTask: vi.fn(),
  downloadChangeTaskEvidence: vi.fn(),
  downloadChangeRequestRecordPdf: vi.fn(),
  recordChangeImpact: vi.fn(),
  removeChangeLink: vi.fn(),
  removeChangeTask: vi.fn(),
  returnChangeToImplementation: vi.fn(),
  reviseChangeRequest: vi.fn(),
  setChangeLinkRequalification: vi.fn(),
  startChangeImplementation: vi.fn(),
  submitChangeForApproval: vi.fn(),
  submitChangeForAssessment: vi.fn(),
  submitChangeForClosure: vi.fn(),
  uploadChangeTaskEvidence: vi.fn(),
  verifyChangeClosure: vi.fn(),
}));
vi.mock('../../../lib/quality-api', () => api);

const { challengeSignature, fetchSignatures } = vi.hoisted(() => ({ challengeSignature: vi.fn(), fetchSignatures: vi.fn() }));
vi.mock('../../../lib/esign-api', () => ({ challengeSignature, fetchSignatures }));
const { fetchAuditHistory } = vi.hoisted(() => ({ fetchAuditHistory: vi.fn() }));
vi.mock('../../../lib/audit-api', () => ({ fetchAuditHistory }));

function change(overrides: Partial<Record<keyof ChangeRequestData, unknown>> = {}): ChangeRequestData {
  return {
    id: 'cr-1',
    tenantId: 't1',
    changeNumber: 'CC-2026-0001',
    title: 'Replace dryer housing',
    description: 'New housing model.',
    justification: 'Old model discontinued.',
    changeType: 'equipment',
    duration: 'permanent',
    proposedImplementationDate: '2027-01-15T00:00:00.000Z',
    initiatorUserId: 'initiator-1',
    initiatorName: 'Indu Initiator',
    status: 'draft',
    links: [{ entityType: 'Equipment', entityId: 'eq-1', entityCode: 'EQP-0009', entityName: 'Fluid bed dryer', requalificationRequired: true, requalifiedOn: null }],
    impactAssessments: [],
    riskClassification: null,
    riskRationale: null,
    tasks: [],
    documentRevisions: [],
    approvedAt: null,
    rejectionComment: null,
    closedAt: null,
    createdAt: '2026-12-01T05:00:00.000Z',
    ...overrides,
  } as unknown as ChangeRequestData;
}

const assessments = [
  { id: 'a-qa', function: 'Quality Assurance', assessorUserId: 'user-1', assessorName: 'Test User', impact: null, notes: null, assessedAt: null },
  { id: 'a-prod', function: 'Production', assessorUserId: null, assessorName: null, impact: null, notes: null, assessedAt: null },
];

function renderPage(permissions: string[]) {
  localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ permissions: permissions as never }));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/quality/change-control/cr-1']}>
          <Routes>
            <Route path="/quality/change-control/:id" element={<ChangeRequestDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

async function sign(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'Continue to sign' }));
  await user.type(screen.getByLabelText('Password'), 'Correct1!');
  await user.click(screen.getByRole('button', { name: /^sign$/i }));
}

describe('CHG-1 CHG-2 CHG-3 CHG-4 CHG-5 ChangeRequestDetailPage', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    fetchSignatures.mockResolvedValue([]);
    fetchAuditHistory.mockResolvedValue({ data: [], meta: { page: 1, limit: 20, total: 0 } });
    challengeSignature.mockResolvedValue({ signingToken: 'tok-1', expiresAt: '2026-12-06T00:02:00.000Z' });
    api.fetchQualityLookups.mockResolvedValue({ departments: [], users: [{ id: 'assessor-2', fullName: 'Asha Assessor' }], roles: [] });
  });

  it('CHG-1 / CHG-2: the initiator submits a draft for impact assessment', async () => {
    const user = userEvent.setup();
    api.fetchChangeRequest.mockResolvedValue(change({ initiatorUserId: 'user-1' }));
    api.submitChangeForAssessment.mockResolvedValue(change({ status: 'impact_assessment', impactAssessments: assessments }));
    renderPage([]);
    await user.click(await screen.findByRole('button', { name: 'Submit for impact assessment' }));
    await waitFor(() => expect(api.submitChangeForAssessment).toHaveBeenCalledWith('cr-1'));
  });

  it('CHG-2: a reviewer assigns the assessor for an unassigned function', async () => {
    const user = userEvent.setup();
    api.fetchChangeRequest.mockResolvedValue(change({ status: 'impact_assessment', impactAssessments: assessments }));
    api.assignChangeAssessors.mockResolvedValue(change({ status: 'impact_assessment', impactAssessments: assessments }));
    renderPage(['change_control:view', 'change_control:review']);
    await user.selectOptions(await screen.findByLabelText('Assessor for Production'), 'assessor-2');
    await user.click(screen.getByRole('button', { name: 'Save assessors' }));
    await waitFor(() => expect(api.assignChangeAssessors).toHaveBeenCalledWith('cr-1', [{ assessmentId: 'a-prod', assessorUserId: 'assessor-2' }]));
  });

  it('CHG-2 / Iron Rule 4: the assigned assessor signs their function with notes ("Reviewed by"); others cannot', async () => {
    const user = userEvent.setup();
    api.fetchChangeRequest.mockResolvedValue(change({ status: 'impact_assessment', impactAssessments: assessments }));
    api.recordChangeImpact.mockResolvedValue(change({ status: 'impact_assessment', impactAssessments: assessments }));
    renderPage(['change_control:view']);
    // Only one row is assigned to user-1.
    expect(await screen.findAllByRole('button', { name: 'Sign assessment' })).toHaveLength(1);
    expect(screen.queryByLabelText('Assessor for Production')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Sign assessment' }));
    expect(screen.getByRole('button', { name: 'Continue to sign' })).toBeDisabled();
    await user.selectOptions(screen.getByLabelText(/^Impacted/), 'no');
    await user.type(screen.getByLabelText(/^Assessment notes/), 'No QA impact.');
    await sign(user);
    await waitFor(() => expect(api.recordChangeImpact).toHaveBeenCalledWith('cr-1', 'a-qa', 'tok-1', false, 'No QA impact.'));
  });

  it('CHG-3: a rejected request shows the rejection comment and the initiator can revise it', async () => {
    const user = userEvent.setup();
    api.fetchChangeRequest.mockResolvedValue(change({ status: 'rejected', initiatorUserId: 'user-1', rejectionComment: 'Classify as major.' }));
    api.reviseChangeRequest.mockResolvedValue(change());
    renderPage([]);
    expect(await screen.findByText('Rejected: Classify as major.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Revise' }));
    await waitFor(() => expect(api.reviseChangeRequest).toHaveBeenCalledWith('cr-1'));
  });

  it('CHG-4: the task owner completes a task once evidence is attached and a note is written', async () => {
    const user = userEvent.setup();
    api.fetchChangeRequest.mockResolvedValue(
      change({
        status: 'implementation',
        tasks: [
          {
            id: 't-1',
            description: 'Install housing',
            ownerUserId: 'user-1',
            ownerName: 'Test User',
            dueDate: '2027-01-20T00:00:00.000Z',
            status: 'open',
            evidenceFileName: 'leak-test.pdf',
            evidenceContentType: 'application/pdf',
            completionNote: null,
            completedAt: null,
            completedByName: null,
            isOverdue: false,
          },
        ],
      }),
    );
    api.completeChangeTask.mockResolvedValue(change({ status: 'implementation' }));
    renderPage([]);
    const complete = await screen.findByRole('button', { name: 'Complete task' });
    expect(complete).toBeDisabled();
    await user.type(screen.getByLabelText('Completion note for Install housing'), 'Installed; leak test passed.');
    await user.click(complete);
    await waitFor(() => expect(api.completeChangeTask).toHaveBeenCalledWith('cr-1', 't-1', 'Installed; leak test passed.'));
  });

  it('CHG-5 / CHG-8: QA verifies and closes with an e-signature ("Verified by"); requalification status is shown', async () => {
    const user = userEvent.setup();
    api.fetchChangeRequest.mockResolvedValue(change({ status: 'pending_closure_verification', approvedAt: '2026-12-02T05:00:00.000Z' }));
    api.verifyChangeClosure.mockResolvedValue(change({ status: 'closed' }));
    renderPage(['change_control:view', 'change_control:approve']);
    expect(await screen.findByText('requalification pending')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Verify and close' }));
    await user.type(screen.getByLabelText('Verification comment'), 'Verified.');
    await sign(user);
    await waitFor(() => expect(api.verifyChangeClosure).toHaveBeenCalledWith('cr-1', 'tok-1', 'Verified.'));
  });

  it('CHG-5 / PLT-1: without change_control:approve there is no closure action', async () => {
    api.fetchChangeRequest.mockResolvedValue(change({ status: 'pending_closure_verification' }));
    renderPage(['change_control:view', 'change_control:edit']);
    await screen.findByText('Replace dryer housing');
    expect(screen.queryByRole('button', { name: 'Verify and close' })).not.toBeInTheDocument();
  });

  it('CHG-5 / PLT-3: the change request can be downloaded as a PDF record with its signature manifest', async () => {
    const user = userEvent.setup();
    api.fetchChangeRequest.mockResolvedValue(change({ status: 'closed' }));
    renderPage(['change_control:view']);
    await user.click(await screen.findByRole('button', { name: 'Download PDF' }));
    expect(api.downloadChangeRequestRecordPdf).toHaveBeenCalledWith('cr-1', 'CC-2026-0001');
  });
});
