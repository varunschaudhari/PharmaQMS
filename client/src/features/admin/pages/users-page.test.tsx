import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signFakeAccessTokenForTest } from '../../../lib/jwt.test-helpers';
import { AuthProvider } from '../../auth/context/auth-context';
import { UsersPage } from './users-page';

const { fetchUsers, fetchRoles, fetchDepartments, createUser, updateUser, resetSigningPin, resetUserPassword } = vi.hoisted(() => ({
  resetSigningPin: vi.fn(),
  resetUserPassword: vi.fn(),
  fetchUsers: vi.fn(),
  fetchRoles: vi.fn(),
  fetchDepartments: vi.fn(),
  createUser: vi.fn(),
  updateUser: vi.fn(),
}));

vi.mock('../../../lib/admin-api', () => ({
  fetchUsers,
  fetchRoles,
  fetchDepartments,
  createUser,
  updateUser,
  resetSigningPin,
  resetUserPassword,
}));

function renderWithQueryClient() {
  // The signed-in administrator (never offered a password reset of their own account).
  localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ sub: 'admin-1', permissions: ['admin:view', 'admin:edit'] }));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthProvider>
      <QueryClientProvider client={queryClient}>
        <UsersPage />
      </QueryClientProvider>
    </AuthProvider>,
  );
}

function baseUser() {
  return {
    id: 'user-1',
    tenantId: 'tenant-1',
    email: 'olive@example.com',
    fullName: 'Olive Operator',
    roleId: 'role-1',
    departmentId: null,
    isActive: true,
    isPlatformAdmin: false,
    whatsappPhoneNumber: null,
    whatsappOptIn: false,
  };
}

describe('PLT-6-WA UsersPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('PLT-6-WA / SPEC §5.1: editing the WhatsApp number (on blur) and toggling opt-in both call updateUser with the audited fields and a mandatory reason', async () => {
    const user = userEvent.setup();
    fetchUsers.mockResolvedValue({ data: [baseUser()], meta: { page: 1, limit: 50, total: 1 } });
    fetchRoles.mockResolvedValue([{ id: 'role-1', name: 'Operator' }]);
    fetchDepartments.mockResolvedValue([]);
    updateUser.mockResolvedValue({ ...baseUser(), whatsappPhoneNumber: '+919876543210' });

    renderWithQueryClient();

    await waitFor(() => expect(screen.getByText('Olive Operator')).toBeInTheDocument());

    const phoneInput = screen.getByLabelText('WhatsApp number for Olive Operator');
    await user.type(phoneInput, '+919876543210');
    await user.tab(); // blur

    // Nothing is saved until a reason is given.
    expect(updateUser).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.type(screen.getByLabelText(/Reason for change/), 'Operator gave a new number.');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(updateUser).toHaveBeenCalledWith('user-1', { whatsappPhoneNumber: '+919876543210', reason: 'Operator gave a new number.' }),
    );

    await user.click(screen.getByLabelText('WhatsApp opt-in for Olive Operator'));
    await user.type(screen.getByLabelText(/Reason for change/), 'Operator consented.');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(updateUser).toHaveBeenCalledWith('user-1', { whatsappOptIn: true, reason: 'Operator consented.' }));
  });

  it('PLT-3 / SPEC §5.1: an admin resets a user\'s signing PIN with a reason', async () => {
    const user = userEvent.setup();
    fetchUsers.mockResolvedValue({ data: [{ ...baseUser(), hasSigningPin: true }], meta: { page: 1, limit: 50, total: 1 } });
    fetchRoles.mockResolvedValue([]);
    fetchDepartments.mockResolvedValue([]);
    resetSigningPin.mockResolvedValue({ ...baseUser(), hasSigningPin: false });

    renderWithQueryClient();

    await user.click(await screen.findByRole('button', { name: 'Reset PIN' }));
    await user.type(screen.getByLabelText(/Reason for change/), 'User forgot the PIN.');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(resetSigningPin).toHaveBeenCalledWith('user-1', 'User forgot the PIN.'));
  });

  it('PLT-8 / SPEC §5.1: deactivating a user asks for a reason and cancelling changes nothing', async () => {
    const user = userEvent.setup();
    fetchUsers.mockResolvedValue({ data: [baseUser()], meta: { page: 1, limit: 50, total: 1 } });
    fetchRoles.mockResolvedValue([]);
    fetchDepartments.mockResolvedValue([]);

    renderWithQueryClient();

    await user.click(await screen.findByRole('button', { name: 'Deactivate' }));
    expect(screen.getByRole('dialog', { name: 'Deactivate Olive Operator' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(updateUser).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('PLT-6-WA: an unchanged phone number on blur does not call updateUser', async () => {
    const user = userEvent.setup();
    fetchUsers.mockResolvedValue({
      data: [{ ...baseUser(), whatsappPhoneNumber: '+919876543210' }],
      meta: { page: 1, limit: 50, total: 1 },
    });
    fetchRoles.mockResolvedValue([{ id: 'role-1', name: 'Operator' }]);
    fetchDepartments.mockResolvedValue([]);

    renderWithQueryClient();

    await waitFor(() => expect(screen.getByText('Olive Operator')).toBeInTheDocument());
    const phoneInput = screen.getByLabelText('WhatsApp number for Olive Operator');
    await user.click(phoneInput);
    await user.tab();

    expect(updateUser).not.toHaveBeenCalled();
  });

  it('PLT-1 / SPEC §5.1: an admin sets a temporary password for another user, with a reason; never for their own account', async () => {
    const user = userEvent.setup();
    fetchUsers.mockResolvedValue({ data: [baseUser(), { ...baseUser(), id: 'admin-1', email: 'admin@example.com', fullName: 'Ada Admin' }], meta: { page: 1, limit: 20, total: 2 } });
    resetUserPassword.mockResolvedValue(baseUser());
    renderWithQueryClient();

    await waitFor(() => expect(screen.getByText('Olive Operator')).toBeInTheDocument());
    // One reset button: for Olive, not for the signed-in admin.
    expect(screen.getAllByRole('button', { name: 'Reset password' })).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Reset password' }));
    expect(screen.getByText('Reset password — Olive Operator')).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Reason for change/), 'Forgot password (ticket 42).');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.type(within(screen.getByRole('dialog')).getByLabelText('Temporary password'), 'Temp0rary!');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(resetUserPassword).toHaveBeenCalledWith('user-1', 'Temp0rary!', 'Forgot password (ticket 42).'));
  });
});
