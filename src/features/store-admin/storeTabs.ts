import { PERM } from "@/lib/permissions";
import type { PermissionRequirement } from "@/app/nav";

/**
 * Store workspace (B2, UX-011/025/027/030 partial): the seven old store
 * routes live as tabs of one workspace at /app/store?tab=…. This module is
 * the single source for tab identity, tab requirements and old-route
 * redirects, so nav, the direct-URL guard, the router and the workspace
 * cannot drift apart.
 *
 * Role matrix is unchanged from the seven routes: every tab needs
 * whole-business store.manage, except Tables & QR, which keeps its
 * backend any-of (tables.manage OR store.manage, not tenant-only) so a
 * branch manager who could set up tables before still can — and still
 * sees no other tab. Branches keep their shipped routes (store.view).
 */
export type StoreTabKey =
  | "overview"
  | "details"
  | "branches"
  | "online"
  | "delivery"
  | "tables-qr"
  | "domain"
  | "look"
  | "boundary"
  | "business";

export interface StoreTab {
  key: StoreTabKey;
  label: string;
  requirement: PermissionRequirement;
  /** Whole-shop scope applies (branch tabs name their editing branch
   *  inside the tab instead). */
  wholeShop: boolean;
  /** Visible tab group (owner-approved grouping): Identity / Selling /
   *  Branches / Business. */
  group: "Identity" | "Selling" | "Branches" | "Business";
  /** The ONE scope line the workspace header shows for this tab. */
  scope: string;
}

const WHOLE_SHOP_MANAGE: PermissionRequirement = {
  allOf: [PERM.storeManage],
  tenantOnly: true,
};

export const STORE_TABS: StoreTab[] = [
  { key: "overview", label: "Overview", requirement: WHOLE_SHOP_MANAGE, wholeShop: true, group: "Identity", scope: "Whole shop" },
  { key: "details", label: "Profile", requirement: WHOLE_SHOP_MANAGE, wholeShop: true, group: "Identity", scope: "Whole shop" },
  {
    key: "branches",
    label: "Branches",
    requirement: { allOf: [PERM.storeView] },
    wholeShop: false,
    group: "Branches",
    scope: "Branches you can see — open one to edit it",
  },
  { key: "online", label: "Online shop", requirement: WHOLE_SHOP_MANAGE, wholeShop: true, group: "Identity", scope: "Whole shop" },
  {
    // One home for delivery on/off + fee (branch delivery areas stay
    // on the branch page). Branch managers keep access via
    // branches.manage, exactly as the old branch Delivery tab allowed.
    key: "delivery",
    label: "Delivery on/off & fee",
    requirement: { anyOf: [PERM.storeManage, PERM.branchesManage] },
    wholeShop: false,
    group: "Selling",
    scope: "Editing branch: one branch at a time",
  },
  {
    key: "tables-qr",
    label: "Table setup",
    requirement: { anyOf: [PERM.tablesManage, PERM.storeManage] },
    wholeShop: false,
    group: "Selling",
    scope: "Editing branch: one branch at a time",
  },
  { key: "domain", label: "Own web address", requirement: WHOLE_SHOP_MANAGE, wholeShop: true, group: "Identity", scope: "Whole shop" },
  { key: "look", label: "Look & colours", requirement: WHOLE_SHOP_MANAGE, wholeShop: true, group: "Identity", scope: "Whole shop" },
  { key: "boundary", label: "Building boundary", requirement: WHOLE_SHOP_MANAGE, wholeShop: true, group: "Selling", scope: "Whole shop — one boundary for every branch" },
  { key: "business", label: "Business", requirement: WHOLE_SHOP_MANAGE, wholeShop: true, group: "Business", scope: "Whole business" },
];

const GROUP_ORDER = ["Identity", "Selling", "Branches", "Business"] as const;
/** Tabs in visible group order (stable within a group). */
export function groupedStoreTabs(tabs: StoreTab[]): StoreTab[] {
  return [...tabs].sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group));
}

export function storeTab(key: string | null | undefined): StoreTab | null {
  return STORE_TABS.find((t) => t.key === key) ?? null;
}

/** Canonical workspace URL for a tab (extra params like branchId kept). */
export function storeTabUrl(key: StoreTabKey, extra?: Record<string, string>): string {
  const params = new URLSearchParams({ tab: key, ...(extra ?? {}) });
  return `/app/store?${params.toString()}`;
}

/**
 * Old store routes → workspace tab. Every old route redirects (never
 * 404s); other query params (branchId on tables/orders deep links) are
 * preserved. Returns null for paths that are not old store routes —
 * including /app/store itself and branch detail routes.
 */
const OLD_STORE_ROUTES: Record<string, StoreTabKey> = {
  // Branches canonical home is the Shop tab (owner-approved); the old
  // standalone list route redirects there, preserving query context.
  // Branch detail routes (/app/store/branches/:id/…) stay canonical.
  "/app/store/branches": "branches",
  "/app/store/details": "details",
  "/app/store/online": "online",
  "/app/store/storefront": "look",
  "/app/store/domains": "domain",
  "/app/store/tables-qr": "tables-qr",
};

/** Tax & charges moved to Settings > My shop (admin IA); branch payment
 *  ways stayed on the branch page. Old tab/route land on the tax home. */
export const TAX_SETTINGS_URL = "/app/settings?section=shop";

export function storeTabRedirect(pathname: string, search: string): string | null {
  if (pathname === "/app/store/orders-payments") return TAX_SETTINGS_URL;
  const tab = OLD_STORE_ROUTES[pathname];
  if (!tab) return null;
  const incoming = new URLSearchParams(search);
  incoming.delete("tab");
  const params = new URLSearchParams({ tab });
  incoming.forEach((value, key) => params.append(key, value));
  return `/app/store?${params.toString()}`;
}

/** Requirement for the workspace URL itself, by ?tab=. A named tab keeps
 *  exactly its old route's requirement. No tab / unknown tab: anyone who
 *  may open at least one tab may enter — the workspace lands them on
 *  their first permitted tab (a tables-only manager reaches Tables & QR
 *  from bare /app/store instead of a refusal). This widens nothing: the
 *  anyOf is tables.manage OR store.manage, and tab visibility inside
 *  still filters whole-shop tabs on whole-business store.manage. */
export function storeWorkspaceRequirement(search: string): PermissionRequirement {
  const tab = storeTab(new URLSearchParams(search).get("tab"));
  return tab
    ? tab.requirement
    : { anyOf: [PERM.tablesManage, PERM.storeManage, PERM.branchesManage] };
}

/** Props every tab page accepts when embedded in the workspace: the
 *  workspace owns the leave guard (per-tab dirty state, edits survive a
 *  tab switch), so an embedded page must not run its own router blocker
 *  — that would prompt "leave and lose" on a mere tab switch. Standalone
 *  rendering (tests, shims) keeps the page's own guard. */
export interface StoreTabPageProps {
  embedded?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  /** Inside a branch workspace tab (B3): the branch is fixed, so the
   *  page renders no branch picker and never moves the shell working
   *  branch. Undefined in the Shop tab, where the picker is synced to
   *  the working branch (see lib/branch/branchPicker). */
  fixedBranchId?: string;
  /** Branch (or shop) Closed: present read-only instead of editors the
   *  backend would refuse with 409. */
  readOnly?: boolean;
}
