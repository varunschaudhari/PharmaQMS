import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DepartmentsPage } from './departments-page';

const { fetchDepartments, createDepartment, updateDepartment, fetchAllUsers } = vi.hoisted(() => ({
  fetchDepartments: vi.fn(),
  createDepartment: vi.fn(),
  updateDepartment: vi.fn(),
  fetchAllUsers: vi.fn().mockResolvedValue([]),
}));

vi.mock('../../../lib/admin-api', () => ({
  fetchDepartments,
  createDepartment,
  updateDepartment,
  fetchAllUsers,
}));

function renderWithQueryClient() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <DepartmentsPage />
    </QueryClientProvider>,
  );
}

describe('PLT-8 DepartmentsPage', () => {
  it('PLT-8: lists departments and creates a new one', async () => {
    const user = userEvent.setup();
    fetchDepartments.mockResolvedValue([{ id: 'dept-1', tenantId: 'tenant-1', name: 'Quality Assurance', code: 'QA', isActive: true }]);
    createDepartment.mockResolvedValue({ id: 'dept-2', tenantId: 'tenant-1', name: 'Production', code: 'PROD', isActive: true });

    renderWithQueryClient();

    await waitFor(() => expect(screen.getByText('Quality Assurance')).toBeInTheDocument());

    await user.type(screen.getByLabelText('Name'), 'Production');
    await user.type(screen.getByLabelText('Code'), 'PROD');
    await user.click(screen.getByRole('button', { name: /add department/i }));

    // TanStack Query's mutationFn is invoked as (variables, context) — match the variables and
    // accept whatever internal context object TanStack passes as the second argument.
    await waitFor(() =>
      expect(createDepartment).toHaveBeenCalledWith({ name: 'Production', code: 'PROD' }, expect.anything()),
    );
  });

  it('PLT-8 / TRN-6: an admin picks an active user as department head, or deactivates a department, giving a reason each time', async () => {
    const user = userEvent.setup();
    fetchDepartments.mockResolvedValue([{ id: 'dept-1', tenantId: 'tenant-1', name: 'Production', code: 'PROD', headUserId: null, isActive: true }]);
    fetchAllUsers.mockResolvedValue([
      { id: 'u-1', fullName: 'Prakash Hegde', isActive: true },
      { id: 'u-2', fullName: 'Former Head', isActive: false },
    ]);
    updateDepartment.mockResolvedValue({});
    renderWithQueryClient();

    const picker = await screen.findByLabelText('Head of Production');
    await waitFor(() => expect(screen.getByRole('option', { name: 'Prakash Hegde' })).toBeInTheDocument());
    // Inactive users are not offered.
    expect(screen.queryByRole('option', { name: 'Former Head' })).not.toBeInTheDocument();

    await user.selectOptions(picker, 'u-1');
    expect(screen.getByText('Make Prakash Hegde head of Production')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Reason for change/), 'New production head from 1 Dec.');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(updateDepartment).toHaveBeenCalledWith('dept-1', { headUserId: 'u-1', reason: 'New production head from 1 Dec.' }));

    await user.click(screen.getByRole('button', { name: 'Deactivate' }));
    await user.type(screen.getByLabelText(/Reason for change/), 'Merged into QC.');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(updateDepartment).toHaveBeenCalledWith('dept-1', { isActive: false, reason: 'Merged into QC.' }));
  });
});
