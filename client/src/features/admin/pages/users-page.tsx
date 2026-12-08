import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import type { UpdateUserRequest } from '@pharmaqms/shared';
import { Button } from '../../../components/ui/button';
import { ChangeReasonDialog } from '../../../components/ui/change-reason-dialog';
import { Input, Select } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { extractErrorMessage } from '../../../lib/api-error';
import { createUser, fetchDepartments, fetchRoles, fetchUsers, resetSigningPin, resetUserPassword, updateUser } from '../../../lib/admin-api';
import { useAuth } from '../../auth/context/auth-context';

export function UsersPage() {
  const queryClient = useQueryClient();
  const { data: usersResult, isLoading } = useQuery({ queryKey: ['users'], queryFn: () => fetchUsers(1, 50) });
  const { data: roles } = useQuery({ queryKey: ['roles'], queryFn: fetchRoles });
  const { data: departments } = useQuery({ queryKey: ['departments'], queryFn: fetchDepartments });

  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [roleId, setRoleId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [error, setError] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: createUser,
    onSuccess: () => {
      setEmail('');
      setFullName('');
      setPassword('');
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to create user.'),
  });

  // PLT-8 activate/deactivate + PLT-6-WA WhatsApp opt-in/number — all through the one audited
  // PATCH /admin/users/:id. SPEC.md §5.1: every change first asks for a mandatory reason.
  const updateUserMutation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: UpdateUserRequest }) => updateUser(id, payload),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['users'] }),
  });
  const [pendingChange, setPendingChange] = useState<PendingUserChange | null>(null);
  const [temporaryPassword, setTemporaryPassword] = useState('');
  const { user: currentUser } = useAuth();

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!roleId) {
      setError('Select a role.');
      return;
    }
    createMutation.mutate({ email, fullName, password, roleId, departmentId: departmentId || undefined });
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Users" />

      <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-3 rounded-lg border border-neutral-200 bg-surface p-5 shadow-card">
        <FormField label="Email" htmlFor="user-email">
          <Input id="user-email" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
        </FormField>
        <FormField label="Full name" htmlFor="user-name">
          <Input id="user-name" required value={fullName} onChange={(event) => setFullName(event.target.value)} />
        </FormField>
        <FormField label="Temporary password" htmlFor="user-password" hint="The user must change it at their first sign-in.">
          <Input id="user-password" type="password" required value={password} onChange={(event) => setPassword(event.target.value)} />
        </FormField>
        <FormField label="Role" htmlFor="user-role">
          <Select id="user-role" required value={roleId} onChange={(event) => setRoleId(event.target.value)}>
            <option value="">Select…</option>
            {(roles ?? []).map((role) => (
              <option key={role.id} value={role.id}>
                {role.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Department" htmlFor="user-department">
          <Select id="user-department" value={departmentId} onChange={(event) => setDepartmentId(event.target.value)}>
            <option value="">None</option>
            {(departments ?? []).map((department) => (
              <option key={department.id} value={department.id}>
                {department.name}
              </option>
            ))}
          </Select>
        </FormField>
        <Button type="submit" variant="primary" isLoading={createMutation.isPending}>
          Add user
        </Button>
      </form>
      {error && <p className="text-sm text-danger-600">{error}</p>}

      <Table>
        <thead>
          <tr>
            <Th>Name</Th>
            <Th>Email</Th>
            <Th>Status</Th>
            <Th>WhatsApp number</Th>
            <Th>WhatsApp opt-in</Th>
            <Th>Action</Th>
          </tr>
        </thead>
        <tbody>
          {isLoading && Array.from({ length: 3 }, (_, index) => <SkeletonRow key={index} columns={6} />)}
          {!isLoading &&
            (usersResult?.data ?? []).map((user) => (
              <Tr key={user.id}>
                <Td>{user.fullName}</Td>
                <Td>{user.email}</Td>
                <Td>{user.isActive ? 'Active' : 'Inactive'}</Td>
                <Td>
                  <Input
                    key={`${user.id}-${user.whatsappPhoneNumber ?? ''}`}
                    aria-label={`WhatsApp number for ${user.fullName}`}
                    defaultValue={user.whatsappPhoneNumber ?? ''}
                    placeholder="+919876543210"
                    onBlur={(event) => {
                      const value = event.target.value.trim();
                      if (value !== (user.whatsappPhoneNumber ?? '')) {
                        setPendingChange({
                          id: user.id,
                          title: `Change WhatsApp number — ${user.fullName}`,
                          payload: { whatsappPhoneNumber: value || null },
                        });
                      }
                    }}
                    className="w-36"
                  />
                </Td>
                <Td>
                  <input
                    type="checkbox"
                    aria-label={`WhatsApp opt-in for ${user.fullName}`}
                    checked={user.whatsappOptIn}
                    onChange={(event) =>
                      setPendingChange({
                        id: user.id,
                        title: `${event.target.checked ? 'Enable' : 'Disable'} WhatsApp notifications — ${user.fullName}`,
                        payload: { whatsappOptIn: event.target.checked },
                      })
                    }
                  />
                </Td>
                <Td>
                  <button
                    type="button"
                    onClick={() =>
                      setPendingChange({
                        id: user.id,
                        title: `${user.isActive ? 'Deactivate' : 'Activate'} ${user.fullName}`,
                        payload: { isActive: !user.isActive },
                      })
                    }
                    className="text-neutral-600 hover:underline"
                  >
                    {user.isActive ? 'Deactivate' : 'Activate'}
                  </button>
                  {/* PLT-3 (SPEC §5.2): clear a forgotten / compromised signing PIN. */}
                  {user.hasSigningPin && (
                    <button
                      type="button"
                      onClick={() => setPendingChange({ id: user.id, title: `Reset signing PIN — ${user.fullName}`, kind: 'reset-pin' })}
                      className="ml-3 text-neutral-600 hover:underline"
                    >
                      Reset PIN
                    </button>
                  )}
                  {/* PLT-1 (SPEC §5.3): a temporary password the user must change; never one's own. */}
                  {user.id !== currentUser?.userId && (
                    <button
                      type="button"
                      onClick={() => {
                        setTemporaryPassword('');
                        setPendingChange({ id: user.id, title: `Reset password — ${user.fullName}`, kind: 'reset-password' });
                      }}
                      className="ml-3 text-neutral-600 hover:underline"
                    >
                      Reset password
                    </button>
                  )}
                </Td>
              </Tr>
            ))}
        </tbody>
      </Table>

      {pendingChange && (
        <ChangeReasonDialog
          title={pendingChange.title}
          onCancel={() => setPendingChange(null)}
          description={
            pendingChange.kind === 'reset-password'
              ? 'They will be signed out, and must change this temporary password at their next sign-in.'
              : undefined
          }
          confirmDisabled={pendingChange.kind === 'reset-password' && !temporaryPassword}
          onConfirm={async (reason) => {
            if (pendingChange.kind === 'reset-pin') {
              await resetSigningPin(pendingChange.id, reason);
              void queryClient.invalidateQueries({ queryKey: ['users'] });
            } else if (pendingChange.kind === 'reset-password') {
              await resetUserPassword(pendingChange.id, temporaryPassword, reason);
              void queryClient.invalidateQueries({ queryKey: ['users'] });
            } else {
              await updateUserMutation.mutateAsync({ id: pendingChange.id, payload: { ...pendingChange.payload, reason } });
            }
            setPendingChange(null);
          }}
        >
          {pendingChange.kind === 'reset-password' && (
            <FormField label="Temporary password" htmlFor="reset-temporary-password">
              <Input
                id="reset-temporary-password"
                type="password"
                autoComplete="new-password"
                required
                value={temporaryPassword}
                onChange={(event) => setTemporaryPassword(event.target.value)}
              />
            </FormField>
          )}
        </ChangeReasonDialog>
      )}
    </div>
  );
}

type PendingUserChange =
  | { id: string; title: string; kind?: 'update'; payload: Omit<UpdateUserRequest, 'reason'> }
  | { id: string; title: string; kind: 'reset-pin' }
  | { id: string; title: string; kind: 'reset-password' };
