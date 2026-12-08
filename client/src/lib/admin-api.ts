import type {
  CreateDepartmentRequest,
  CreateNumberingSchemeRequest,
  CreateRoleRequest,
  CreateTenantRequest,
  CreateUserRequest,
  DepartmentData,
  NumberingSchemeData,
  PaginationMeta,
  RoleData,
  RoleSummary,
  TenantData,
  UpdateDepartmentRequest,
  UpdateNumberingSchemeRequest,
  UpdateRoleRequest,
  UpdateTenantSettingsRequest,
  UpdateUserRequest,
  UserAdminData,
  TenantSettings,
  UpdateOwnTenantSettingsRequest,
} from '@pharmaqms/shared';
import { apiClient } from './api-client';

// Tenants (platform-admin only).
export async function fetchTenants(): Promise<TenantData[]> {
  const response = await apiClient.get('/tenants');
  return response.data.data;
}

export async function createTenant(payload: CreateTenantRequest): Promise<TenantData> {
  const response = await apiClient.post('/tenants', payload);
  return response.data.data;
}

export async function updateTenantSettings(tenantId: string, payload: UpdateTenantSettingsRequest): Promise<TenantData> {
  const response = await apiClient.patch(`/tenants/${tenantId}/settings`, payload);
  return response.data.data;
}

// Departments.
export async function fetchDepartments(): Promise<DepartmentData[]> {
  const response = await apiClient.get('/departments');
  return response.data.data;
}

export async function createDepartment(payload: CreateDepartmentRequest): Promise<DepartmentData> {
  const response = await apiClient.post('/departments', payload);
  return response.data.data;
}

export async function updateDepartment(id: string, payload: UpdateDepartmentRequest): Promise<DepartmentData> {
  const response = await apiClient.patch(`/departments/${id}`, payload);
  return response.data.data;
}

// Users + roles.
export interface FetchUsersResult {
  data: UserAdminData[];
  meta: PaginationMeta;
}

// Every user of the site, page by page (the list endpoint returns at most 100 at a time).
export async function fetchAllUsers(): Promise<UserAdminData[]> {
  const all: UserAdminData[] = [];
  for (let page = 1; ; page += 1) {
    const { data, meta } = await fetchUsers(page, 100);
    all.push(...data);
    if (data.length === 0 || all.length >= meta.total) return all;
  }
}

export async function fetchUsers(page = 1, limit = 20): Promise<FetchUsersResult> {
  const response = await apiClient.get('/admin/users', { params: { page, limit } });
  return response.data;
}

export async function fetchRoles(): Promise<RoleSummary[]> {
  const response = await apiClient.get('/admin/users/roles');
  return response.data.data;
}

export async function createUser(payload: CreateUserRequest): Promise<UserAdminData> {
  const response = await apiClient.post('/admin/users', payload);
  return response.data.data;
}

export async function updateUser(id: string, payload: UpdateUserRequest): Promise<UserAdminData> {
  const response = await apiClient.patch(`/admin/users/${id}`, payload);
  return response.data.data;
}

// Numbering schemes.
export async function fetchNumberingSchemes(): Promise<NumberingSchemeData[]> {
  const response = await apiClient.get('/numbering/schemes');
  return response.data.data;
}

export async function createNumberingScheme(payload: CreateNumberingSchemeRequest): Promise<NumberingSchemeData> {
  const response = await apiClient.post('/numbering/schemes', payload);
  return response.data.data;
}

export async function updateNumberingScheme(
  id: string,
  payload: UpdateNumberingSchemeRequest,
): Promise<NumberingSchemeData> {
  const response = await apiClient.patch(`/numbering/schemes/${id}`, payload);
  return response.data.data;
}

// PLT-5: the next number a scheme would issue, without issuing it.
export async function previewNumber(entityType: string, departmentCode?: string): Promise<string> {
  const response = await apiClient.get('/numbering/preview', { params: { entityType, departmentCode } });
  return response.data.data.code;
}

// PLT-1 / PLT-8 (SPEC.md §5.3): role permission-matrix administration.
export async function fetchRoleMatrix(): Promise<RoleData[]> {
  const response = await apiClient.get('/admin/roles');
  return response.data.data;
}

export async function createRole(payload: CreateRoleRequest): Promise<RoleData> {
  const response = await apiClient.post('/admin/roles', payload);
  return response.data.data;
}

// SPEC.md §5.1: editing who-can-do-what carries a mandatory reason.
export async function updateRole(id: string, payload: UpdateRoleRequest): Promise<RoleData> {
  const response = await apiClient.patch(`/admin/roles/${id}`, payload);
  return response.data.data;
}

// PLT-3 (SPEC.md §5.2): clear a user's signing PIN — carries the mandatory SPEC §5.1 reason.
// PLT-1 (SPEC.md §5.3): set a temporary password the user must change at their next sign-in.
export async function resetUserPassword(userId: string, temporaryPassword: string, reason: string): Promise<UserAdminData> {
  const response = await apiClient.post(`/admin/users/${userId}/reset-password`, { temporaryPassword, reason });
  return response.data.data;
}

export async function resetSigningPin(userId: string, reason: string): Promise<UserAdminData> {
  const response = await apiClient.post(`/admin/users/${userId}/reset-signing-pin`, { reason });
  return response.data.data;
}

// PLT-8 / DEV-3: the tenant's own Settings screen (admin:view to read, admin:edit + reason to change).
export async function fetchOwnTenantSettings(): Promise<TenantSettings> {
  const response = await apiClient.get('/settings');
  return response.data.data;
}

export async function updateOwnTenantSettings(payload: UpdateOwnTenantSettingsRequest): Promise<TenantSettings> {
  const response = await apiClient.patch('/settings', payload);
  return response.data.data;
}
