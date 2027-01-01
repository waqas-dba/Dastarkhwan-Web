/**
 * Platform portal scope (owner directive 2026-12-10): the portal is
 * permission-true — a limited platform role sees only the screens its
 * backend permissions open. Admin IA (2026-12-19): six destinations —
 * Overview / Tenants / Plans / Money / Platform access / Settings —
 * each with permission-true views (tabs) inside it. The old fifteen
 * routes redirect to their section + view, preserving the query string,
 * so no deep link or capability is lost. Money views are filtered
 * queues; the one authoritative place to change a tenant's money is
 * that tenant's Subscription tab.
 *
 * Every requirement below is the exact permission the screen's own API
 * enforces (RequirePlatformScopePermission / identity admin operation),
 * read from the backend endpoint maps — never a guess:
 *   tenants.platform            GET  /platform/tenants
 *   tenants.create              POST /platform/tenants
 *   platform.support.read       tenant detail/store/orders, domains, operations health
 *   platform.subscriptions.manage  plans/features/subscriptions/payments/dues/instructions
 *   platform.commission.manage     commission writes (reads: either money key, BILL-02 §10.2)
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
 *   platform.feature_flags.manage  /platform/feature-flags (VER-02)
 *
 * The caller's own permissions come from GET /platform/access/me (the
 * platform counterpart of /access/me). Until that answers, nothing
 * permission-gated is shown — fail-closed, never flash the full portal.
 */
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api/client";
import { getPlatformToken } from "@/lib/auth/session";

// Old-route redirect lives in platformLegacyRedirect.ts so the
// entry-chunk router does not drag PLATFORM_SECTIONS into customer
// first load. The test pins that table against PLATFORM_SECTIONS.
export { platformLegacyRedirect } from "./platformLegacyRedirect";

export const P = {
  tenantsPlatform: "tenants.platform",
  tenantsCreate: "tenants.create",
  tenantsManageStatus: "tenants.manage_status",
  tenantsDelete: "tenants.delete",
  supportRead: "platform.support.read",
  subscriptionsManage: "platform.subscriptions.manage",
  commissionManage: "platform.commission.manage",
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
  featureFlagsManage: "platform.feature_flags.manage",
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

export interface PlatformView {
  /** ?view= value; the first view of a section is its default (no param). */
  key: string;
  label: string;
  /** Any one of these opens the view; empty = every platform member. */
  anyOf: string[];
  /** Old route that redirects here (deep links keep working). */
  legacyPath?: string;
}

export interface PlatformSection {
  key: string;
  to: string;
  label: string;
  end?: boolean;
  views: PlatformView[];
}

export const PLATFORM_SECTIONS: PlatformSection[] = [
  {
    key: "overview", to: "/platform", label: "Overview", end: true,
    views: [
      { key: "overview", label: "Needs you", anyOf: [] },
      { key: "operations", label: "System health", anyOf: [P.supportRead], legacyPath: "/platform/operations" },
    ],
  },
  {
    key: "requests", to: "/platform/requests", label: "Requests",
    views: [
      { key: "requests", label: "Requests", anyOf: [P.subscriptionsManage] },
    ],
  },
  {
    key: "tenants", to: "/platform/tenants", label: "Tenants",
    views: [
      { key: "tenants", label: "All tenants", anyOf: [P.tenantsPlatform] },
      { key: "domains", label: "Domains", anyOf: [P.supportRead], legacyPath: "/platform/domains" },
    ],
  },
  {
    key: "plans", to: "/platform/plans", label: "Plans",
    views: [
      { key: "plans", label: "Plans", anyOf: [P.subscriptionsManage] },
      { key: "features", label: "Plan features", anyOf: [P.subscriptionsManage], legacyPath: "/platform/features" },
    ],
  },
  {
    key: "money", to: "/platform/money", label: "Money",
    views: [
      { key: "payments", label: "Payment verification", anyOf: [P.subscriptionsManage], legacyPath: "/platform/payments" },
      { key: "dues", label: "Dues to chase", anyOf: [P.subscriptionsManage], legacyPath: "/platform/dues" },
      { key: "subscriptions", label: "All subscriptions", anyOf: [P.subscriptionsManage], legacyPath: "/platform/subscriptions" },
      // BILL-09: commission reads open with either money key (§10.2).
      { key: "commission", label: "Commission", anyOf: [P.subscriptionsManage, P.commissionManage] },
    ],
  },
  {
    key: "access", to: "/platform/access", label: "Platform access",
    views: [
      { key: "members", label: "Staff & roles", anyOf: [P.rolesRead, P.assignmentsRead, P.membersManage], legacyPath: "/platform/members" },
      { key: "users", label: "Users", anyOf: [P.usersRead], legacyPath: "/platform/users" },
      { key: "activity", label: "Activity", anyOf: [P.subscriptionsAudit, P.accessAuditRead, P.usersRead], legacyPath: "/platform/audit" },
    ],
  },
  {
    key: "settings", to: "/platform/settings", label: "Settings",
    views: [
      { key: "instructions", label: "How tenants pay", anyOf: [P.subscriptionsManage], legacyPath: "/platform/instructions" },
      { key: "feature-flags", label: "Feature flags", anyOf: [P.featureFlagsManage], legacyPath: "/platform/feature-flags" },
      { key: "erasure", label: "Danger zone", anyOf: [P.dataErasure], legacyPath: "/platform/erasure" },
    ],
  },
];

export interface PlatformNavItem {
  to: string;
  label: string;
  end?: boolean;
}

export function viewVisible(view: PlatformView, can: Can): boolean {
  return view.anyOf.length === 0 || view.anyOf.some(can);
}

export function visibleViews(section: PlatformSection, can: Can): PlatformView[] {
  return section.views.filter((v) => viewVisible(v, can));
}

/** The destinations, permission-true: a section shows only when at
 *  least one of its views opens for this person (Overview always). */
export function visiblePlatformNav(can: Can): PlatformNavItem[] {
  return PLATFORM_SECTIONS
    .filter((s) => visibleViews(s, can).length > 0)
    .map((s) => ({ to: s.to, label: s.label, end: s.end }));
}

export function platformSectionFor(pathname: string): PlatformSection | null {
  if (pathname === "/platform") return PLATFORM_SECTIONS[0]!;
  return PLATFORM_SECTIONS.find(
    (s) => s.to !== "/platform" && (pathname === s.to || pathname.startsWith(`${s.to}/`)),
  ) ?? null;
}

/** Canonical URL for a section view (default view carries no ?view=). */
export function platformViewUrl(section: PlatformSection, viewKey: string): string {
  return viewKey === section.views[0]!.key
    ? section.to
    : `${section.to}?view=${encodeURIComponent(viewKey)}`;
}

/**
 * Direct-URL guard: the same requirements as the nav/views. Tenant
 * detail is a support read (platform.support.read), even though it
 * hangs under the tenants list (tenants.platform) — the backend gates
 * them differently, so the UI must too. The one widening (BILL-09
 * P1.2): platform.commission.manage may open the same URL, but the
 * page then renders ONLY the commission card and never fires the
 * support-gated detail/orders/domains requests (the backend detail
 * endpoint stays support.read-only; commission endpoints authorize
 * the commission key themselves). Legacy paths keep their own
 * view's requirement, so a redirect never widens access. A section URL
 * with a named ?view= needs that view; without one, any visible view
 * opens it (the section lands on the first view this person may see).
 */
export function platformRouteAllowed(pathname: string, can: Can, search = ""): boolean {
  if (/^\/platform\/tenants\/.+/.test(pathname))
    return [P.supportRead, P.commissionManage].some(can);
  for (const section of PLATFORM_SECTIONS) {
    const legacy = section.views.find((v) => v.legacyPath === pathname);
    if (legacy) return viewVisible(legacy, can);
  }
  const section = platformSectionFor(pathname);
  if (!section) return true;
  const wanted = new URLSearchParams(search).get("view");
  const view = wanted ? section.views.find((v) => v.key === wanted) : undefined;
  if (view) return viewVisible(view, can);
  return visibleViews(section, can).length > 0;
}

/** First screen this person can actually open (for guard redirects). */
export function firstAllowedPath(can: Can): string {
  // Waiting requests are the daily job: a subscriptions manager
  // lands on the Requests inbox.
  if (can(P.subscriptionsManage)) return "/platform/requests";
  if (can(P.commissionManage)) return "/platform/money?view=commission";
  for (const section of PLATFORM_SECTIONS) {
    if (section.key === "overview") continue;
    const view = visibleViews(section, can)[0];
    if (view) return platformViewUrl(section, view.key);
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
  "platform.commission.manage": "Manage commission",
  "platform.subscriptions.audit": "View subscription admin audit",
  "platform.orders.data_erasure": "Erase tenant customer order data",
  "platform.support.read": "Read tenant, store and orders for support (read-only)",
  "platform.feature_flags.manage": "Manage feature flags and the emergency stop",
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
