import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signFakeAccessTokenForTest } from '../../../lib/jwt.test-helpers';
import { AuthProvider } from '../../auth/context/auth-context';
import { ChangeRequestCreatePage } from './change-request-create-page';
import { ChangeRequestsListPage } from './change-requests-list-page';

const api = vi.hoisted(() => ({
  createChangeRequest: vi.fn(),
  searchQualityEntities: vi.fn(),
  searchDocumentVersions: vi.fn(),
  fetchChangeRequests: vi.fn(),
  fetchAssignedChangeRequests: vi.fn(),
  fetchChangeAgeing: vi.fn(),
  exportChangeRequests: vi.fn(),
}));
vi.mock('../../../lib/quality-api', () => api);

function renderAt(path: string, permissions: string[]) {
  localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ permissions: permissions as never }));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/quality/change-control" element={<ChangeRequestsListPage />} />
            <Route path="/quality/change-control/new" element={<ChangeRequestCreatePage />} />
            <Route path="/quality/change-control/:id" element={<p>Detail page</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

describe('CHG-1 CHG-8 CHG-9 change control register and raising a change', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    api.createChangeRequest.mockResolvedValue({ id: 'cr-9' });
    api.searchQualityEntities.mockResolvedValue([{ entityType: 'Equipment', entityId: 'eq-1', entityCode: 'EQP-0009', entityName: 'Fluid bed dryer' }]);
    api.fetchChangeRequests.mockResolvedValue({
      data: [{ id: 'cr-1', changeNumber: 'CC-2026-0001', title: 'Replace dryer housing', changeType: 'equipment', riskClassification: 'major', status: 'implementation', createdAt: '2026-12-01T05:00:00.000Z' }],
      meta: { page: 1, limit: 50, total: 1 },
    });
    api.fetchChangeAgeing.mockResolvedValue({ total: 1, open: 1, closed: 0, byStatus: {}, ageing: [{ bucket: '>90', count: 0 }] });
    api.fetchAssignedChangeRequests.mockResolvedValue([]);
    api.exportChangeRequests.mockResolvedValue(undefined);
  });

  it('CHG-1 / CHG-8: an initiator raises a change linking equipment that needs requalification', async () => {
    const user = userEvent.setup();
    renderAt('/quality/change-control/new', ['change_control:create']);
    await user.type(screen.getByLabelText(/^Title/), 'Replace dryer housing');
    await user.type(screen.getByLabelText(/Description of the change/), 'New housing model.');
    await user.type(screen.getByLabelText(/Justification/), 'Old model discontinued.');
    await user.selectOptions(screen.getByLabelText(/Change type/), 'equipment');
    await user.type(screen.getByLabelText(/Proposed implementation/), '2027-01-15');
    await user.click(screen.getByLabelText('Requalification required before closure'));
    await user.type(screen.getByLabelText('Search equipment'), 'dryer');
    await user.click(await screen.findByRole('option', { name: 'EQP-0009 — Fluid bed dryer' }));
    expect(screen.getByText('requalification required')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Create draft change request' }));
    await waitFor(() =>
      expect(api.createChangeRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Replace dryer housing',
          changeType: 'equipment',
          proposedImplementationDate: '2027-01-15',
          links: [{ entityType: 'Equipment', entityId: 'eq-1', requalificationRequired: true }],
        }),
      ),
    );
    expect(await screen.findByText('Detail page')).toBeInTheDocument();
  });

  it('CHG-9: the register shows ageing, filters and exports with the same filters', async () => {
    const user = userEvent.setup();
    renderAt('/quality/change-control', ['change_control:view', 'change_control:create']);
    expect(await screen.findByRole('link', { name: 'CC-2026-0001' })).toHaveAttribute('href', '/quality/change-control/cr-1');
    expect(screen.getByRole('link', { name: 'Raise change' })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Risk'), 'major');
    await waitFor(() => expect(api.fetchChangeRequests).toHaveBeenLastCalledWith({ risk: 'major' }));
    await user.click(screen.getByRole('button', { name: 'Export PDF' }));
    expect(api.exportChangeRequests).toHaveBeenCalledWith({ risk: 'major' }, 'pdf');
  });

  it('CHG-9 / PLT-1: without change_control:view a user sees only their own change requests', async () => {
    renderAt('/quality/change-control', []);
    expect(await screen.findByText('Change requests you raised, assess or hold a task on.')).toBeInTheDocument();
    expect(api.fetchChangeRequests).not.toHaveBeenCalled();
    expect(screen.queryByRole('link', { name: 'Raise change' })).not.toBeInTheDocument();
  });
});
