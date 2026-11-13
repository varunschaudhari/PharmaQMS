import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signFakeAccessTokenForTest } from '../../../lib/jwt.test-helpers';
import { AuthProvider } from '../../auth/context/auth-context';
import { DeviationsListPage } from './deviations-list-page';

const api = vi.hoisted(() => ({
  fetchDeviations: vi.fn(),
  fetchAssignedDeviations: vi.fn(),
  fetchDeviationTrend: vi.fn(),
  exportDeviations: vi.fn(),
}));
vi.mock('../../../lib/quality-api', () => api);

const row = {
  id: 'dev-1',
  deviationNumber: 'DEV-2026-0001',
  title: 'Granulator excursion',
  classification: 'major',
  status: 'under_investigation',
  occurredAt: '2026-11-10T04:00:00.000Z',
  dueDate: '2026-11-11T00:00:00.000Z',
  isOverdue: true,
};

function renderPage(permissions: string[]) {
  localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ permissions: permissions as never }));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <DeviationsListPage />
        </MemoryRouter>
      </QueryClientProvider>
    </AuthProvider>,
  );
}

describe('DEV-9 DeviationsListPage', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    api.fetchDeviations.mockResolvedValue({ data: [row], meta: { page: 1, limit: 50, total: 1 } });
    api.fetchAssignedDeviations.mockResolvedValue([row]);
    api.fetchDeviationTrend.mockResolvedValue({ total: 1, byClassification: { major: 1 }, byStatus: {}, byRootCauseCategory: {}, byDepartment: [], byMonth: [] });
    api.exportDeviations.mockResolvedValue(undefined);
  });

  it('DEV-9: the register shows overdue deviations, filters by class and exports CSV with the same filters', async () => {
    const user = userEvent.setup();
    renderPage(['deviations:view']);
    expect(await screen.findByRole('link', { name: 'DEV-2026-0001' })).toHaveAttribute('href', '/quality/deviations/dev-1');
    expect(screen.getByText(/\(overdue\)/)).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Classification'), 'major');
    await waitFor(() => expect(api.fetchDeviations).toHaveBeenLastCalledWith({ classification: 'major' }));
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(api.exportDeviations).toHaveBeenCalledWith({ classification: 'major' }, 'csv');
  });

  it('DEV-1 / PLT-1: without deviations:view a user sees only their own reports and investigations, no register', async () => {
    renderPage([]);
    expect(await screen.findByText('Deviations you reported or are investigating.')).toBeInTheDocument();
    expect(api.fetchDeviations).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Export CSV' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Report deviation' })).toBeInTheDocument();
  });
});
