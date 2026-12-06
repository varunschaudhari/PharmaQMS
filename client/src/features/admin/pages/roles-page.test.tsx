import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RolesPage } from './roles-page';

const { fetchRoleMatrix, createRole, updateRole, fetchAuditHistory } = vi.hoisted(() => ({
  fetchRoleMatrix: vi.fn(),
  createRole: vi.fn(),
  updateRole: vi.fn(),
  fetchAuditHistory: vi.fn(),
}));

vi.mock('../../../lib/admin-api', () => ({ fetchRoleMatrix, createRole, updateRole }));
vi.mock('../../../lib/audit-api', () => ({
  fetchAuditHistory,
  downloadAuditRecordExport: vi.fn(),
  downloadAuditModuleExport: vi.fn(),
}));

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <RolesPage />
    </QueryClientProvider>,
  );
}

describe('PLT-1 PLT-8 RolesPage — permission matrix (SPEC §5.3)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchAuditHistory.mockResolvedValue({ data: [], meta: { page: 1, limit: 20, total: 0 } });
    fetchRoleMatrix.mockResolvedValue([
      { id: 'role-op', name: 'Operator', permissions: ['equipment:view'], userCount: 4 },
      { id: 'role-qa', name: 'QA Head', permissions: ['documents:approve'], userCount: 1 },
    ]);
  });

  it('PLT-8: shows each role with its user count and the module × action matrix for the selected role', async () => {
    renderPage();

    expect(await screen.findByText('4 users')).toBeInTheDocument();
    expect(screen.getByLabelText('Equipment: View')).toBeChecked();
    expect(screen.getByLabelText('Equipment: Create')).not.toBeChecked();

    await userEvent.setup().click(screen.getByRole('button', { name: /QA Head/ }));
    expect(screen.getByLabelText('Documents: Approve')).toBeChecked();
    expect(screen.getByLabelText('Equipment: View')).not.toBeChecked();
  });

  it('PLT-1 / SPEC §5.1: saving a permission change asks for a reason and sends the full new permission set', async () => {
    const user = userEvent.setup();
    updateRole.mockResolvedValue({ id: 'role-op', name: 'Operator', permissions: ['equipment:create', 'equipment:view'], userCount: 4 });
    renderPage();

    const save = await screen.findByRole('button', { name: 'Save permissions' });
    expect(save).toBeDisabled();

    await user.click(screen.getByLabelText('Equipment: Create'));
    await user.click(save);
    expect(updateRole).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText(/Reason for change/), 'Operators register new equipment.');
    await user.click(screen.getAllByRole('button', { name: 'Save permissions' }).at(-1)!);

    await waitFor(() =>
      expect(updateRole).toHaveBeenCalledWith('role-op', {
        permissions: ['equipment:view', 'equipment:create'],
        reason: 'Operators register new equipment.',
      }),
    );
  });

  it('PLT-8: a new role can be created by name (starting with no permissions)', async () => {
    const user = userEvent.setup();
    createRole.mockResolvedValue({ id: 'role-new', name: 'QC Analyst', permissions: [], userCount: 0 });
    renderPage();

    await user.type(await screen.findByLabelText('New role name'), 'QC Analyst');
    await user.click(screen.getByRole('button', { name: 'Add' }));

    await waitFor(() => expect(createRole).toHaveBeenCalledWith({ name: 'QC Analyst', permissions: [] }));
  });

  it('PLT-1 / PLT-8: flags modules that only role administrators hold (e.g. modules added by a release)', async () => {
    fetchRoleMatrix.mockResolvedValue([
      { id: 'role-admin', name: 'Tenant Admin', permissions: ['admin:edit', 'deviations:view', 'capa:view'], userCount: 1 },
      {
        id: 'role-qa',
        name: 'QA Head',
        permissions: ['documents:view', 'training:view', 'equipment:view', 'rooms:view', 'materials:view', 'deviations:approve'],
        userCount: 1,
      },
    ]);
    renderPage();
    const notice = await screen.findByRole('status');
    expect(notice).toHaveTextContent('No role other than administrators has access to CAPA, Change control.');
  });

  it('PLT-1: no notice once every module is granted to some non-admin role', async () => {
    fetchRoleMatrix.mockResolvedValue([
      {
        id: 'role-qa',
        name: 'QA Head',
        permissions: ['documents:view', 'training:view', 'equipment:view', 'rooms:view', 'materials:view', 'deviations:view', 'capa:view', 'change_control:view'],
        userCount: 1,
      },
    ]);
    renderPage();
    await screen.findByText('1 user');
    expect(screen.queryByText(/No role other than administrators/)).not.toBeInTheDocument();
  });
});
