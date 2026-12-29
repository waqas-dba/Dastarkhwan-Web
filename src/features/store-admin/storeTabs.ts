import { PERM } from "@/lib/permissions";
import type { PermissionRequirement } from "@/app/nav";

// Old-route redirect lives in storeTabRedirect.ts so the entry-chunk
// router does not drag this tab table into customer first load.
export { storeTabRedirect, TAX_SETTINGS_URL } from "./storeTabRedirect";

/**
 * Store workspace (B2, UX-011/025/027/030 partial): the seven old store
 * routes live as tabs of one workspace at /app/store?tab=…. This module is
 * the single source for tab identity, tab requirements and old-route
 * redirects, so nav, the direct-URL guard, the router and the workspace
 * cannot drift apart.
 *
 * Role matrix is unchanged from the seven routes: every tab needs
 * whole-business store.manage, except Tables & QR codes, which keeps its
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
  | "policies"
  | "look"
  | "boundary"
  | "tax"
  | "business";

export interface StoreTab {
  key: StoreTabKey;
  label: string;
  requirement: PermissionRequirement;
  /** Whole-shop scope applies (branch tabs name their editing branch
   *  inside the tab instead). */
  wholeShop: boolean;
  /** Visible semantic group: Overview / Storefront / Branches / Fulfilment / Billing / Business. */
  group: "Overview" | "Storefront" | "Branches" | "Fulfilment" | "Billing" | "Business";
  /** The ONE scope line the workspace header shows for this tab. */
  scope: string;
}

const WHOLE_SHOP_MANAGE: PermissionRequirement = {
  allOf: [PERM.storeManage],
  tenantOnly: true,
};

export const STORE_TABS: StoreTab[] = [
  { key: "overview", label: "Shop overview", requirement: WHOLE_SHOP_MANAGE, wholeShop: true, group: "Overview", scope: "Whole shop" },
  { key: "details", label: "Shop profile", requirement: WHOLE_SHOP_MANAGE, wholeShop: true, group: "Overview", scope: "Whole shop" },
  {
    key: "branches",
    label: "Branches",
    requirement: { allOf: [PERM.storeView] },
    wholeShop: false,
    group: "Branches",
    scope: "Branches you can see — open one to edit it",
  },
  { key: "online", label: "Shop link & sharing", requirement: WHOLE_SHOP_MANAGE, wholeShop: true, group: "Storefront", scope: "Whole shop" },
  { key: "look", label: "Look & colours", requirement: WHOLE_SHOP_MANAGE, wholeShop: true, group: "Storefront", scope: "Whole shop" },
  { key: "domain", label: "Own web address", requirement: WHOLE_SHOP_MANAGE, wholeShop: true, group: "Storefront", scope: "Whole shop" },
  { key: "policies", label: "Customer policies", requirement: WHOLE_SHOP_MANAGE, wholeShop: true, group: "Storefront", scope: "Whole shop" },
  {
    // One home for delivery on/off, fee, and delivery areas per branch.
    // Branch managers keep access via branches.manage.
    key: "delivery",
    label: "Delivery settings",
    requirement: { anyOf: [PERM.storeManage, PERM.branchesManage] },
    wholeShop: false,
    group: "Fulfilment",
    scope: "Editing branch: one branch at a time",
  },
  {
    key: "tables-qr",
    label: "Tables & QR codes",
    requirement: { anyOf: [PERM.tablesManage, PERM.storeManage] },
    wholeShop: false,
    group: "Fulfilment",
    scope: "Editing branch: one branch at a time",
  },
  { key: "boundary", label: "Building area", requirement: WHOLE_SHOP_MANAGE, wholeShop: true, group: "Fulfilment", scope: "Whole shop — one building area for every branch" },
  { key: "tax", label: "Tax & charges", requirement: WHOLE_SHOP_MANAGE, wholeShop: true, group: "Billing", scope: "Whole shop — applies to new orders only" },
  { key: "business", label: "Business account", requirement: WHOLE_SHOP_MANAGE, wholeShop: true, group: "Business", scope: "Whole business" },
];

const GROUP_ORDER = ["Overview", "Storefront", "Branches", "Fulfilment", "Billing", "Business"] as const;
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

/** Requirement for the workspace URL itself, by ?tab=. A named tab keeps
 *  exactly its old route's requirement. No tab / unknown tab: anyone who
 *  may open at least one tab may enter — the workspace lands them on
 *  their first permitted tab (a tables-only manager reaches Tables & QR codes
 *  from bare /app/store instead of a refusal). This widens nothing: the
 *  anyOf is tables.manage OR store.manage, and tab visibility inside
 *  still filters whole-shop tabs on whole-business store.manage. */
export function storeWorkspaceRequirement(search: string): PermissionRequirement {
  const tab = storeTab(new URLSearchParams(search).get("tab"));
  return tab
    ? tab.requirement
    : {
        anyOf: [PERM.tablesManage, PERM.branchesManage, PERM.storeView],
        tenantAnyOf: [PERM.storeManage],
      };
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
