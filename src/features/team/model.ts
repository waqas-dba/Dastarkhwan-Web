/**
 * Pure helpers for the Your team page.
 *
 * Backend truth (verified 2026-12-10): there is no invite flow — a person
 * signs up themselves (email +
 * mobile, email verification), then the owner adds them by their account
 * number (user GUID, shown in their Settings). Membership is shop-wide;
 * there is no staff-to-branch assignment. These helpers keep that flow
 * forgiving and honest.
 */

const GUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** Forgiving account-number entry: trims, drops spaces and surrounding
 *  braces people copy along, lower-cases. Returns null when what remains
 *  is not a GUID shape, so the page can explain instead of failing raw. */
export function normalizeAccountNumber(raw: string): string | null {
  const cleaned = raw.trim().replace(/^\{|\}$/g, "").replace(/\s+/g, "").toLowerCase();
  return GUID_RE.test(cleaned) ? cleaned : null;
}

/** Honest label when the backend gives no name: "Person a1b2c3d4". */
export function personLabel(userId: string): string {
  return `Person ${userId.replace(/-/g, "").slice(0, 8)}`;
}

/** A member's display label (D-146A): their real name when the backend
 *  sends one, else their email, else the honest person label. */
export function memberLabel(member: {
  userId: string;
  displayName?: string | null;
  email?: string | null;
}): string {
  return member.displayName?.trim() || member.email?.trim() || personLabel(member.userId);
}

/** Role ids from GET /access/users/{id}/roles. Backend truth (verified
 *  live 2026-12-10): it returns a BARE ARRAY of role DTOs — the object
 *  shapes below never arrive, and reading only them left every person
 *  showing "No job yet" after a successful assignment. */
export function roleIdsFromResponse(
  data:
    | { id: string }[]
    | { roleIds?: string[]; roles?: { id: string }[] }
    | null
    | undefined,
): string[] {
  if (!data) return [];
  if (Array.isArray(data)) return [...new Set(data.map((r) => r.id))];
  if (data.roleIds) return [...new Set(data.roleIds)];
  return [...new Set((data.roles ?? []).map((r) => r.id))];
}

export function toggleRoleId(selected: string[], roleId: string, on: boolean): string[] {
  return on ? [...new Set([...selected, roleId])] : selected.filter((x) => x !== roleId);
}

/** PUT /access/users/{id}/roles body: de-duplicated, stable order. */
export function setUserRolesPayload(selected: string[]): { roleIds: string[] } {
  return { roleIds: [...new Set(selected)] };
}

/** The built-in tenant Owner role. Backend protections (T-2/T-4): it cannot
 *  be renamed, have its permissions changed, or be deleted, and ownership
 *  (flag + role together) changes only via the Make/Remove owner toggle —
 *  never through the assign-jobs dialog. */
export const OWNER_ROLE_NAME = "Owner";

/** B8: the backend flags the protected built-in role (isProtected) — a
 *  custom role that merely shares the name "Owner" is not protected, and
 *  the real one stays protected whatever it is called. Name match is only
 *  a fallback for a backend that predates the flag. */
export function isOwnerRole(role: { name: string; isProtected?: boolean }): boolean {
  return role.isProtected ?? role.name === OWNER_ROLE_NAME;
}

/** Escalation rule (T-4): you can only add OR remove a role whose
 *  permissions you fully hold yourself (AccessAssignmentService subset
 *  check). Roles failing this must not be offered as tickable. */
export function canAssignRole(rolePermissions: string[], myPermissions: string[]): boolean {
  const mine = new Set(myPermissions);
  return rolePermissions.every((p) => mine.has(p));
}

/** Plain words for audit action codes (T-7). Codes come from
 *  AccessAuditActions / TenantAuditActions; unknown codes are prettified
 *  rather than shown raw. */
const AUDIT_ACTION_LABELS: Record<string, string> = {
  "access.role_created": "Job created",
  "access.role_updated": "Job changed",
  "access.role_permissions_changed": "Job permissions changed",
  "access.role_deleted": "Job deleted",
  "access.roles_assigned": "Jobs given to a person",
  "access.roles_revoked": "Jobs taken from a person",
  "access.user_removed": "Person removed from jobs",
  "access.scope_provisioned": "Team set up",
  "access.scope_removed": "Team access removed",
  "access.member_added": "Person added to team",
  "access.member_revoked": "Person removed from team",
  "tenant.created": "Business created",
  "tenant.updated": "Business details changed",
  "tenant.activated": "Business activated",
  "tenant.suspended": "Business paused",
  "tenant.archived": "Business archived",
  "tenant.restored": "Business restored",
  "tenant.deleted": "Business deleted",
  "tenant.settings_updated": "Business settings changed",
  "tenant.setting_removed": "Business setting removed",
  "tenant.member_added": "Person added to team",
  "tenant.member_removed": "Person removed from team",
  "tenant.owner_changed": "Owner changed",
  "tenant.default_changed": "Main business changed",
  "tenant.member.added": "Person added to team",
  "tenant.member.reactivated": "Person added back to team",
  "tenant.member.removed": "Person removed from team",
  "tenant.member.ownership_changed": "Owner changed",
};

export function auditActionLabel(action: string): string {
  const known = AUDIT_ACTION_LABELS[action];
  if (known) return known;
  const words = action.replace(/^[a-z]+\./, "").replace(/[._-]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Change";
}

/** Escalation rule for role EDITING (AccessRoleService): creating a job,
 *  changing its permissions, renaming it or deleting it all require the
 *  caller to hold every permission involved. Permissions the caller does
 *  not hold must be locked in the editor, never tickable-then-refused. */
export function unheldPermissions(permissions: string[], myPermissions: string[]): string[] {
  const mine = new Set(myPermissions);
  return permissions.filter((p) => !mine.has(p));
}
export function canEditRole(rolePermissions: string[], myPermissions: string[]): boolean {
  return unheldPermissions(rolePermissions, myPermissions).length === 0;
}
