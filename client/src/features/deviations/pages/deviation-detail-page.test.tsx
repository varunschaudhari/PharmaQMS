import type { DeviationData } from '@pharmaqms/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signFakeAccessTokenForTest } from '../../../lib/jwt.test-helpers';
import { AuthProvider } from '../../auth/context/auth-context';
import { DeviationDetailPage } from './deviation-detail-page';

const api = vi.hoisted(() => ({
  fetchDeviation: vi.fn(),
  fetchQualityLookups: vi.fn(),
  fetchCapas: vi.fn(),
  triageDeviation: vi.fn(),
  updateDeviationInvestigation: vi.fn(),
  submitDeviationForClosure: vi.fn(),
  addDeviationAddendum: vi.fn(),
  logDeviation: vi.fn(),
  cancelDeviation: vi.fn(),
  extendDeviationDueDate: vi.fn(),
  linkDeviationCapa: vi.fn(),
  uploadDeviationAttachment: vi.fn(),
  downloadDeviationAttachment: vi.fn(),
  downloadDeviationRecordPdf: vi.fn(),
}));
vi.mock('../../../lib/quality-api', () => api);

const { challengeSignature, fetchSignatures } = vi.hoisted(() => ({ challengeSignature: vi.fn(), fetchSignatures: vi.fn() }));
vi.mock('../../../lib/esign-api', () => ({ challengeSignature, fetchSignatures }));

const { fetchAuditHistory } = vi.hoisted(() => ({ fetchAuditHistory: vi.fn() }));
vi.mock('../../../lib/audit-api', () => ({ fetchAuditHistory }));

function deviation(overrides: Partial<Record<keyof DeviationData, unknown>> = {}): DeviationData {
  return {
    id: 'dev-1',
    tenantId: 't1',
    deviationNumber: 'DEV-2026-0001',
    title: 'Granulator temperature excursion',
    description: 'Inlet air exceeded 65 °C.',
    type: 'unplanned',
    status: 'logged',
    occurredAt: '2026-11-10T04:00:00.000Z',
    discoveredOn: '2026-11-10T00:00:00.000Z',
    departmentId: null,
    productBatchRef: 'B-104',
    reportedByUserId: 'operator-1',
    reportedByName: 'Omkar Operator',
    links: [{ entityType: 'Equipment', entityId: 'eq-1', entityCode: 'EQP-0007', entityName: 'RMG' }],
    documentVersionId: null,
    calibrationRecordId: null,
    classification: null,
    immediateAction: null,
    initialImpactAssessment: null,
    investigatorUserId: null,
    investigatorName: null,
    dueDate: null,
    triagedAt: null,
    rootCauseMethod: null,
    rootCauseAnalysis: null,
    rootCauseCategory: null,
    productImpactAssessment: null,
    attachments: [],
    capaLinks: [],
    addenda: [],
    closedAt: null,
    isOverdue: false,
    createdAt: '2026-11-10T05:00:00.000Z',
    ...overrides,
  } as unknown as DeviationData;
}

const triaged = {
  status: 'under_investigation',
  classification: 'major',
  immediateAction: 'Batch on hold.',
  initialImpactAssessment: 'Moisture risk.',
  investigatorUserId: 'user-1',
  investigatorName: 'Test User',
  dueDate: '2026-12-10T00:00:00.000Z',
  triagedAt: '2026-11-11T05:00:00.000Z',
} as Partial<Record<keyof DeviationData, unknown>>;

function renderPage(permissions: string[]) {
  localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ permissions: permissions as never }));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/quality/deviations/dev-1']}>
          <Routes>
            <Route path="/quality/deviations/:id" element={<DeviationDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

describe('DEV-3 DEV-4 DEV-5 DEV-6 DeviationDetailPage', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    fetchAuditHistory.mockResolvedValue({ data: [], meta: { page: 1, limit: 20, total: 0 } });
    fetchSignatures.mockResolvedValue([]);
    api.fetchQualityLookups.mockResolvedValue({ departments: [], users: [{ id: 'inv-1', fullName: 'Ira Investigator' }] });
    api.fetchCapas.mockResolvedValue({ data: [], meta: { page: 1, limit: 100, total: 0 } });
  });

  it('DEV-3: QA triages a logged deviation — fields first, then a fresh e-signature', async () => {
    const user = userEvent.setup();
    api.fetchDeviation.mockResolvedValue(deviation());
    api.triageDeviation.mockResolvedValue(deviation(triaged));
    challengeSignature.mockResolvedValue({ signingToken: 'tok-1', expiresAt: '2026-11-13T00:02:00.000Z' });

    renderPage(['deviations:view', 'deviations:approve']);
    await user.click(await screen.findByRole('button', { name: 'Triage' }));

    expect(screen.getByRole('button', { name: 'Continue to sign' })).toBeDisabled();
    await user.selectOptions(screen.getByLabelText(/Classification/), 'major');
    await user.type(screen.getByLabelText(/Immediate action/), 'Batch on hold.');
    await user.type(screen.getByLabelText(/Initial impact assessment/), 'Moisture risk.');
    await user.selectOptions(screen.getByLabelText(/Investigator/), 'inv-1');
    await user.click(screen.getByRole('button', { name: 'Continue to sign' }));
    await user.type(screen.getByLabelText('Password'), 'Correct1!');
    await user.click(screen.getByRole('button', { name: /^sign$/i }));

    await waitFor(() =>
      expect(api.triageDeviation).toHaveBeenCalledWith('dev-1', {
        signingToken: 'tok-1',
        classification: 'major',
        immediateAction: 'Batch on hold.',
        initialImpactAssessment: 'Moisture risk.',
        investigatorUserId: 'inv-1',
      }),
    );
  });

  it('DEV-3 / PLT-1: without deviations:approve there is no triage action', async () => {
    api.fetchDeviation.mockResolvedValue(deviation());
    renderPage(['deviations:view']);
    await screen.findByText('Granulator temperature excursion');
    expect(screen.queryByRole('button', { name: 'Triage' })).not.toBeInTheDocument();
  });

  it('DEV-4 / DEV-6: the assigned investigator records the investigation and submits it for QA closure', async () => {
    const user = userEvent.setup();
    api.fetchDeviation.mockResolvedValue(deviation(triaged));
    api.updateDeviationInvestigation.mockResolvedValue(deviation(triaged));
    api.submitDeviationForClosure.mockResolvedValue(deviation({ ...triaged, status: 'pending_qa_closure' }));

    // user-1 is the investigator and holds no deviation permissions at all.
    renderPage([]);
    await user.selectOptions(await screen.findByLabelText('Root-cause method'), 'five_why');
    await user.selectOptions(screen.getByLabelText('Root-cause category'), 'equipment');
    await user.type(screen.getByLabelText('Root-cause analysis'), 'Setpoint not locked.');
    await user.type(screen.getByLabelText('Product impact assessment'), 'No impact.');
    await user.click(screen.getByRole('button', { name: 'Save investigation' }));
    await waitFor(() =>
      expect(api.updateDeviationInvestigation).toHaveBeenCalledWith('dev-1', {
        rootCauseMethod: 'five_why',
        rootCauseAnalysis: 'Setpoint not locked.',
        rootCauseCategory: 'equipment',
        productImpactAssessment: 'No impact.',
      }),
    );

    await user.click(screen.getByRole('button', { name: 'Submit for QA closure' }));
    await waitFor(() => expect(api.submitDeviationForClosure).toHaveBeenCalledWith('dev-1'));
  });

  it('DEV-6: a closed deviation is read-only — no investigation form, corrections go in as addenda', async () => {
    const user = userEvent.setup();
    const closed = deviation({ ...triaged, status: 'closed', investigatorUserId: 'someone-else', rootCauseAnalysis: 'Setpoint not locked.' });
    api.fetchDeviation.mockResolvedValue(closed);
    api.addDeviationAddendum.mockResolvedValue({ ...closed, addenda: [{ id: 'a1', text: 'Batch is B-104A.', addedByName: 'Test User', addedAt: '2026-11-12T00:00:00.000Z' }] });

    renderPage(['deviations:view', 'deviations:edit']);
    await screen.findByText('Setpoint not locked.');
    expect(screen.queryByRole('button', { name: 'Save investigation' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Submit for QA closure' })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('Addendum'), 'Batch is B-104A.');
    await user.click(screen.getByRole('button', { name: 'Add addendum' }));
    await waitFor(() => expect(api.addDeviationAddendum).toHaveBeenCalledWith('dev-1', 'Batch is B-104A.'));
  });

  it('DEV-5: linked CAPAs show their status and whether they block closure', async () => {
    api.fetchDeviation.mockResolvedValue(
      deviation({ ...triaged, capaLinks: [{ capaId: 'capa-1', capaNumber: 'CAPA-2026-0001', title: 'Lock setpoints', status: 'in_progress', requiredForClosure: true }] }),
    );
    renderPage(['deviations:view']);
    expect(await screen.findByRole('link', { name: 'CAPA-2026-0001' })).toHaveAttribute('href', '/quality/capa/capa-1');
    expect(screen.getByText('required for closure')).toBeInTheDocument();
  });

  it('DEV-6 / PLT-3: the deviation can be downloaded as a PDF record with its signature manifest', async () => {
    const user = userEvent.setup();
    api.fetchDeviation.mockResolvedValue(deviation({ ...triaged, status: 'closed' }));
    renderPage(['deviations:view']);
    await user.click(await screen.findByRole('button', { name: 'Download PDF' }));
    expect(api.downloadDeviationRecordPdf).toHaveBeenCalledWith('dev-1', 'DEV-2026-0001');
  });
});
