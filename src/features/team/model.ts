/**
 * Pure helpers for the Manage employees page (D-154).
 *
 * An employee is created by the business (name, email, mobile, branch,
 * job) and activates their own account from a one-time link the creator
 * shares by copy or WhatsApp. Each branch has a plan limit on employees
 * (store.max_employees_per_branch); the backend composes usage and the
 * UI only turns it into plain words.
 */
import { emailFieldSchema, isValidPakistaniMobile } from "@/features/auth/schemas";
import { PERM } from "@/lib/permissions";

const GUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** Forgiving account-number entry: trims, drops spaces and surrounding
 *  braces people copy along, lower-cases. Returns null when what remains
 *  is not a GUID shape, so the page can explain instead of failing raw. */
export function normalizeAccountNumber(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^\{|\}$/g, "")
    .replace(/\s+/g, "")
    .toLowerCase();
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
  data: { id: string }[] | { roleIds?: string[]; roles?: { id: string }[] } | null | undefined,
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

/** Declared in the backend catalogue but enforced by NO endpoint
 *  (01 §4.1): offering them as toggles would promise an effect that does
 *  not exist, so the job editor never shows them. Existing grants are
 *  preserved untouched on save (they are simply not editable here), and
 *  the subset checks below still count them, because the backend subset
 *  rule does — a job carrying one the caller lacks stays locked rather
 *  than tickable-then-refused. */
export const UNENFORCED_PERMISSIONS: ReadonlySet<string> = new Set([
  "sales.create",
  "sales.refund",
  "products.view",
  "products.manage",
]);

/** Permission names the job editor may offer, from the backend catalogue.
 *  The catalogue row's isEnforced flag wins when the backend sends it
 *  (billing.view is enforced now — it gates customers/reports — so it is
 *  offerable again); the four-key list above is only the fallback for a
 *  catalogue that predates the flag. */
export function offerablePermissions(
  catalogue: (string | { name: string; isEnforced?: boolean })[],
): string[] {
  const offerable = catalogue
    .map((p) => (typeof p === "string" ? { name: p } : p))
    .filter((p) =>
      typeof p.isEnforced === "boolean" ? p.isEnforced : !UNENFORCED_PERMISSIONS.has(p.name),
    )
    .map((p) => p.name);
  return [...new Set(offerable)].sort();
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
  const words = action
    .replace(/^[a-z]+\./, "")
    .replace(/[._-]+/g, " ")
    .trim();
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

// ---------------------------------------------------------------------------
// Employees (D-154): status, per-branch usage, add-form validation, and the
// one-time activation link. Pure and unit-tested; components only render.
// ---------------------------------------------------------------------------

export type EmployeeStatus = "pending" | "active" | "suspended";

export interface EmployeeBranchAssignment {
  branchId: string;
  branchName: string;
  roles: { id: string; name: string }[];
}

export interface EmployeeLike {
  userId: string;
  displayName?: string | null;
  email?: string | null;
  mobile?: string | null;
  status: EmployeeStatus;
  isOwner: boolean;
  branches: EmployeeBranchAssignment[];
  /** Actor-relative peer flags from the backend list (see api.ts).
   *  Optional: absent (older backend) reads as not-a-peer. */
  isTenantPeerManager?: boolean;
  isBranchPeerManager?: boolean;
}

/** The one place the employee-list response shape is adapted: the contract
 *  allows a bare array or { employees: [...] } — accept both so a backend
 *  precedent change never breaks the screen. */
export function normalizeEmployeesResponse<T>(
  data: T[] | { employees?: T[] } | null | undefined,
): T[] {
  if (!data) return [];
  if (Array.isArray(data)) return data;
  return data.employees ?? [];
}

export function employeeStatusLabel(status: EmployeeStatus): string {
  if (status === "pending") return "Waiting to activate";
  if (status === "suspended") return "Turned off";
  return "Working";
}

export function employeeStatusTone(status: EmployeeStatus): "success" | "warning" | "danger" {
  if (status === "pending") return "warning";
  if (status === "suspended") return "danger";
  return "success";
}

/** Search/filter over the composed list. The branch filter itself is
 *  server-side via ?branchId= and the endpoint returns the COMPLETE
 *  scoped list (no page bound), so counts/pagination over it are exact,
 *  never a sum of a bounded page. Matches name, email, mobile or job. */
export function filterEmployees<T extends EmployeeLike>(
  employees: T[],
  search: string,
  opts: { status?: EmployeeStatus | "all"; job?: string } = {},
): T[] {
  const q = search.trim().toLowerCase();
  return employees.filter((e) => {
    if (opts.status && opts.status !== "all" && e.status !== opts.status) return false;
    if (opts.job && opts.job !== "all" &&
      !e.branches.some((b) => b.roles.some((r) => r.name === opts.job))) return false;
    if (!q) return true;
    return (
      memberLabel(e).toLowerCase().includes(q) ||
      (e.email ?? "").toLowerCase().includes(q) ||
      (e.mobile ?? "").toLowerCase().includes(q) ||
      e.branches.some((b) =>
        b.branchName.toLowerCase().includes(q) ||
        b.roles.some((r) => r.name.toLowerCase().includes(q)))
    );
  });
}

/** Job filter chips with exact counts from the complete scoped list. */
export function employeeJobCounts<T extends EmployeeLike>(
  employees: T[],
): { job: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const e of employees) {
    const jobs = new Set(e.branches.flatMap((b) => b.roles.map((r) => r.name)));
    for (const j of jobs) counts.set(j, (counts.get(j) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([job, count]) => ({ job, count }))
    .sort((a, b) => b.count - a.count || a.job.localeCompare(b.job));
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return (parts[0]![0]! + (parts.length > 1 ? parts[parts.length - 1]![0]! : "")).toUpperCase();
}

/** Prototype pager: clamp page, slice, and the Showing x-y of N facts. */
export function paginate<T>(items: readonly T[], page: number, perPage: number) {
  const total = items.length;
  const pages = Math.max(1, Math.ceil(total / perPage));
  const safePage = Math.min(Math.max(1, page), pages);
  const from = total === 0 ? 0 : (safePage - 1) * perPage + 1;
  const to = Math.min(total, safePage * perPage);
  return { rows: items.slice(from === 0 ? 0 : from - 1, to), total, pages, page: safePage, from, to };
}

/** Page numbers with ellipsis, prototype style (1, 2, ..., 9). */
export function pageNumbers(page: number, pages: number): (number | "…")[] {
  const out: (number | "…")[] = [];
  for (let p = 1; p <= pages; p++) {
    if (p === 1 || p === pages || Math.abs(p - page) <= 1) out.push(p);
    else if (out[out.length - 1] !== "…") out.push("…");
  }
  return out;
}

// ---------------------------------------------------------------------------
// Activity (prototype): kind chip + day grouping from real audit actions.
// ---------------------------------------------------------------------------
export type ActivityKind = "add" | "job" | "role" | "off" | "on" | "link" | "branch" | "other";
export function activityKind(action: string): { kind: ActivityKind; label: string } {
  const a = action.toLowerCase();
  if (a.includes("member_added") || a.includes("member.added") || a.includes("member_reactivated") || a.includes("member.reactivated"))
    return { kind: "add", label: "Person added" };
  if (a.includes("roles_assigned") || a.includes("roles_revoked") || a.includes("user_removed"))
    return { kind: "job", label: "Job changed" };
  if (a.includes("role_created") || a.includes("role_updated") || a.includes("role_deleted") || a.includes("role_permissions"))
    return { kind: "role", label: "Access changed" };
  if (a.includes("member_removed") || a.includes("member.removed") || a.includes("member_revoked") || a.includes("scope_removed"))
    return { kind: "off", label: "Access off" };
  if (a.includes("owner_changed") || a.includes("ownership_changed"))
    return { kind: "role", label: "Access changed" };
  return { kind: "other", label: auditActionLabel(action) };
}
export const ACTIVITY_KIND_FILTERS: { kind: ActivityKind | "all"; label: string }[] = [
  { kind: "all", label: "All changes" },
  { kind: "add", label: "Person added" },
  { kind: "job", label: "Job changed" },
  { kind: "role", label: "Access changed" },
  { kind: "off", label: "Access off" },
];
export function activityDayLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Earlier";
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(now) - start(d)) / 86400000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return d.toLocaleDateString("en-PK", { day: "numeric", month: "long", year: "numeric" });
}

export interface EmployeeUsageLike {
  branchId: string;
  used: number;
  /** Null when unlimited (backend int?); also null/absent limit without
   *  unlimited is the fail-closed not-configured state, never unlimited. */
  limit: number | null;
  isUnlimited: boolean;
  isConfigured: boolean;
  remaining?: number | null;
  isOverLimit: boolean;
}

export type EmployeeUsageState =
  "unknown" | "unlimited" | "not-configured" | "available" | "limit-reached" | "over-limit";

/** Usage wording state from the backend-composed numbers only. Absent /
 *  unconfigured entitlement is fail-closed on the backend (limit 0), so it
 *  reads as "not set up yet", never as unlimited. */
export function employeeUsageState(
  usage: EmployeeUsageLike | null | undefined,
): EmployeeUsageState {
  if (!usage) return "unknown";
  if (usage.isUnlimited) return "unlimited";
  if (!usage.isConfigured || usage.limit == null || usage.limit <= 0) return "not-configured";
  if (usage.isOverLimit || usage.used > usage.limit) return "over-limit";
  if (usage.used >= usage.limit) return "limit-reached";
  return "available";
}

/** May a new employee be added at this branch? Unknown usage does not
 *  pre-gate (the server refusal is surfaced honestly); every known
 *  blocked state stops the flow before a dead form. */
export function canAddEmployee(usage: EmployeeUsageLike | null | undefined): boolean {
  const state = employeeUsageState(usage);
  return state === "unknown" || state === "unlimited" || state === "available";
}

export interface EmployeeUsageSummary {
  active: string;
  allowed: string;
  available: string;
  state: EmployeeUsageState;
}

/** Active / Allowed / Available card values, in plain words. */
export function employeeUsageSummary(
  usage: EmployeeUsageLike | null | undefined,
): EmployeeUsageSummary {
  const state = employeeUsageState(usage);
  if (!usage || state === "unknown") return { active: "—", allowed: "—", available: "—", state };
  if (state === "unlimited")
    return { active: String(usage.used), allowed: "Unlimited", available: "Unlimited", state };
  if (state === "not-configured")
    return { active: String(usage.used), allowed: "Not set up yet", available: "0", state };
  const remaining = usage.remaining ?? Math.max(0, (usage.limit ?? 0) - usage.used);
  return {
    active: String(usage.used),
    allowed: String(usage.limit),
    available: String(Math.max(0, remaining)),
    state,
  };
}

/** Plain-words reason nobody can be added when the shop's current plan
 *  version carries no employees-per-branch limit (fail-closed). Names
 *  the trap honestly: editing/publishing a plan does not move an
 *  existing shop until renewal, so the fix for today is a limit set
 *  for this shop (platform custom override), not a plan edit. The
 *  usage DTO cannot distinguish old-version / plan-without-the-key /
 *  subscription-not-entitled, so the wording asserts none of them. */
export function employeeLimitNotSetUpMessage(place: string): string {
  return (
    `Employees per branch is not included in the plan your shop is on right now, ` +
    `so nobody can be added at ${place}. Saving or publishing a new plan version does not ` +
    `change your shop straight away — shops move to new plan terms at renewal. ` +
    `To add employees now, the limit must be set for your shop: ask the owner ` +
    `to check Plan & bills, or contact Dastarkhwan.`
  );
}

export interface EmployeeDetailsInput {
  displayName: string;
  email: string;
  mobile: string;
}

export type EmployeeDetailsErrors = Partial<Record<keyof EmployeeDetailsInput, string>>;

/** Add-employee details validation, mirroring the backend exactly by
 *  reusing the auth schemas (email format + host dot, Pakistani mobile,
 *  name non-blank ≤200) — a value accepted here is accepted there. */
export function validateEmployeeDetails(input: EmployeeDetailsInput): EmployeeDetailsErrors {
  const errors: EmployeeDetailsErrors = {};
  const name = input.displayName.trim();
  if (!name) errors.displayName = "Please write their name";
  else if (name.length > 200) errors.displayName = "Their name can be at most 200 characters";
  const email = emailFieldSchema.safeParse(input.email);
  if (!email.success)
    errors.email =
      input.email.trim() === ""
        ? "Please write their email address"
        : "That email does not look right";
  if (!input.mobile.trim()) errors.mobile = "Please write their mobile number";
  else if (!isValidPakistaniMobile(input.mobile))
    errors.mobile = "Use a Pakistani mobile number, like 0300 1234567";
  return errors;
}

/** The activation link is built by the frontend from the one-time token
 *  the backend returns once (D-154); it is never emailed by the system. */
export function buildActivationLink(origin: string, token: string): string {
  return `${origin.replace(/\/$/, "")}/activate-employee?token=${encodeURIComponent(token)}`;
}

export function activationExpiryWords(expiresAt: string | null | undefined): string {
  if (!expiresAt) return "The link works for 3 days and can be used only once.";
  const when = new Date(expiresAt);
  if (Number.isNaN(when.getTime())) return "The link works for 3 days and can be used only once.";
  return `The link works until ${when.toLocaleString("en-PK")} and can be used only once.`;
}

/** Ready-to-send WhatsApp text for the activation link. */
export function activationShareText(name: string, link: string, expiresAt?: string | null): string {
  const first = name.trim().split(/\s+/)[0] || "there";
  return `Assalam-o-Alaikum ${first}, you have been added as an employee. Open this link to set your password and start: ${link} ${activationExpiryWords(expiresAt)}`;
}

// ---------------------------------------------------------------------------
// Permission matrix (D-154 review M6): the ONE place employee action
// visibility is decided, mirroring the backend gates exactly so no button
// is shown that the server would refuse. Components render from this and
// never re-derive levels from a single permission.
//   - Tenant level (EVERY lifecycle action — create / edit / deactivate /
//     whole-business remove / reactivate / activation-link reissue /
//     remove-from-branch): tenants.members.manage AND
//     access.assignments.manage, whole-business scope (audit F-01:
//     never one permission alone). Deactivate/reissue/remove-from-branch
//     also pass at branch level (below); remove/reactivate are
//     tenant-pair only.
//   - Peer managers (backend actor-relative flags): a tenant peer
//     (store-manager level) is denied to every non-owner actor; a
//     branch peer (job that can give jobs, any branch) is denied to
//     branch-level actors only — a tenant-pair store manager may still
//     manage a branch manager. A members-only or assignments-only
//     delegate gets no lifecycle actions at all.
//   - Branch level (Branch Manager): access.assignments.manage in branch
//     scope. Lifecycle actions only for an employee who works solely at
//     branches the caller manages; remove is remove-from-own-branch only,
//     never whole-business. Assignment-managing jobs (Branch Manager, or
//     any renamed/cloned job carrying access.assignments.manage) are never
//     offered to a branch-level actor.
//   - Change branch job: access.assignments.manage tenant-or-branch.
// ---------------------------------------------------------------------------

export interface EmployeeActorAccess {
  isOwner: boolean;
  /** Whole-business permissions only — never unioned with branch sets. */
  tenantPermissions: readonly string[];
  /** Branch-scope permissions by branchId — never unioned with tenant. */
  branchPermissions: Readonly<Record<string, readonly string[]>>;
}

/** Build the actor from GET /access/me shapes (tenant set + branch sets). */
export function employeeActorAccess(
  access:
    | {
        isOwner?: boolean;
        permissions?: readonly string[];
        branches?: readonly { branchId: string; permissions: readonly string[] }[];
      }
    | null
    | undefined,
): EmployeeActorAccess {
  const branchPermissions: Record<string, readonly string[]> = {};
  for (const b of access?.branches ?? []) branchPermissions[b.branchId] = b.permissions;
  return {
    isOwner: !!access?.isOwner,
    tenantPermissions: access?.permissions ?? [],
    branchPermissions,
  };
}

function hasTenant(actor: EmployeeActorAccess, permission: string): boolean {
  return actor.tenantPermissions.includes(permission);
}

function hasInBranchScope(
  actor: EmployeeActorAccess,
  permission: string,
  branchId: string,
): boolean {
  return (actor.branchPermissions[branchId] ?? []).includes(permission);
}

/** Tenant tenants.members.manage alone (owner-powers gate in the UI;
 *  employee lifecycle needs the pair — isTenantEmployeeManager). */
export function canManageMembers(actor: EmployeeActorAccess): boolean {
  return hasTenant(actor, PERM.tenantsMembersManage);
}

/** Tenant level for create/edit: members AND assignments, both tenant
 *  scope. Members alone (custom role, pre-refresh Manager) is not enough —
 *  showing Edit/Add then is a guaranteed 403. */
export function isTenantEmployeeManager(actor: EmployeeActorAccess): boolean {
  return (
    hasTenant(actor, PERM.tenantsMembersManage) && hasTenant(actor, PERM.accessAssignmentsManage)
  );
}

/** Branches where the caller is branch level: assignments.manage held in
 *  branch scope itself. A tenant grant does not make someone the branch
 *  manager of every branch for lifecycle purposes. */
export function branchManagerBranchIds(actor: EmployeeActorAccess): Set<string> {
  return new Set(
    Object.keys(actor.branchPermissions).filter((branchId) =>
      hasInBranchScope(actor, PERM.accessAssignmentsManage, branchId),
    ),
  );
}

/** Add employee at a branch: tenant level, or branch manager of it. */
export function canAddEmployeeAtBranch(actor: EmployeeActorAccess, branchId: string): boolean {
  return (
    isTenantEmployeeManager(actor) ||
    hasInBranchScope(actor, PERM.accessAssignmentsManage, branchId)
  );
}

/** Change/remove a branch job (PUT branch roles): assignments.manage
 *  tenant-or-branch. */
export function canChangeBranchJob(actor: EmployeeActorAccess, branchId: string): boolean {
  return (
    hasTenant(actor, PERM.accessAssignmentsManage) ||
    hasInBranchScope(actor, PERM.accessAssignmentsManage, branchId)
  );
}

/** A job that can itself give/remove jobs — Branch Manager, and any
 *  renamed or cloned job carrying the permission. Judged on permission
 *  content, never on the job's name. */
export function isAssignmentManagingRole(role: { permissions: readonly string[] }): boolean {
  return role.permissions.includes(PERM.accessAssignmentsManage);
}

/** May this actor be offered assignment-managing jobs in the ADD flow?
 *  Only tenant level; a branch manager creating an employee must never be
 *  offered Branch Manager (the backend create refuses it). */
export function canOfferAssignmentManagingRoleOnAdd(actor: EmployeeActorAccess): boolean {
  return isTenantEmployeeManager(actor);
}

/** Same for the CHANGE-job flow (PUT branch roles): tenant-scope
 *  assignments.manage is tenant level there; branch scope alone is not. */
export function canOfferAssignmentManagingRoleOnChange(actor: EmployeeActorAccess): boolean {
  return hasTenant(actor, PERM.accessAssignmentsManage);
}

/** Branch jobs a flow may show: never Owner; assignment-managing jobs
 *  only when the actor may offer them — except a job the person already
 *  holds in the change flow, which stays visible locked (never silently
 *  dropped from, or re-granted by, the save). */
export function offerableBranchRoles<
  T extends { id: string; name: string; isProtected?: boolean; permissions: readonly string[] },
>(
  roles: readonly T[],
  opts: { canOfferAssignmentManaging: boolean; currentRoleIds?: readonly string[] },
): T[] {
  const current = new Set(opts.currentRoleIds ?? []);
  return roles.filter(
    (r) =>
      !isOwnerRole(r) &&
      (opts.canOfferAssignmentManaging || !isAssignmentManagingRole(r) || current.has(r.id)),
  );
}

export interface EmployeeActionAccess {
  worksAtMyBranch: boolean;
  worksElsewhere: boolean;
  /** Works only at branches the caller manages (branch level). */
  solelyMine: boolean;
  canEdit: boolean;
  canDeactivate: boolean;
  /** Whole-business removal. Branch-only managers: never. */
  canRemoveEmployee: boolean;
  canReactivate: boolean;
  canReissueActivationLink: boolean;
  /** Pure branch manager looking at a multi-branch employee. */
  showMultiBranchNote: boolean;
  /** Peer manager the caller may not manage — say so in plain words
   *  instead of silently showing no buttons. */
  showPeerManagerNote: boolean;
}

type EmployeePeerLike = Pick<
  EmployeeLike,
  "status" | "isOwner" | "branches" | "isTenantPeerManager" | "isBranchPeerManager"
>;

/** Per-employee action visibility. Owner targets are owner-caller only
 *  (edit/deactivate/remove/reactivate/reissue); nobody acts on themself.
 *  Peer blocks mirror the backend target guard per gate (see matrix
 *  comment above). */
export function employeeActionAccess(
  actor: EmployeeActorAccess,
  employee: EmployeePeerLike,
  isMe: boolean,
): EmployeeActionAccess {
  const mine = branchManagerBranchIds(actor);
  const branchIds = employee.branches.map((b) => b.branchId);
  const worksAtMyBranch = branchIds.some((id) => mine.has(id));
  const worksElsewhere = branchIds.some((id) => !mine.has(id));
  const solelyMine = branchIds.length > 0 && !worksElsewhere;
  const tenantLevel = isTenantEmployeeManager(actor);
  const ownerTargetBlocked = employee.isOwner && !actor.isOwner;
  const actionable = !isMe && !ownerTargetBlocked;
  // Backend flags are already actor-relative (owner actor / self /
  // owner target arrive false); re-checking isOwner keeps a stale or
  // hand-built row from hiding the owner's actions.
  const tenantPeer = !!employee.isTenantPeerManager && !actor.isOwner;
  const branchPeer = !!employee.isBranchPeerManager && !actor.isOwner;
  // Every lifecycle gate passes tenantLevel = the pair to the backend
  // target guard (F-01). A branch peer is therefore blocked only where
  // the caller is acting at branch level.
  const peerBlockedPairGate = tenantPeer || (branchPeer && !tenantLevel);
  return {
    worksAtMyBranch,
    worksElsewhere,
    solelyMine,
    canEdit: actionable && (tenantLevel || solelyMine) && !peerBlockedPairGate,
    canDeactivate:
      actionable &&
      !employee.isOwner &&
      employee.status !== "suspended" &&
      (tenantLevel || solelyMine) &&
      !peerBlockedPairGate,
    canRemoveEmployee: actionable && !employee.isOwner && tenantLevel && !tenantPeer,
    canReactivate: actionable && employee.status === "suspended" && tenantLevel && !tenantPeer,
    canReissueActivationLink:
      actionable &&
      employee.status === "pending" &&
      (tenantLevel || solelyMine) &&
      !peerBlockedPairGate,
    showMultiBranchNote: !tenantLevel && worksAtMyBranch && worksElsewhere,
    showPeerManagerNote:
      actionable &&
      (tenantPeer
        ? tenantLevel || solelyMine || hasTenant(actor, PERM.tenantsMembersManage) ||
          hasTenant(actor, PERM.accessAssignmentsManage)
        : branchPeer && !tenantLevel && worksAtMyBranch),
  };
}

/** Remove-from-this-branch visibility (the branch manager's only
 *  removal). Backend (F-01): tenant pair, or branch-scope
 *  assignments.manage for this branch — a tenant assignments-only role
 *  is NOT tenant level here. Tenant peer denied to every non-owner;
 *  branch peer denied unless the caller is tenant-pair level. */
export function canRemoveFromBranch(
  actor: EmployeeActorAccess,
  employee: EmployeePeerLike,
  branchId: string,
): boolean {
  return (
    !employee.isOwner &&
    employee.status !== "suspended" &&
    employee.branches.some((b) => b.branchId === branchId) &&
    (isTenantEmployeeManager(actor) ||
      hasInBranchScope(actor, PERM.accessAssignmentsManage, branchId)) &&
    (actor.isOwner ||
      (!employee.isTenantPeerManager &&
        (isTenantEmployeeManager(actor) || !employee.isBranchPeerManager)))
  );
}

/** Change-job / add-to-branch visibility for one employee. A tenant
 *  peer's branch jobs are owner-only; a branch peer's non-managing
 *  jobs may still be changed by a branch manager (the managing job
 *  itself stays locked in the dialog — backend net-change rule). */
export function canChangeEmployeeBranchJob(
  actor: EmployeeActorAccess,
  employee: EmployeePeerLike,
  branchId: string,
): boolean {
  return (
    !employee.isOwner &&
    employee.status !== "suspended" &&
    (actor.isOwner || !employee.isTenantPeerManager) &&
    canChangeBranchJob(actor, branchId)
  );
}

/** Add an EXISTING business member to this branch (UX-034, D-153 R-02
 *  assignable-members). This is the branch manager's staffing path: the
 *  branch-filtered employee list only shows people already at the
 *  branch, so without it an existing employee at another branch (or
 *  with no branch yet) is unreachable to them. Whole-business employee
 *  managers (owner / store manager — the tenant pair) already reach
 *  everyone through the employee list and its Add-to-another-branch
 *  flow, so their screens are unchanged and this is not offered to
 *  them. A tenant assignments-only delegate passes the same server
 *  gate (fresh access.assignments.manage, whole-business or this
 *  branch) and has the same blind spot, so they are included. The
 *  server guard is unchanged and still decides peer/limit refusals. */
export function canAddExistingMemberToBranch(
  actor: EmployeeActorAccess,
  branchId: string,
): boolean {
  return (
    !actor.isOwner &&
    !isTenantEmployeeManager(actor) &&
    canChangeBranchJob(actor, branchId)
  );
}

export interface AssignableMemberLike {
  userId: string;
  displayName?: string | null;
  isTenantOwner: boolean;
}

/** Who the add-existing picker may offer: never the owner (branch jobs
 *  are never given to an owner here — same rule as Change job), never
 *  yourself, and never someone who already works at this branch (the
 *  assignment write replaces their whole job set at the branch, so
 *  re-adding them would silently drop jobs; Change job is their
 *  path). Server order (by name) is preserved. */
export function assignableCandidates<T extends AssignableMemberLike>(
  members: readonly T[],
  opts: { currentStaffIds: ReadonlySet<string>; myUserId?: string | null },
): T[] {
  return members.filter(
    (m) =>
      !m.isTenantOwner && m.userId !== opts.myUserId && !opts.currentStaffIds.has(m.userId),
  );
}

/** Picker search over the name the backend sends (no contacts exist
 *  in this list to search by). */
export function filterAssignableMembers<T extends AssignableMemberLike>(
  members: readonly T[],
  search: string,
): T[] {
  const q = search.trim().toLowerCase();
  if (!q) return [...members];
  return members.filter((m) => memberLabel(m).toLowerCase().includes(q));
}

/** Owner count for last-owner UI, from an UNFILTERED employee list only.
 *  Null = not known (list not loaded / caller cannot read it): the UI
 *  must not claim "last owner" then — the server refusal decides. A
 *  branch-filtered list must never be passed here. */
export function knownOwnerCount(
  unfilteredEmployees: readonly Pick<EmployeeLike, "isOwner">[] | null | undefined,
): number | null {
  if (!unfilteredEmployees) return null;
  return unfilteredEmployees.filter((e) => e.isOwner).length;
}

// ---------------------------------------------------------------------------
// Edit employee (D-154 review M6): contacts are withheld from branch-level
// callers (mobile arrives null). Editing must then be name-only — the
// mobile field is disabled/omitted and the PATCH omits mobile, so a name
// fix can never force a global mobile (login identity) change. A mobile
// that is shown but unchanged is likewise omitted.
// ---------------------------------------------------------------------------

export interface EmployeeEditInput {
  displayName: string;
  mobile: string;
}

export interface EmployeeEditPayload {
  displayName: string;
  mobile?: string;
}

/** True when the backend withheld the mobile from this caller. */
export function mobileWithheld(employee: Pick<EmployeeLike, "mobile">): boolean {
  return !employee.mobile?.trim();
}

export function validateEmployeeEdit(
  employee: Pick<EmployeeLike, "mobile">,
  input: EmployeeEditInput,
): { displayName?: string; mobile?: string } {
  const errors: { displayName?: string; mobile?: string } = {};
  const name = input.displayName.trim();
  if (!name) errors.displayName = "Please write their name";
  else if (name.length > 200) errors.displayName = "Their name can be at most 200 characters";
  if (!mobileWithheld(employee)) {
    const mobile = input.mobile.trim();
    if (mobile !== employee.mobile?.trim()) {
      if (!mobile) errors.mobile = "Please write their mobile number";
      else if (!isValidPakistaniMobile(mobile))
        errors.mobile = "Use a Pakistani mobile number, like 0300 1234567";
    }
  }
  return errors;
}

/** Partial PATCH body: mobile present only when it was shown to the
 *  caller and actually changed. */
export function employeeEditPayload(
  employee: Pick<EmployeeLike, "mobile">,
  input: EmployeeEditInput,
): EmployeeEditPayload {
  const payload: EmployeeEditPayload = { displayName: input.displayName.trim() };
  const mobile = input.mobile.trim();
  if (!mobileWithheld(employee) && mobile && mobile !== employee.mobile?.trim())
    payload.mobile = mobile;
  return payload;
}
