import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signFakeAccessTokenForTest } from '../../../lib/jwt.test-helpers';
import { AuthProvider } from '../../auth/context/auth-context';
import { DeviationCreatePage } from './deviation-create-page';

const { createDeviation, fetchQualityLookups, searchDocumentVersions } = vi.hoisted(() => ({
  createDeviation: vi.fn(),
  fetchQualityLookups: vi.fn(),
  searchDocumentVersions: vi.fn(),
}));
vi.mock('../../../lib/quality-api', () => ({ createDeviation, fetchQualityLookups, searchDocumentVersions }));

function renderAt(url: string, permissions: string[] = []) {
  localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ permissions: permissions as never }));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route path="/quality/deviations/new" element={<DeviationCreatePage />} />
            <Route path="/quality/deviations/:id" element={<p>Detail page</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

async function fillRequired(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.type(screen.getByLabelText(/Title/), 'pH meter calibration failed');
  await user.type(screen.getByLabelText(/What happened/), 'Reading drifted 8%.');
  await user.type(screen.getByLabelText(/Occurred at/), '2026-11-10T09:30');
  await user.type(screen.getByLabelText(/Discovered on/), '2026-11-10');
}

describe('DEV-1 DEV-8 DeviationCreatePage', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    fetchQualityLookups.mockResolvedValue({ departments: [{ id: 'dep-1', name: 'Production', code: 'PROD' }], users: [] });
    createDeviation.mockResolvedValue({ id: 'dev-9' });
  });

  it('DEV-1: any user reports a deviation; the occurrence time is plant time sent as UTC (Asia/Kolkata default)', async () => {
    const user = userEvent.setup();
    renderAt('/quality/deviations/new');
    await fillRequired(user);
    await user.click(screen.getByRole('button', { name: 'Report deviation' }));

    await waitFor(() => expect(createDeviation).toHaveBeenCalled());
    const payload = createDeviation.mock.calls[0][0];
    expect(payload).toMatchObject({ title: 'pH meter calibration failed', discoveredOn: '2026-11-10', saveAsDraft: false, type: 'unplanned' });
    expect(payload.occurredAt).toBe('2026-11-10T04:00:00.000Z');
    expect(await screen.findByText('Detail page')).toBeInTheDocument();
  });

  it('DEV-1: "Save as draft" keeps the report as a draft', async () => {
    const user = userEvent.setup();
    renderAt('/quality/deviations/new');
    await fillRequired(user);
    await user.click(screen.getByRole('button', { name: 'Save as draft' }));
    await waitFor(() => expect(createDeviation.mock.calls[0][0].saveAsDraft).toBe(true));
  });

  it('DEV-8: raised from a failed calibration, the equipment and calibration record are pre-filled', async () => {
    const user = userEvent.setup();
    renderAt('/quality/deviations/new?equipmentId=eq-1&calibrationRecordId=cal-1&linkLabel=EQP-0007%20%E2%80%94%20pH%20meter');
    expect(screen.getByText('EQP-0007 — pH meter')).toBeInTheDocument();
    expect(screen.getByText(/raised from a failed calibration/)).toBeInTheDocument();

    await fillRequired(user);
    await user.click(screen.getByRole('button', { name: 'Report deviation' }));
    await waitFor(() => expect(createDeviation.mock.calls[0][0]).toMatchObject({ equipmentId: 'eq-1', calibrationRecordId: 'cal-1' }));
  });

  it('DEV-1: someone who can see documents links the related document version; others are not offered the picker', async () => {
    const user = userEvent.setup();
    searchDocumentVersions.mockResolvedValue([
      { versionId: 'ver-3', documentId: 'doc-1', docNumber: 'SOP-PROD-004', title: 'Granulation', docType: 'sop', versionLabel: '3.0', state: 'effective', changeRequestId: null },
    ]);
    renderAt('/quality/deviations/new', ['documents:view']);
    await fillRequired(user);
    await user.type(screen.getByLabelText(/Related document/), 'granul');
    await user.click(await screen.findByRole('option', { name: 'SOP-PROD-004 v3.0 — Granulation' }));
    expect(screen.getByText('SOP-PROD-004 v3.0 — Granulation')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Report deviation' }));
    await waitFor(() => expect(createDeviation.mock.calls[0][0]).toMatchObject({ documentVersionId: 'ver-3' }));
  });

  it('DEV-1: without documents:view there is no document picker', async () => {
    renderAt('/quality/deviations/new');
    await screen.findByLabelText(/Title/);
    expect(screen.queryByLabelText(/Related document/)).not.toBeInTheDocument();
  });
});
