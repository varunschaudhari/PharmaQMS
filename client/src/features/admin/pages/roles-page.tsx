import { PermissionAction, PermissionModule, type PermissionKey, type RoleData } from '@pharmaqms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Button } from '../../../components/ui/button';
import { Card, CardHeader } from '../../../components/ui/card';
import { ChangeReasonDialog } from '../../../components/ui/change-reason-dialog';
import { Input } from '../../../components/ui/form-controls';
import { HistoryTab } from '../../../components/ui/history-tab';
import { PageHeader } from '../../../components/ui/page-header';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { createRole, fetchRoleMatrix, updateRole } from '../../../lib/admin-api';
import { extractErrorMessage } from '../../../lib/api-error';

const MODULE_LABELS: Record<PermissionModule, string> = {
  [PermissionModule.DOCUMENTS]: 'Documents',
  [PermissionModule.TRAINING]: 'Training',
  [PermissionModule.EQUIPMENT]: 'Equipment',
  [PermissionModule.ROOMS]: 'Rooms',
  [PermissionModule.MATERIALS]: 'Materials',
  [PermissionModule.DEVIATIONS]: 'Deviations',
  [PermissionModule.CAPA]: 'CAPA',
  [PermissionModule.CHANGE_CONTROL]: 'Change control',
  [PermissionModule.ADMIN]: 'Administration',
};

const ACTION_LABELS: Record<PermissionAction, string> = {
  [PermissionAction.VIEW]: 'View',
  [PermissionAction.CREATE]: 'Create',
  [PermissionAction.EDIT]: 'Edit',
  [PermissionAction.REVIEW]: 'Review',
  [PermissionAction.APPROVE]: 'Approve',
  [PermissionAction.ADMIN]: 'Admin',
};

const MODULES = Object.values(PermissionModule);

// PLT-1 / PLT-8: modules that no role other than role administrators (admin:edit) can use at all —
// typically modules added by a release, which only reach admin roles automatically.
function modulesOnlyAdminsHold(roles: RoleData[]): PermissionModule[] {
  const others = roles.filter((role) => !role.permissions.includes('admin:edit'));
  return MODULES.filter(
    (module) => module !== PermissionModule.ADMIN && !others.some((role) => role.permissions.some((key) => key.startsWith(`${module}:`))),
  );
}
const ACTIONS = Object.values(PermissionAction);

// PLT-1 / PLT-8 (SPEC.md §5.3): "Role-based access control with per-module permissions (view /
// create / edit / review / approve / admin). Roles are tenant-configurable from a permission
// matrix." Saving an edit asks for the mandatory SPEC §5.1 reason; changes reach users at their
// next token refresh.
export function RolesPage() {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<PermissionKey[] | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [newRoleName, setNewRoleName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const { data: roles, isLoading } = useQuery({ queryKey: ['roles-matrix'], queryFn: fetchRoleMatrix });
  const selected: RoleData | undefined = roles?.find((role) => role.id === selectedId) ?? roles?.[0];
  const permissions = draft ?? selected?.permissions ?? [];
  const isDirty = draft !== null;

  function invalidate(): void {
    void queryClient.invalidateQueries({ queryKey: ['roles-matrix'] });
    void queryClient.invalidateQueries({ queryKey: ['roles'] });
  }

  const createMutation = useMutation({
    mutationFn: () => createRole({ name: newRoleName.trim(), permissions: [] }),
    onSuccess: (role) => {
      setNewRoleName('');
      setSelectedId(role.id);
      setDraft(null);
      setError(null);
      invalidate();
    },
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to create role.'),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, next, reason }: { id: string; next: PermissionKey[]; reason: string }) => updateRole(id, { permissions: next, reason }),
    onSuccess: () => {
      setDraft(null);
      setConfirming(false);
      invalidate();
    },
  });

  function toggle(key: PermissionKey): void {
    const current = draft ?? selected?.permissions ?? [];
    setDraft(current.includes(key) ? current.filter((existing) => existing !== key) : [...current, key]);
  }

  function selectRole(id: string): void {
    setSelectedId(id);
    setDraft(null);
  }

  function handleCreate(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (newRoleName.trim()) createMutation.mutate();
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Roles & permissions" description="Each role's access per module. Changes apply at users' next sign-in or token refresh (within 15 minutes)." />

      {roles && modulesOnlyAdminsHold(roles).length > 0 && (
        <p role="status" className="rounded-md border border-warning-300 bg-warning-100 px-3 py-2 text-sm text-warning-700">
          No role other than administrators has access to{' '}
          <strong>{modulesOnlyAdminsHold(roles).map((module) => MODULE_LABELS[module]).join(', ')}</strong>. Grant these modules to the roles
          that need them below.
        </p>
      )}

      {error && <p className="text-sm text-danger-600">{error}</p>}

      <div className="grid gap-6 lg:grid-cols-[16rem_1fr]">
        <Card>
          <CardHeader title="Roles" />
          {isLoading ? (
            <p className="mt-2 text-sm text-neutral-500">Loading…</p>
          ) : (
            <ul className="mt-2 space-y-1">
              {(roles ?? []).map((role) => (
                <li key={role.id}>
                  <button
                    type="button"
                    onClick={() => selectRole(role.id)}
                    aria-current={role.id === selected?.id ? 'true' : undefined}
                    className={`w-full rounded px-2 py-1.5 text-left text-sm ${role.id === selected?.id ? 'bg-brand-50 font-medium text-brand-700' : 'hover:bg-neutral-100'}`}
                  >
                    {role.name}
                    <span className="ml-2 text-xs text-neutral-500">
                      {role.userCount} user{role.userCount === 1 ? '' : 's'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <form onSubmit={handleCreate} className="mt-4 flex gap-2">
            <Input aria-label="New role name" placeholder="New role name" value={newRoleName} onChange={(event) => setNewRoleName(event.target.value)} />
            <Button type="submit" variant="secondary" disabled={!newRoleName.trim()} isLoading={createMutation.isPending}>
              Add
            </Button>
          </form>
        </Card>

        {selected && (
          <Card>
            <CardHeader title={`Permissions — ${selected.name}`} />
            <Table>
              <thead>
                <tr>
                  <Th>Module</Th>
                  {ACTIONS.map((action) => (
                    <Th key={action}>{ACTION_LABELS[action]}</Th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {MODULES.map((module) => (
                  <Tr key={module}>
                    <Td className="font-medium">{MODULE_LABELS[module]}</Td>
                    {ACTIONS.map((action) => {
                      const key = `${module}:${action}` as PermissionKey;
                      return (
                        <Td key={action}>
                          <input
                            type="checkbox"
                            aria-label={`${MODULE_LABELS[module]}: ${ACTION_LABELS[action]}`}
                            checked={permissions.includes(key)}
                            onChange={() => toggle(key)}
                          />
                        </Td>
                      );
                    })}
                  </Tr>
                ))}
              </tbody>
            </Table>
            <div className="mt-3 flex gap-2">
              <Button type="button" variant="primary" disabled={!isDirty} onClick={() => setConfirming(true)}>
                Save permissions
              </Button>
              <Button type="button" variant="secondary" disabled={!isDirty} onClick={() => setDraft(null)}>
                Discard changes
              </Button>
            </div>
            <div className="mt-6">
              <HistoryTab entityType="Role" entityId={selected.id} />
            </div>
          </Card>
        )}
      </div>

      {confirming && selected && draft && (
        <ChangeReasonDialog
          title={`Change permissions — ${selected.name}`}
          description={`${selected.userCount} user(s) hold this role.`}
          confirmLabel="Save permissions"
          onCancel={() => setConfirming(false)}
          onConfirm={async (reason) => {
            await updateMutation.mutateAsync({ id: selected.id, next: draft, reason });
          }}
        />
      )}
    </div>
  );
}
