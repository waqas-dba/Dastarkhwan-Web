/**
 * Platform portal scope (owner directive 2026-12-10): the portal is
 * permission-true — a limited platform role sees only the screens its
 * backend permissions open, grouped around the admin's jobs:
 *   Today      — daily work: payments to review, dues to chase
 *   Businesses — tenants, their subscriptions, custom domains
 *   Setup      — plans, features, payment instructions
 *   Control    — staff members & roles, users, audit, operations
 *   Danger     — irreversible erasure, kept apart
 *
 * Every requirement below is the exact permission the screen's own API
 * enforces (RequirePlatformScopePermission / identity admin operation),
 * read from the backend endpoint maps — never a guess:
 *   tenants.platform            GET  /platform/tenants
 *   tenants.create              POST /platform/tenants
 *   platform.support.read       tenant detail/store/orders, domains, operations health
 *   platform.subscriptions.manage  plans/features/subscriptions/payments/dues/instructions
 *   platform.subscriptions.audit   GET /platform/subscriptions/audit
 *   access.roles.read           GET /platform/access/roles + /permissions
 *   access.roles.manage         role create/update/permissions/delete
 *   access.assignments.read     GET user roles, member lookup;
 *                               + identity.users.read = GET member list
 *   access.assignments.manage   PUT user roles
 *   platform.members.manage     add/remove platform member;
 *                               + identity.users.create +
 *                               access.assignments.manage = POST /platform/staff
 *   access.audit.read           GET /platform/access/audit
 *   identity.users.read         GET /platform/users (+ deletion requests)
 *   identity.users.update       PUT user, MFA reset/enrollment token
 *   identity.users.delete       DELETE user, execute account deletion
 *   platform.orders.data_erasure POST /platform/orders/data-erasure
 *
 * The caller's own permissions come from GET /platform/access/me (the
 * platform counterpart of /access/me). Until that answers, nothing
 * permission-gated is shown — fail-closed, never flash the full portal.
 */
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api/client";
import { getPlatformToken } from "@/lib/auth/session";

export const P = {
  tenantsPlatform: "tenants.platform",
  tenantsCreate: "tenants.create",
  tenantsManageStatus: "tenants.manage_status",
  tenantsDelete: "tenants.delete",
  supportRead: "platform.support.read",
  subscriptionsManage: "platform.subscriptions.manage",
  subscriptionsAudit: "platform.subscriptions.audit",
  rolesRead: "access.roles.read",
  rolesManage: "access.roles.manage",
  assignmentsRead: "access.assignments.read",
  assignmentsManage: "access.assignments.manage",
  membersManage: "platform.members.manage",
  accessAuditRead: "access.audit.read",
  usersRead: "identity.users.read",
  usersCreate: "identity.users.create",
  usersUpdate: "identity.users.update",
  usersDelete: "identity.users.delete",
  dataErasure: "platform.orders.data_erasure",
} as const;

export interface PlatformMe {
  isMember: boolean;
  isOwner: boolean;
  permissions: string[];
  roles: string[];
}

/** The signed-in staff member's own effective platform access. */
export function usePlatformAccess() {
  const query = useQuery({
    queryKey: ["platform", "access", "me"],
    queryFn: () => apiRequest<PlatformMe>("/platform/access/me", { auth: "platform" }),
    // The platform token is memory-only by design (session.ts §17.1);
    // a reload/direct URL starts with none: don't fire a tokenless call —
    // the shell first probes the remember-me cookie refresh (gated to
    // /platform* paths), and this query enables once a token exists.
    enabled: !!getPlatformToken(),
    staleTime: 30_000,
  });
  const permissions = new Set(query.data?.permissions ?? []);
  const can = (permission: string) => !!query.data?.isMember && permissions.has(permission);
  return { ...query, can, permissions, roles: query.data?.roles ?? [] };
}

export type Can = (permission: string) => boolean;

export interface PlatformNavItem {
  to: string;
  label: string;
  /** Any one of these opens the screen; empty = every platform member. */
  anyOf: string[];
  end?: boolean;
}

export interface PlatformNavGroup {
  label: string;
  items: PlatformNavItem[];
}

export const PLATFORM_NAV: PlatformNavGroup[] = [
  {
    label: "Today",
    items: [
      { to: "/platform", label: "Overview", anyOf: [], end: true },
      { to: "/platform/payments", label: "Payments to review", anyOf: [P.subscriptionsManage] },
      { to: "/platform/dues", label: "Dues to chase", anyOf: [P.subscriptionsManage] },
    ],
  },
  {
    label: "Businesses",
    items: [
      { to: "/platform/tenants", label: "Tenants", anyOf: [P.tenantsPlatform] },
      { to: "/platform/subscriptions", label: "Subscriptions", anyOf: [P.subscriptionsManage] },
      { to: "/platform/domains", label: "Domains", anyOf: [P.supportRead] },
    ],
  },
  {
    label: "Setup",
    items: [
      { to: "/platform/plans", label: "Plans", anyOf: [P.subscriptionsManage] },
      { to: "/platform/features", label: "Features", anyOf: [P.subscriptionsManage] },
      { to: "/platform/instructions", label: "Payment instructions", anyOf: [P.subscriptionsManage] },
    ],
  },
  {
    label: "Control",
    items: [
      {
        to: "/platform/members",
        label: "Members & roles",
        anyOf: [P.rolesRead, P.assignmentsRead, P.membersManage],
      },
      { to: "/platform/users", label: "Users", anyOf: [P.usersRead] },
      { to: "/platform/audit", label: "Audit", anyOf: [P.subscriptionsAudit, P.accessAuditRead, P.usersRead] },
      { to: "/platform/operations", label: "Operations", anyOf: [P.supportRead] },
      { to: "/platform/guide", label: "Guide", anyOf: [] },
    ],
  },
  {
    label: "Danger",
    items: [{ to: "/platform/erasure", label: "Danger zone", anyOf: [P.dataErasure] }],
  },
];

export function itemVisible(item: PlatformNavItem, can: Can): boolean {
  return item.anyOf.length === 0 || item.anyOf.some(can);
}

/** Groups with at least one visible item, in job order. */
export function visiblePlatformNav(can: Can): PlatformNavGroup[] {
  return PLATFORM_NAV.map((g) => ({ ...g, items: g.items.filter((i) => itemVisible(i, can)) })).filter(
    (g) => g.items.length > 0,
  );
}

/**
 * Direct-URL guard: the same requirements as the nav. Tenant detail is a
 * support read (platform.support.read), even though it hangs under the
 * tenants list (tenants.platform) — the backend gates them differently,
 * so the UI must too. Returns null for Overview/unknown paths.
 */
const ROUTE_REQUIREMENTS: { prefix: string; anyOf: string[] }[] = [
  { prefix: "/platform/payments", anyOf: [P.subscriptionsManage] },
  { prefix: "/platform/dues", anyOf: [P.subscriptionsManage] },
  { prefix: "/platform/tenants/", anyOf: [P.supportRead] },
  { prefix: "/platform/tenants", anyOf: [P.tenantsPlatform] },
  { prefix: "/platform/subscriptions", anyOf: [P.subscriptionsManage] },
  { prefix: "/platform/domains", anyOf: [P.supportRead] },
  { prefix: "/platform/plans", anyOf: [P.subscriptionsManage] },
  { prefix: "/platform/features", anyOf: [P.subscriptionsManage] },
  { prefix: "/platform/instructions", anyOf: [P.subscriptionsManage] },
  { prefix: "/platform/members", anyOf: [P.rolesRead, P.assignmentsRead, P.membersManage] },
  { prefix: "/platform/users", anyOf: [P.usersRead] },
  { prefix: "/platform/audit", anyOf: [P.subscriptionsAudit, P.accessAuditRead, P.usersRead] },
  { prefix: "/platform/operations", anyOf: [P.supportRead] },
  { prefix: "/platform/erasure", anyOf: [P.dataErasure] },
];

export function platformRouteAllowed(pathname: string, can: Can): boolean {
  const match = ROUTE_REQUIREMENTS.filter(
    (r) => pathname === r.prefix || pathname.startsWith(r.prefix.endsWith("/") ? r.prefix : `${r.prefix}/`),
  ).sort((a, b) => b.prefix.length - a.prefix.length)[0];
  if (!match) return true;
  return match.anyOf.some(can);
}

/** First screen this person can actually open (for guard redirects). */
export function firstAllowedPath(can: Can): string {
  for (const group of visiblePlatformNav(can)) {
    const item = group.items.find((i) => i.to !== "/platform" && i.to !== "/platform/guide");
    if (item) return item.to;
  }
  return "/platform";
}

// ---------------------------------------------------------------------------
// Validate-first helpers mirroring backend rules exactly.
// ---------------------------------------------------------------------------

const GUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** Backend ids are GUIDs; a malformed id is refused before any request. */
export function isGuid(value: string): boolean {
  return GUID_RE.test(value.trim()) && !/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(value.trim());
}

/** TenantValidation.MaxNameLength = 200 (CreateTenantRequestValidator). */
export function tenantNameError(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "A tenant name is required.";
  if (trimmed.length > 200) return "The tenant name is too long (max 200 characters).";
  return null;
}

/** AccessValidation: role name ≤ 100, description ≤ 500. */
export function roleNameError(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "A role name is required.";
  if (trimmed.length > 100) return "The role name is too long (max 100 characters).";
  return null;
}

export function roleDescriptionError(description: string): string | null {
  return description.trim().length > 500
    ? "The description is too long (max 500 characters)."
    : null;
}

// ---------------------------------------------------------------------------
// Permission truth (backend inventory §2.1/§4.1): four declared permissions
// enforce nothing anywhere. A role editor must never offer them as toggles
// that do nothing, so they are hidden there (and stripped on save).
// billing.view is enforced now (it gates customers/reports), so it is
// offerable again. The catalogue row's isEnforced flag wins when the
// backend sends it; this list is only the fallback for a catalogue that
// predates the flag.
// ---------------------------------------------------------------------------

export const UNENFORCED_PERMISSIONS: ReadonlySet<string> = new Set([
  "sales.create",
  "sales.refund",
  "products.view",
  "products.manage",
]);

export function isEnforcedPermission(permission: string, catalogueFlag?: boolean): boolean {
  if (typeof catalogueFlag === "boolean") return catalogueFlag;
  return !UNENFORCED_PERMISSIONS.has(permission);
}

/** Plain names from the backend permission catalogue descriptions (§2.1).
 *  The raw key is always shown beside the plain name in the editor. */
const PERMISSION_PLAIN_NAMES: Record<string, string> = {
  "access.roles.read": "View roles and the permission list",
  "access.roles.manage": "Create, change and delete roles",
  "access.assignments.read": "View which roles a person holds",
  "access.assignments.manage": "Give and remove roles",
  "access.audit.read": "View history of role and permission changes",
  "platform.members.manage": "Add or remove platform members",
  "identity.users.read": "View user accounts",
  "identity.users.create": "Create user accounts",
  "identity.users.update": "Edit user accounts",
  "identity.users.delete": "Delete user accounts",
  "tenants.read": "View tenants",
  "tenants.create": "Create tenants",
  "tenants.update": "Edit tenants",
  "tenants.manage_status": "Activate, suspend, archive and restore tenants",
  "tenants.delete": "Permanently delete archived tenants",
  "tenants.settings.read": "View tenant settings",
  "tenants.settings.update": "Change tenant settings",
  "tenants.members.read": "View tenant members",
  "tenants.members.manage": "Add and remove tenant members",
  "tenants.audit.read": "View tenant audit log",
  "tenants.platform": "Act across all tenants",
  "subscription.view": "View plans and billing history",
  "subscription.manage": "Request subscription changes and renewals",
  "subscription.payments.submit": "Submit a manual subscription payment",
  "platform.subscriptions.manage": "Manage plans and tenant agreements",
  "platform.subscriptions.audit": "View subscription admin audit",
  "platform.orders.data_erasure": "Erase tenant customer order data",
  "platform.support.read": "Read tenant, store and orders for support (read-only)",
  "store.view": "View store profile and audit",
  "store.manage": "Create and manage the store",
  "catalog.view": "View products, menus and catalog audit",
  "catalog.manage": "Manage products, menus, prices and publishing",
  "orders.view": "See orders",
  "orders.create": "Create orders",
  "orders.update": "Change orders",
  "orders.discount": "Apply an order discount",
  "discounts.approve": "Approve discounts above the standard limit",
  "kitchen.view": "See the kitchen queue",
  "kitchen.update": "Update kitchen item status",
  "tables.view": "See tables",
  "tables.manage": "Create and edit tables",
  "payments.confirm": "Confirm payment received",
  "billing.view": "See customers and sales reports",
};

export function permissionPlainName(permission: string, catalogueDescription?: string | null): string {
  return catalogueDescription?.trim() || PERMISSION_PLAIN_NAMES[permission] || permission;
}
