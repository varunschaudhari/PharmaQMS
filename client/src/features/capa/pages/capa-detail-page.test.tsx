import type { CapaActionData, CapaData } from '@pharmaqms/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signFakeAccessTokenForTest } from '../../../lib/jwt.test-helpers';
import { AuthProvider } from '../../auth/context/auth-context';
import { CapaDetailPage } from './capa-detail-page';

const api = vi.hoisted(() => ({
  fetchCapa: vi.fn(),
  fetchQualityLookups: vi.fn(),
  addCapaAction: vi.fn(),
  cancelCapa: vi.fn(),
  completeCapaAction: vi.fn(),
  downloadCapaEvidence: vi.fn(),
  extendCapaDueDate: vi.fn(),
  recordCapaEffectiveness: vi.fn(),
  removeCapaAction: vi.fn(),
  submitCapaPlan: vi.fn(),
  updateCapaDraft: vi.fn(),
  uploadCapaEvidence: vi.fn(),
}));
vi.mock('../../../lib/quality-api', () => api);

const { challengeSignature, fetchSignatures } = vi.hoisted(() => ({ challengeSignature: vi.fn(), fetchSignatures: vi.fn() }));
vi.mock('../../../lib/esign-api', () => ({ challengeSignature, fetchSignatures }));

const { fetchAuditHistory } = vi.hoisted(() => ({ fetchAuditHistory: vi.fn() }));
vi.mock('../../../lib/audit-api', () => ({ fetchAuditHistory }));

function action(overrides: Partial<Record<keyof CapaActionData, unknown>> = {}): CapaActionData {
  return {
    id: 'act-1',
    type: 'corrective',
    description: 'Enable setpoint lock in HMI',
    ownerUserId: 'user-1',
    ownerName: 'Test User',
    dueDate: '2026-12-15T00:00:00.000Z',
    status: 'open',
    evidenceFileName: null,
    evidenceContentType: null,
    completionNote: null,
    completedAt: null,
    completedByName: null,
    isOverdue: false,
    ...overrides,
  } as unknown as CapaActionData;
}

function capa(overrides: Partial<Record<keyof CapaData, unknown>> = {}): CapaData {
  return {
    id: 'capa-1',
    tenantId: 't1',
    capaNumber: 'CAPA-2026-0001',
    title: 'Lock granulator setpoints',
    source: 'deviation',
    problemStatement: 'Setpoints could be changed mid-batch.',
    deviationIds: ['dev-1'],
    deviationNumbers: ['DEV-2026-0001'],
    ownerUserId: 'owner-9',
    ownerName: 'Oscar Owner',
    departmentId: null,
    targetDate: '2027-01-31T00:00:00.000Z',
    status: 'in_progress',
    actions: [action()],
    effectivenessCriteria: 'No excursions in 10 batches.',
    effectivenessCheckDate: '2027-03-01T00:00:00.000Z',
    effectivenessOutcome: null,
    effectivenessJustification: null,
    effectivenessCheckedByName: null,
    effectivenessCheckedAt: null,
    predecessorCapaId: null,
    followUpCapaId: null,
    closedAt: null,
    isOverdue: false,
    createdAt: '2026-11-10T00:00:00.000Z',
    ...overrides,
  } as unknown as CapaData;
}

function renderPage(permissions: string[]) {
  localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ permissions: permissions as never }));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/quality/capa/capa-1']}>
          <Routes>
            <Route path="/quality/capa/:id" element={<CapaDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

async function signWithPassword(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'Continue to sign' }));
  await user.type(screen.getByLabelText('Password'), 'Correct1!');
  await user.click(screen.getByRole('button', { name: /^sign$/i }));
}

describe('CAPA-2 CAPA-3 CAPA-4 CapaDetailPage', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    fetchAuditHistory.mockResolvedValue({ data: [], meta: { page: 1, limit: 20, total: 0 } });
    fetchSignatures.mockResolvedValue([]);
    api.fetchQualityLookups.mockResolvedValue({ departments: [], users: [] });
    challengeSignature.mockResolvedValue({ signingToken: 'tok-1', expiresAt: '2026-11-13T00:02:00.000Z' });
  });

  it('CAPA-2: the action owner cannot sign completion until evidence is attached', async () => {
    api.fetchCapa.mockResolvedValue(capa());
    renderPage([]);
    expect(await screen.findByRole('button', { name: 'Sign completion' })).toBeDisabled();
    expect(screen.getByText('Attach evidence')).toBeInTheDocument();
  });

  it('CAPA-2: with evidence attached, the owner signs completion with a note ("Action completed by")', async () => {
    const user = userEvent.setup();
    api.fetchCapa.mockResolvedValue(capa({ actions: [action({ evidenceFileName: 'hmi-lock.pdf' })] }));
    api.completeCapaAction.mockResolvedValue(capa({ status: 'pending_effectiveness_check' }));

    renderPage([]);
    await user.click(await screen.findByRole('button', { name: 'Sign completion' }));
    expect(screen.getByRole('button', { name: 'Continue to sign' })).toBeDisabled();
    await user.type(screen.getByLabelText('Completion note'), 'Lock enabled and verified.');
    await signWithPassword(user);

    await waitFor(() => expect(api.completeCapaAction).toHaveBeenCalledWith('capa-1', 'act-1', 'tok-1', 'Lock enabled and verified.'));
  });

  it('CAPA-2: someone who is not the action owner gets no completion controls', async () => {
    api.fetchCapa.mockResolvedValue(capa({ actions: [action({ ownerUserId: 'other-user', evidenceFileName: 'x.pdf' })] }));
    renderPage(['capa:view', 'capa:edit']);
    await screen.findByText('Enable setpoint lock in HMI');
    expect(screen.queryByRole('button', { name: 'Sign completion' })).not.toBeInTheDocument();
  });

  it('CAPA-3: a draft plan can be submitted for approval by a CAPA editor', async () => {
    const user = userEvent.setup();
    api.fetchCapa.mockResolvedValue(capa({ status: 'draft' }));
    api.submitCapaPlan.mockResolvedValue(capa({ status: 'pending_plan_approval' }));
    renderPage(['capa:view', 'capa:edit']);
    await user.click(await screen.findByRole('button', { name: 'Submit plan for approval' }));
    await waitFor(() => expect(api.submitCapaPlan).toHaveBeenCalledWith('capa-1'));
  });

  it('CAPA-4: QA records "not effective" with a justification and an e-signature ("Verified by")', async () => {
    const user = userEvent.setup();
    api.fetchCapa.mockResolvedValue(capa({ status: 'pending_effectiveness_check', actions: [action({ status: 'completed' })] }));
    api.recordCapaEffectiveness.mockResolvedValue(capa({ status: 'closed_not_effective', followUpCapaId: 'capa-2' }));

    renderPage(['capa:view', 'capa:approve']);
    await user.click(await screen.findByRole('button', { name: 'Record effectiveness' }));
    await user.selectOptions(screen.getByLabelText('Outcome'), 'not_effective');
    await user.type(screen.getByLabelText('Justification'), 'Excursions recurred.');
    await signWithPassword(user);

    await waitFor(() => expect(api.recordCapaEffectiveness).toHaveBeenCalledWith('capa-1', 'tok-1', 'not_effective', 'Excursions recurred.'));
  });

  it('CAPA-4 / PLT-1: without capa:approve there is no effectiveness action', async () => {
    api.fetchCapa.mockResolvedValue(capa({ status: 'pending_effectiveness_check', actions: [action({ status: 'completed' })] }));
    renderPage(['capa:view', 'capa:edit']);
    await screen.findByText('Lock granulator setpoints');
    expect(screen.queryByRole('button', { name: 'Record effectiveness' })).not.toBeInTheDocument();
  });
});
