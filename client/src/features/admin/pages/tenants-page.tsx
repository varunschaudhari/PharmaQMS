import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { extractErrorMessage } from '../../../lib/api-error';
import { createTenant, fetchTenants } from '../../../lib/admin-api';

// PLT-8: platform-admin only — see ../../../app/platform-admin-route.tsx and the server's
// PlatformAdminGuard. Tenant provisioning is a cross-tenant, platform-operator concern.
export function TenantsPage() {
  const queryClient = useQueryClient();
  const { data: tenants, isLoading } = useQuery({ queryKey: ['tenants'], queryFn: fetchTenants });

  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminFullName, setAdminFullName] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: createTenant,
    onSuccess: () => {
      setName('');
      setSlug('');
      setAdminEmail('');
      setAdminFullName('');
      setAdminPassword('');
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['tenants'] });
    },
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to create tenant.'),
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    createMutation.mutate({
      name,
      slug,
      initialAdmin: { email: adminEmail, fullName: adminFullName, password: adminPassword },
    });
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Tenants" description="Platform administrator only." />

      <form onSubmit={handleSubmit} className="space-y-3 rounded-lg border border-neutral-200 bg-surface p-5 shadow-card">
        <div className="flex flex-wrap gap-3">
          <FormField label="Tenant name" htmlFor="tenant-name">
            <Input id="tenant-name" required value={name} onChange={(event) => setName(event.target.value)} />
          </FormField>
          <FormField label="Slug" htmlFor="tenant-slug">
            <Input id="tenant-slug" required placeholder="acme-pharma" value={slug} onChange={(event) => setSlug(event.target.value)} />
          </FormField>
        </div>
        <p className="text-xs font-medium text-neutral-500">Initial tenant admin</p>
        <div className="flex flex-wrap gap-3">
          <FormField label="Email" htmlFor="admin-email">
            <Input id="admin-email" type="email" required value={adminEmail} onChange={(event) => setAdminEmail(event.target.value)} />
          </FormField>
          <FormField label="Full name" htmlFor="admin-fullname">
            <Input id="admin-fullname" required value={adminFullName} onChange={(event) => setAdminFullName(event.target.value)} />
          </FormField>
          <FormField label="Password" htmlFor="admin-password">
            <Input id="admin-password" type="password" required value={adminPassword} onChange={(event) => setAdminPassword(event.target.value)} />
          </FormField>
        </div>
        <Button type="submit" variant="primary" isLoading={createMutation.isPending}>
          Provision tenant
        </Button>
      </form>
      {error && <p className="text-sm text-danger-600">{error}</p>}

      <Table>
        <thead>
          <tr>
            <Th>Name</Th>
            <Th>Slug</Th>
            <Th>Timezone</Th>
            <Th>Status</Th>
          </tr>
        </thead>
        <tbody>
          {isLoading && Array.from({ length: 3 }, (_, index) => <SkeletonRow key={index} columns={4} />)}
          {!isLoading &&
            (tenants ?? []).map((tenant) => (
              <Tr key={tenant.id}>
                <Td>{tenant.name}</Td>
                <Td>{tenant.slug}</Td>
                <Td>{tenant.settings.timezone}</Td>
                <Td>{tenant.isActive ? 'Active' : 'Inactive'}</Td>
              </Tr>
            ))}
        </tbody>
      </Table>
    </div>
  );
}
