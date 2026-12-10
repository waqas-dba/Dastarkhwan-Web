import { apiRequest } from "@/lib/api/client";
import { toPage, type Page } from "@/lib/utils";
import { setUserRolesPayload } from "./model";

export interface MemberDto {
  tenantId: string;
  userId: string;
  isOwner: boolean;
  isDefault: boolean;
  joinedAt: string;
}
export interface RoleDto {
  id: string;
  name: string;
  description?: string | null;
  permissions: string[];
  memberCount: number;
  concurrencyStamp?: string;
}
export interface PermissionDto {
  name: string;
  description: string;
}

export const teamApi = {
  members: (tenantId: string): Promise<Page<MemberDto>> =>
    apiRequest(`/tenants/${tenantId}/members?page=1&pageSize=100`).then(toPage<MemberDto>),
  addMember: (tenantId: string, userId: string, isOwner: boolean) =>
    apiRequest(`/tenants/${tenantId}/members`, { method: "POST", body: { userId, isOwner } }),
  removeMember: (tenantId: string, userId: string) =>
    apiRequest(`/tenants/${tenantId}/members/${userId}`, { method: "DELETE" }),
  setOwner: (tenantId: string, userId: string, isOwner: boolean) =>
    apiRequest(`/tenants/${tenantId}/members/${userId}/owner`, { method: "PUT", body: { isOwner } }),
  tenantAudit: (tenantId: string) => apiRequest(`/tenants/${tenantId}/audit?page=1&pageSize=50`).then(toPage),

  roles: () => apiRequest<RoleDto[]>("/access/roles"),
  role: (id: string) => apiRequest<RoleDto>(`/access/roles/${id}`),
  createRole: (body: { name: string; description: string | null }) =>
    apiRequest<RoleDto>("/access/roles", { method: "POST", body }),
  updateRole: (id: string, body: { name: string; description: string | null; concurrencyStamp?: string }) =>
    apiRequest<RoleDto>(`/access/roles/${id}`, { method: "PUT", body }),
  setRolePermissions: (id: string, permissions: string[]) =>
    apiRequest(`/access/roles/${id}/permissions`, { method: "PUT", body: { permissions } }),
  deleteRole: (id: string) => apiRequest(`/access/roles/${id}`, { method: "DELETE" }),
  permissions: () => apiRequest<PermissionDto[]>("/access/permissions"),
  userRoles: (userId: string) => apiRequest<{ roleIds?: string[]; roles?: RoleDto[] }>(`/access/users/${userId}/roles`),
  setUserRoles: (userId: string, roleIds: string[]) =>
    apiRequest(`/access/users/${userId}/roles`, { method: "PUT", body: setUserRolesPayload(roleIds) }),
  accessAudit: () => apiRequest("/access/audit?page=1&pageSize=50").then(toPage),
};
