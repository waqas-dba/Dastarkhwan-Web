import { apiRequest } from "@/lib/api/client";
import { toPage, type Page } from "@/lib/utils";
import { normalizeEmployeesResponse, setUserRolesPayload, type EmployeeStatus } from "./model";

export interface MemberDto {
  tenantId: string;
  userId: string;
  /** D-146A: enriched from Identity at the composition layer; null when the
   *  person set no name. Email/mobile identify people with the same name. */
  displayName?: string | null;
  email?: string | null;
  mobile?: string | null;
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
  /** Backend always sends it (IAccessService RoleDto). Required on every
   *  role write: update and set-permissions reject an empty/stale stamp
   *  (access.concurrency_stamp_required / save conflict) — T-1. */
  concurrencyStamp: string;
  /** B8: built-in protected role (tenant Owner) — use this, not the name. */
  isProtected?: boolean;
}
export interface PermissionDto {
  name: string;
  description: string;
}
/** AccessAuditEntryDto / TenantAuditEntryDto: the date field is `occurredAt`
 *  (no Utc suffix) — reading `occurredAtUtc` showed no dates at all (T-7). */
export interface AuditEntryDto {
  id: string;
  action: string;
  actorUserId?: string | null;
  details?: string | null;
  occurredAt: string;
}

/** POST /tenants/{id}/members/lookup — find a signed-up person by email or
 *  mobile before adding them. No invite is sent by this call. */
export interface MemberLookupDto {
  found: boolean;
  userId?: string | null;
  displayName?: string | null;
  emailConfirmed: boolean;
  isAlreadyMember: boolean;
}

/** One person working at a branch (GET /access/branches/{id}/staff). */
export interface BranchStaffDto {
  userId: string;
  displayName?: string | null;
  email?: string | null;
  mobile?: string | null;
  isTenantOwner: boolean;
  roles: { id: string; name: string }[];
}

/** One existing business member a branch manager may give a branch job
 *  (GET /access/branches/{id}/assignable-members). Name only — no contact
 *  details are returned to branch staff. */
export interface AssignableMemberDto {
  userId: string;
  displayName?: string | null;
  isTenantOwner: boolean;
}

export const teamApi = {
  members: (tenantId: string): Promise<Page<MemberDto>> =>
    apiRequest(`/tenants/${tenantId}/members?page=1&pageSize=100`).then(toPage<MemberDto>),
  lookupMember: (tenantId: string, identifier: string) =>
    apiRequest<MemberLookupDto>(`/tenants/${tenantId}/members/lookup`, {
      method: "POST",
      body: { identifier },
    }),
  addMember: (tenantId: string, userId: string, isOwner: boolean) =>
    apiRequest(`/tenants/${tenantId}/members`, { method: "POST", body: { userId, isOwner } }),
  removeMember: (tenantId: string, userId: string) =>
    apiRequest(`/tenants/${tenantId}/members/${userId}`, { method: "DELETE" }),
  setOwner: (tenantId: string, userId: string, isOwner: boolean) =>
    apiRequest(`/tenants/${tenantId}/members/${userId}/owner`, {
      method: "PUT",
      body: { isOwner },
    }),
  tenantAudit: (tenantId: string): Promise<Page<AuditEntryDto>> =>
    apiRequest(`/tenants/${tenantId}/audit?page=1&pageSize=50`).then(toPage<AuditEntryDto>),

  roles: () => apiRequest<RoleDto[]>("/access/roles"),
  role: (id: string) => apiRequest<RoleDto>(`/access/roles/${id}`),
  /** CreateAccessRoleRequest carries Permissions — create in ONE call.
   *  The old create-then-set-permissions flow always failed on the second
   *  call (no stamp) and left an empty role (T-1). */
  createRole: (body: { name: string; description: string | null; permissions: string[] }) =>
    apiRequest<RoleDto>("/access/roles", { method: "POST", body }),
  updateRole: (id: string, body: { name: string; description: string; concurrencyStamp: string }) =>
    apiRequest<RoleDto>(`/access/roles/${id}`, { method: "PUT", body }),
  /** SetAccessRolePermissionsRequest { Permissions, ConcurrencyStamp }.
   *  Callers must thread the stamp from the freshest role read — after an
   *  update that changed anything the stamp has rotated (T-1). */
  setRolePermissions: (id: string, permissions: string[], concurrencyStamp: string) =>
    apiRequest(`/access/roles/${id}/permissions`, {
      method: "PUT",
      body: { permissions, concurrencyStamp },
    }),
  deleteRole: (id: string) => apiRequest(`/access/roles/${id}`, { method: "DELETE" }),
  permissions: () => apiRequest<PermissionDto[]>("/access/permissions"),
  userRoles: (userId: string) => apiRequest<RoleDto[]>(`/access/users/${userId}/roles`),
  setUserRoles: (userId: string, roleIds: string[]) =>
    apiRequest(`/access/users/${userId}/roles`, {
      method: "PUT",
      body: setUserRolesPayload(roleIds),
    }),
  // Branch-scoped access (same role item shape as /access/roles).
  branchRoles: (branchId: string) => apiRequest<RoleDto[]>(`/access/branches/${branchId}/roles`),
  branchStaff: (branchId: string) =>
    apiRequest<BranchStaffDto[]>(`/access/branches/${branchId}/staff`),
  assignableMembers: (branchId: string) =>
    apiRequest<AssignableMemberDto[]>(`/access/branches/${branchId}/assignable-members`),
  branchUserRoles: (branchId: string, userId: string) =>
    apiRequest<RoleDto[]>(`/access/branches/${branchId}/users/${userId}/roles`),
  setBranchUserRoles: (branchId: string, userId: string, roleIds: string[]) =>
    apiRequest(`/access/branches/${branchId}/users/${userId}/roles`, {
      method: "PUT",
      body: setUserRolesPayload(roleIds),
    }),
  accessAudit: (): Promise<Page<AuditEntryDto>> =>
    apiRequest("/access/audit?page=1&pageSize=50").then(toPage<AuditEntryDto>),
};

// ---------------------------------------------------------------------------
// Employees (D-154). The composed employee list replaces the old
// members + per-member roles + per-branch staff fan-out on the Manage
// employees screen. Response-shape adaptation lives in model.ts
// (normalizeEmployeesResponse) — this client is the one call site.
// ---------------------------------------------------------------------------

export interface EmployeeDto {
  userId: string;
  displayName?: string | null;
  email?: string | null;
  mobile?: string | null;
  status: EmployeeStatus;
  isOwner: boolean;
  branches: { branchId: string; branchName: string; roles: { id: string; name: string }[] }[];
  /** Actor-relative peer flags (backend-composed): true only for a
   *  non-owner caller looking at someone else. Tenant peer = store
   *  manager level (members + assignments at whole-business scope);
   *  branch peer = holds a job that can give jobs at some branch.
   *  Absent on an older backend — treated as not-a-peer. */
  isTenantPeerManager?: boolean;
  isBranchPeerManager?: boolean;
}

export interface CreateEmployeeRequest {
  displayName: string;
  email: string;
  mobile: string;
  branchId: string;
  roleId: string;
}

/** activationToken is returned ONCE (create / reissue) and never again;
 *  it is null when an existing confirmed account was reused — that person
 *  signs in with the password they already have. */
export interface CreateEmployeeResponse {
  employee: EmployeeDto;
  reusedExistingAccount: boolean;
  activationToken: string | null;
  activationExpiresAt: string | null;
}

export interface ActivationLinkResponse {
  activationToken: string;
  activationExpiresAt: string | null;
}

/** GET /access/branches/{branchId}/employee-usage — backend-composed
 *  per-branch seat usage against store.max_employees_per_branch. */
export interface EmployeeUsageDto {
  branchId: string;
  used: number;
  /** Backend int? — null when unlimited. */
  limit: number | null;
  isUnlimited: boolean;
  isConfigured: boolean;
  remaining: number | null;
  isOverLimit: boolean;
}

export const employeeApi = {
  employees: (tenantId: string, branchId?: string): Promise<EmployeeDto[]> =>
    apiRequest<EmployeeDto[] | { employees: EmployeeDto[] }>(
      `/tenants/${tenantId}/employees${branchId ? `?branchId=${encodeURIComponent(branchId)}` : ""}`,
    ).then(normalizeEmployeesResponse),
  createEmployee: (tenantId: string, body: CreateEmployeeRequest) =>
    apiRequest<CreateEmployeeResponse>(`/tenants/${tenantId}/employees`, {
      method: "POST",
      body,
    }),
  reissueActivationLink: (tenantId: string, userId: string) =>
    apiRequest<ActivationLinkResponse>(`/tenants/${tenantId}/employees/${userId}/activation-link`, {
      method: "POST",
      body: {},
    }),
  /** Edit display name + mobile only; email is the login and never changes
   *  here. Partial PATCH: omit mobile when it was withheld from the caller
   *  (branch level) or unchanged, so a name edit never forces a mobile
   *  (login identity) change. */
  updateEmployee: (
    tenantId: string,
    userId: string,
    body: { displayName: string; mobile?: string },
  ) =>
    apiRequest<EmployeeDto>(`/tenants/${tenantId}/employees/${userId}`, {
      method: "PATCH",
      body,
    }),
  /** Remove from THIS business; their login account itself remains. */
  removeEmployee: (tenantId: string, userId: string) =>
    apiRequest(`/tenants/${tenantId}/employees/${userId}`, { method: "DELETE" }),
  deactivateEmployee: (tenantId: string, userId: string) =>
    apiRequest(`/tenants/${tenantId}/employees/${userId}/deactivate`, {
      method: "POST",
      body: {},
    }),
  reactivateEmployee: (tenantId: string, userId: string) =>
    apiRequest(`/tenants/${tenantId}/employees/${userId}/reactivate`, {
      method: "POST",
      body: {},
    }),
  employeeUsage: (branchId: string) =>
    apiRequest<EmployeeUsageDto>(`/access/branches/${branchId}/employee-usage`),
};
