import {
  Bell,
  Bike,
  BookOpen,
  Building2,
  ChefHat,
  ClipboardList,
  CreditCard,
  Eye,
  Globe,
  Home,
  Layers,
  Link2,
  LayoutDashboard,
  LayoutGrid,
  ListTree,
  MapPin,
  Palette,
  PencilLine,
  Percent,
  Plus,
  QrCode,
  Receipt,
  Settings as SettingsIcon,
  SquareDashed,
  Store as StoreIcon,
  Tags,
  TrendingUp,
  Truck,
  Upload,
  UserCog,
  Users,
  UtensilsCrossed,
  type LucideIcon,
} from "lucide-react";
import { PERM } from "@/lib/permissions";
import { storeWorkspaceRequirement } from "@/features/store-admin/storeTabs";

/**
 * Permission-true navigation (owner directive 2026-12-10): a screen a person
 * is not assigned to is NOT VISIBLE — hidden, never shown disabled. Every
 * entry below is gated on the permission(s) the destination screen's own API
 * calls enforce (GET /access/me is the source; owner passes everything).
 *
 * Two deliberate narrowings, because the backend permission catalogue is
 * coarser than the screens:
 * - Shop settings ("My shop" except Branches, shop look, web address) gate
 *   on whole-business store.manage (tenantOnly): a branch job must not open
 *   them. Branches read with store.view — branch staff see only their own
 *   authorized branches, edit actions stay store.manage.
 * - Menu building gates on whole-business catalog.manage (the only
 *   permission catalog writes enforce; products.manage is enforced by no
 *   endpoint). The foods list is viewable with catalog.view so branch staff
 *   can see the menu; every change action on it stays catalog.manage.
 * - Customers and Reports: the backend gate is orders.view AND
 *   (billing.view OR tenants.members.read) — billing.view is enforced and
 *   offerable in role editors, so sales reports and the customer book stay
 *   away from waiters and kitchen staff. Direct URLs are guarded by
 *   the same rule, so the screens are unreachable, not just unlisted.
 *   MVP-09: Customers is branch-visible like Reports — branch staff see
 *   only their branch's customers (server-narrowed); book-wide writes
 *   stay tenant-wide on the backend and in the page.
 */
export interface PermissionRequirement {
  /** At least one of these must be held. */
  anyOf?: string[];
  /** At least one of these must be held at whole-business scope. */
  tenantAnyOf?: string[];
  /** Every one of these must be held. */
  allOf?: string[];
  /** Whole-business screens (shop settings, plan & bills, menu building):
   *  a branch-only job must never open them, even if the branch role holds
   *  the same permission name for its branch. Checked against the
   *  tenant-wide set, not the branch union. */
  tenantOnly?: boolean;
}

/** Requirement check with the branch dimension: tenantOnly requirements use
 *  the whole-business checker, everything else the effective (whole-business
 *  ∪ selected branch) checker. */
export function requirementMet(
  can: (permission: string) => boolean,
  canTenant: (permission: string) => boolean,
  requirement?: PermissionRequirement | null,
): boolean {
  if (!requirement) return true;
  const scopeCan = requirement.tenantOnly ? canTenant : can;
  if (requirement.allOf && !requirement.allOf.every((p) => scopeCan(p))) return false;
  const effectiveAny = requirement.anyOf?.some((p) => scopeCan(p)) ?? false;
  const tenantAny = requirement.tenantAnyOf?.some((p) => canTenant(p)) ?? false;
  if (requirement.anyOf || requirement.tenantAnyOf) return effectiveAny || tenantAny;
  return true;
}

export function meetsRequirement(
  can: (permission: string) => boolean,
  requirement?: PermissionRequirement,
): boolean {
  if (!requirement) return true;
  if (requirement.allOf && !requirement.allOf.every((p) => can(p))) return false;
  const effectiveAny = requirement.anyOf?.some((p) => can(p)) ?? false;
  const tenantAny = requirement.tenantAnyOf?.some((p) => can(p)) ?? false;
  if ((requirement.anyOf || requirement.tenantAnyOf) && !effectiveAny && !tenantAny) return false;
  return true;
}

const CUSTOMERS: PermissionRequirement = {
  allOf: [PERM.ordersView],
  anyOf: [PERM.billingView, PERM.tenantsMembersRead],
};
const REPORTS: PermissionRequirement = {
  allOf: [PERM.ordersView],
  anyOf: [PERM.billingView, PERM.tenantsMembersRead],
};

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  requirement?: PermissionRequirement;
  /** Sidebar / More-sheet group heading. A heading is drawn whenever an
   *  item's group differs from the previous visible item's group, so items
   *  of one group must stay next to each other in NAV. */
  group?: string;
  /** Extra route prefixes that light this item up, including workspace
   *  detail pages that sit below the destination route. */
  activePrefixes?: string[];
  /** Extra ?tab= values on the same path that should also light this item up
   *  (e.g. Online storefront owns online, look, domain; Tables & QR owns
   *  tables-qr, boundary). */
  activeTabs?: string[];
  /** Mobile bar only: the centre job tab, drawn raised and filled so the
   *  day's main action is findable by thumb and by eye. Only set on
   *  mobile-bar clones, never on NAV itself. */
  prominent?: boolean;
  /** Plain words a person may type in nav search for this screen
   *  (tax, riders, colours…). Search only — never a route or label. */
  synonyms?: string[];
  /** Search-only destination (an inner sub-tab): findable by its plain
   *  words in nav search, never a duplicate sidebar/More row. */
  searchOnly?: boolean;
  /** J-06 five-state visibility: plan entitlement that must be included
   *  for this item to sit in ordinary nav. Known not-included = absent
   *  from nav; search-by-name / deep link still lands on the page,
   *  which explains and routes to Plan & bills. Unknown verdict keeps
   *  the item (never false-hide, never false-entitle). */
  entitlement?: string;
  /** Born-dark release flag that must be on for ordinary nav
   *  (printing.enabled, notifications.push_delivery). Known off =
   *  absent; typed search / deep link still lands and explains. */
  flag?: string;
  /** Existing configured data keeps its home even when the entitlement
   *  is not included (grandfathered deals / own web address). */
  grandfatheredBy?: "deals" | "domains";
  /** Branch-prices home only exists with a real branch choice (J-05). */
  hideWhenSingleBranch?: boolean;
}

/** Entitlement/branch facts ordinary-nav visibility is allowed to use.
 *  All optional: absent facts mean unknown, and unknown never hides. */
export interface NavVisibilityContext {
  /** True only when an entitled plan's entitlements were read. A paused
   *  / ended / unreadable plan is state 5 (data stays viewable), so it
   *  never hides nav either. */
  entitlementsKnown?: boolean;
  hasEntitlement?: (featureKey: string) => boolean;
  /** Known branch count; null/undefined = not known yet. */
  branchCount?: number | null;
  /** True = grandfathered data exists, false = known none,
   *  undefined = not checked yet (keep the item). */
  hasGrandfathered?: (kind: "deals" | "domains") => boolean | undefined;
  /** True only when evaluated flags were read; unknown never hides. */
  flagsKnown?: boolean;
  isFlagOn?: (flagKey: string) => boolean;
  /** Kitchen board verdict (kitchen.display) from its dedicated
   *  endpoint, readable without subscription.view. Only a known
   *  "not_included" hides Kitchen; included / paused /
   *  legacy_included / unknown (undefined) keep it visible. */
  kitchenBoardState?: string;
}

export function navItemInOrdinaryNav(item: NavItem, ctx?: NavVisibilityContext): boolean {
  if (!ctx) return true;
  if (item.hideWhenSingleBranch && ctx.branchCount != null && ctx.branchCount <= 1) return false;
  // Kitchen board: the dedicated verdict is the ONLY hider. The
  // generic entitlement list must not hide it — a legacy pinned
  // version has no kitchen.display value (legacy_included keeps the
  // board), a paused plan keeps data viewable, and an unknown/error
  // verdict never hides.
  if (item.entitlement === "kitchen.display")
    return ctx.kitchenBoardState !== "not_included";
  if (item.entitlement && ctx.entitlementsKnown && ctx.hasEntitlement && !ctx.hasEntitlement(item.entitlement)) {
    if (item.grandfatheredBy && ctx.hasGrandfathered?.(item.grandfatheredBy) !== false) return true;
    return false;
  }
  if (item.flag && ctx.flagsKnown && ctx.isFlagOn && !ctx.isFlagOn(item.flag)) return false;
  return true;
}

export const NAV: NavItem[] = [
  // Simple task-based IA: Daily work, Menu, Insights, Shop and Business.
  // Shop is one nav destination; its related configuration remains grouped
  // inside the existing Shop workspace and available in navigation search.
  { to: "/app", label: "Today", icon: Home, synonyms: ["home", "dashboard", "overview"] },

  { to: "/app/orders", label: "Orders", icon: ClipboardList, group: "Daily work", requirement: { allOf: [PERM.ordersView] }, synonyms: ["sales orders", "order list", "print receipt", "receipt", "bill"] },
  {
    to: "/app/orders/new",
    label: "New order",
    icon: Plus,
    group: "Daily work",
    requirement: { anyOf: [PERM.ordersCreate] },
    synonyms: ["take order", "create order", "counter order"],
  },
  { to: "/app/kitchen", label: "Kitchen", icon: ChefHat, group: "Daily work", entitlement: "kitchen.display", requirement: { allOf: [PERM.kitchenView] }, synonyms: ["cooking", "chef", "kitchen board", "kitchen ticket", "print kitchen ticket"] },
  {
    to: "/app/delivery",
    entitlement: "ordering.delivery",
    label: "Delivery board",
    icon: Bike,
    group: "Daily work",
    requirement: { allOf: [PERM.ordersView] },
    synonyms: ["delivery orders", "riders", "rider", "dispatch"],
  },
  {
    to: "/app/tables",
    entitlement: "ordering.dine_in",
    label: "Tables now",
    icon: LayoutGrid,
    group: "Daily work",
    requirement: { allOf: [PERM.tablesView, PERM.ordersView] },
    synonyms: ["tables", "dine in", "table sessions", "live tables", "open tables"],
  },
  {
    to: "/app/notifications",
    label: "Alerts",
    icon: Bell,
    group: "Daily work",
    requirement: { allOf: [PERM.ordersView] },
    synonyms: ["notifications", "new orders", "bell"],
  },

  {
    to: "/app/menu/builder",
    entitlement: "store.digital_menu",
    label: "Menu builder",
    icon: ListTree,
    group: "Menu",
    requirement: { anyOf: [PERM.catalogManage], tenantOnly: true },
    synonyms: ["edit menu", "publish menu", "put live"],
  },
  {
    to: "/app/menu/products",
    label: "Foods",
    icon: UtensilsCrossed,
    group: "Menu",
    requirement: { anyOf: [PERM.catalogView, PERM.catalogManage] },
    synonyms: ["all foods", "items", "products", "dishes"],
  },
  {
    to: "/app/menu/addons",
    entitlement: "store.digital_menu",
    label: "Extra choices",
    icon: Layers,
    group: "Menu",
    requirement: { anyOf: [PERM.catalogManage], tenantOnly: true },
    synonyms: ["extra choices", "add-ons", "add-on groups", "extras", "add ons", "toppings", "options"],
  },
  {
    to: "/app/menu/deals",
    entitlement: "catalog.deals", grandfatheredBy: "deals",
    label: "Deals",
    icon: Percent,
    group: "Menu",
    requirement: { anyOf: [PERM.catalogManage], tenantOnly: true },
    synonyms: ["offers", "bundles", "discount deals"],
  },
  {
    to: "/app/menu/branch-prices",
    hideWhenSingleBranch: true,
    label: "Branch prices",
    icon: Tags,
    group: "Menu",
    requirement: { anyOf: [PERM.catalogManage], tenantOnly: true },
    synonyms: ["price per branch", "different price"],
  },
  {
    to: "/app/menu/preview",
    entitlement: "store.digital_menu",
    label: "Preview menu",
    icon: Eye,
    group: "Menu",
    requirement: { anyOf: [PERM.catalogManage], tenantOnly: true },
    synonyms: ["preview", "see menu", "customer view", "check menu"],
  },
  {
    to: "/app/menu/import",
    entitlement: "store.digital_menu",
    label: "Import & export",
    icon: Upload,
    group: "Menu",
    requirement: { anyOf: [PERM.catalogManage], tenantOnly: true },
    synonyms: ["import", "export", "spreadsheet", "excel", "upload menu", "download menu"],
  },

  { to: "/app/reports", label: "Reports", icon: TrendingUp, group: "Insights", requirement: REPORTS, synonyms: ["sales", "income", "earnings", "summary"] },
  { to: "/app/reports?advanced=1", label: "Advanced reports", icon: TrendingUp, searchOnly: true, entitlement: "reports.advanced", requirement: REPORTS, synonyms: ["advanced reports", "detailed reports", "best selling", "sales each day"] },
  { to: "/app/customers", label: "Customers", icon: Users, group: "Insights", requirement: CUSTOMERS, synonyms: ["customer book", "phone book"] },

  {
    to: "/app/store",
    label: "Shop overview",
    icon: StoreIcon,
    group: "Shop",
    // Shop overview lights for every Shop-workspace tab reached from
    // the landing hub (Wave 2: those tabs have no sidebar row of their
    // own). Branch detail lights Branches, not Shop overview.
    activeTabs: ["overview", "details", "online", "look", "domain", "policies", "delivery", "tables-qr", "boundary", "tax"],
    requirement: {
      tenantAnyOf: [PERM.storeManage],
    },
    synonyms: ["shop overview", "my shop", "shop status", "before you open"],
  },
  { to: "/app/store?tab=details", label: "Shop profile", icon: PencilLine, searchOnly: true, requirement: { allOf: [PERM.storeManage], tenantOnly: true }, synonyms: ["details & pictures", "shop details", "shop name", "phone", "address", "logo", "cover picture", "cover", "contact", "map pin"] },
  { to: "/app/store?tab=online", label: "Shop link & sharing", icon: Globe, searchOnly: true, entitlement: "store.digital_menu", requirement: { allOf: [PERM.storeManage], tenantOnly: true }, synonyms: ["online shop", "link & sharing", "shop link", "share shop", "share", "website address", "address name", "slug", "look", "colours", "theme", "custom domain"] },
  { to: "/app/store?tab=look", label: "Look & colours", icon: Palette, searchOnly: true, requirement: { allOf: [PERM.storeManage], tenantOnly: true }, synonyms: ["shop look", "colours", "colors", "theme", "design"] , entitlement: "storefront.customization", },
  { to: "/app/store?tab=domain", label: "Own web address", icon: Link2, searchOnly: true, requirement: { allOf: [PERM.storeManage], tenantOnly: true }, synonyms: ["own web address", "domain", "website", "custom domain"] , entitlement: "store.custom_domain", grandfatheredBy: "domains", },
  { to: "/app/store?tab=branches", label: "Branches", icon: MapPin, group: "Shop", requirement: { allOf: [PERM.storeView] }, synonyms: ["branch", "locations", "opening hours", "hours", "payment ways", "branch printers", "printer", "printers", "print receipt", "kitchen ticket"] },
  { to: "/app/store?tab=delivery", label: "Delivery settings", icon: Truck, entitlement: "ordering.delivery", searchOnly: true, requirement: { anyOf: [PERM.storeManage, PERM.branchesManage] }, synonyms: ["delivery fee", "delivery on off", "delivery area", "zones", "delivery areas"] },
  { to: "/app/store?tab=tables-qr", label: "Tables & QR codes", icon: QrCode, entitlement: "ordering.dine_in", searchOnly: true, requirement: { anyOf: [PERM.tablesManage, PERM.storeManage] }, synonyms: ["table setup", "tables and qr", "table setup & qr", "qr code", "qr codes", "qr", "table qr", "add table", "table areas", "dine in check"] },
  { to: "/app/store?tab=boundary", label: "Building area", icon: SquareDashed, searchOnly: true, entitlement: "ordering.dine_in", requirement: { allOf: [PERM.storeManage], tenantOnly: true }, synonyms: ["building area", "boundary", "building", "map boundary", "geofence"] },
  { to: "/app/store?tab=tax", label: "Tax & charges", icon: Receipt, searchOnly: true, requirement: { allOf: [PERM.storeManage], tenantOnly: true }, synonyms: ["tax", "service charge", "discount approval", "discount", "charges", "orders & payments"] },
  { to: "/app/store?tab=policies", label: "Customer policies", icon: Receipt, searchOnly: true, requirement: { allOf: [PERM.storeManage], tenantOnly: true }, synonyms: ["customer policies", "privacy", "privacy policy", "terms", "ordering terms", "legal & policies", "privacy & terms"] },

  {
    to: "/app/team",
    label: "Team",
    icon: UserCog,
    group: "Business",
    requirement: { anyOf: [PERM.tenantsMembersRead, PERM.accessRolesRead, PERM.accessAssignmentsRead] },
    synonyms: ["manage employees", "staff", "employees", "jobs", "roles"],
  },
  { to: "/app/store?tab=business", label: "Business account", icon: Building2, group: "Business", requirement: { allOf: [PERM.storeManage], tenantOnly: true }, synonyms: ["business", "business name", "exports", "downloads", "activity"] },
  { to: "/app/subscription", label: "Plan & bills", icon: CreditCard, group: "Business", requirement: { allOf: [PERM.subscriptionView], tenantOnly: true }, synonyms: ["bills", "plan", "subscription", "payment due", "renew"] },

  { to: "/app/settings?section=phone-alerts", label: "Phone alerts", icon: Bell, searchOnly: true, entitlement: "notifications.push_alerts", flag: "notifications.push_delivery", synonyms: ["phone alerts", "push alerts", "alerts on this phone", "notifications on phone"] },
  { to: "/app/settings?section=printing", label: "Printing on this device", icon: Receipt, searchOnly: true, flag: "printing.enabled", requirement: { anyOf: [PERM.ordersView, PERM.kitchenView] }, synonyms: ["printing", "printer", "paper size", "test print", "receipt printer"] },
  { to: "/app/settings", label: "Settings", icon: SettingsIcon, synonyms: ["account", "my account", "password", "appearance", "dark mode", "switch business", "sound", "delete account", "printer", "printing", "paper size", "test print"] },
];

/** One icon per nav group (UX-022/051): the group header button and the
 *  collapsed-rail group button both carry it, so a group is recognisable
 *  by picture as well as words. */
export const NAV_GROUP_ICONS: Record<string, LucideIcon> = {
  "Daily work": ClipboardList,
  Menu: BookOpen,
  Insights: TrendingUp,
  Business: Building2,
  Shop: StoreIcon,
  // Legacy keys remain readable so old saved preferences fail open.
  Operations: ClipboardList,
  "Store setup": StoreIcon,
  Administration: Building2,
  // Legacy keys kept only for safe parsing of old localStorage preferences.
  Today: LayoutDashboard,
  Orders: ClipboardList,
  Team: UserCog,
  Reports: TrendingUp,
  "Plan & bills": CreditCard,
  Settings: SettingsIcon,
};

export interface NavGroupSegment {
  /** Group heading, or null for ungrouped items (pinned/search rows). */
  group: string | null;
  items: NavItem[];
}

/** Contiguous group segments in nav order — the unit the collapsible
 *  headers and the rail flyout render. Items of one group are adjacent
 *  in NAV by construction; a repeated group later starts a new segment
 *  rather than merging across another group. */
export function groupNavItems(items: NavItem[]): NavGroupSegment[] {
  const segments: NavGroupSegment[] = [];
  for (const item of items) {
    const group = item.group ?? null;
    const last = segments[segments.length - 1];
    if (last && last.group === group) last.items.push(item);
    else segments.push({ group, items: [item] });
  }
  return segments;
}

/** Group containing the currently lit item, or null. Drives the
 *  active-group auto-open (UX-022): navigating into a collapsed group
 *  opens it so the person can see where they are. */
export function activeNavGroup(
  items: NavItem[],
  allItems: NavItem[],
  pathname: string,
  search = "",
): string | null {
  const active = items.find((item) => isNavItemActive(allItems, item, pathname, search));
  return active?.group ?? null;
}

/** First-use default keeps the desktop sidebar focused; the active group
 *  opens automatically after the current route and permissions are known. */
export const DEFAULT_COLLAPSED_NAV_GROUPS = [
  "Daily work",
  "Menu",
  "Insights",
  "Shop",
  "Business",
] as const;

/** Persisted collapsed groups (UX-022): a JSON list of group names,
 *  stored per user+business by the shell (preference only, no token).
 *  Parsing is forgiving — corrupt or stale values fall back to a
 *  predictable navigation state. */
export function parseCollapsedNavGroups(
  raw: string | null,
  opts?: { shopOpenByDefault?: boolean },
): string[] {
  // N-5 (Wave 2): with no saved preference, owners start with the Shop
  // group open; a saved preference always wins exactly as saved.
  if (raw === null)
    return DEFAULT_COLLAPSED_NAV_GROUPS.filter(
      (g) => !(opts?.shopOpenByDefault && g === "Shop"),
    );
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter(
      (g): g is string => typeof g === "string" && g in NAV_GROUP_ICONS,
    ))];
  } catch {
    return [];
  }
}

export function serializeCollapsedNavGroups(groups: string[]): string {
  return JSON.stringify(groups.filter((g) => g in NAV_GROUP_ICONS));
}

export function visibleNav(
  can: (permission: string) => boolean,
  canTenant: (permission: string) => boolean = can,
  ctx?: NavVisibilityContext,
): NavItem[] {
  return NAV.filter(
    (item) =>
      !item.searchOnly &&
      requirementMet(can, canTenant, item.requirement) &&
      navItemInOrdinaryNav(item, ctx),
  );
}

/** Nav search destinations: visible nav plus search-only tab deep
 *  links, all permission-true. Sidebar/More keep using visibleNav. */
export function searchableNav(
  can: (permission: string) => boolean,
  canTenant: (permission: string) => boolean = can,
  ctx?: NavVisibilityContext,
): NavItem[] {
  return NAV.filter(
    (item) => requirementMet(can, canTenant, item.requirement) && navItemInOrdinaryNav(item, ctx),
  );
}

/** Attempt-by-name search (J-06): typing the thing by name still finds
 *  it even when the plan does not include it — the landing page explains
 *  and routes to Plan & bills. Permission still hides absolutely. */
export function attemptNav(
  can: (permission: string) => boolean,
  canTenant: (permission: string) => boolean = can,
): NavItem[] {
  return NAV.filter((item) => requirementMet(can, canTenant, item.requirement));
}

/** Number of destination slots in the phone bottom bar. The bar always adds
 *  a fifth, labelled "More" button after these, so five equal columns keep
 *  every label readable on a small Android phone. */
export const MOBILE_BAR_SLOTS = 4;

/**
 * Phone bottom bar (redesign 2026-12-14): Home · Orders · New order
 * (centre, prominent) · Menu, plus the shell's labelled "More" button —
 * five equal columns, the day's main action in the middle where the
 * thumb rests. "Menu" opens the menu builder for whole-business
 * catalog.manage and the foods list for catalog.view-only staff, and
 * lights up on every /app/menu/* screen.
 *
 * Permission-true fallbacks: a role that cannot take orders still gets
 * its own job in the centre slot — Kitchen for kitchen staff, Tables
 * for floor staff without orders.create, then Manage employees (short
 * label "Team"), Delivery, Alerts. Empty slots fill from the same job
 * list, then Settings, so the bar is never short while permitted
 * destinations remain. Tabs are clones of visible NAV items, so
 * requirements (including tenantOnly) are inherited, never re-decided.
 */
export function mobileBarTabs(
  can: (permission: string) => boolean,
  canTenant: (permission: string) => boolean = can,
  ctx?: NavVisibilityContext,
): NavItem[] {
  const visible = new Map(visibleNav(can, canTenant, ctx).map((i) => [i.to, i]));
  const team = visible.get("/app/team");
  const centreCandidates: (NavItem | undefined)[] = [
    visible.get("/app/orders/new"),
    visible.get("/app/kitchen"),
    visible.get("/app/tables"),
    team ? { ...team, label: "Team" } : undefined,
    visible.get("/app/delivery"),
    visible.get("/app/notifications"),
  ];
  const menu = visible.get("/app/menu/builder") ?? visible.get("/app/menu/products");
  const tabs: NavItem[] = [];
  const push = (item: NavItem | undefined) => {
    if (item && tabs.length < MOBILE_BAR_SLOTS && !tabs.some((t) => t.to === item.to)) tabs.push(item);
  };
  push(visible.get("/app"));
  push(visible.get("/app/orders"));
  const centre = centreCandidates.find((i) => i && !tabs.some((t) => t.to === i.to));
  if (centre) push({ ...centre, prominent: true });
  if (menu) push({ ...menu, label: "Menu", activePrefixes: ["/app/menu"] });
  // Fill any still-empty slots so the bar is never short.
  for (const item of [...centreCandidates, visible.get("/app/settings")]) push(item);
  return tabs;
}

/** Phone "More" sheet: every destination the person may open that is not in
 *  the bottom bar, in normal navigation order so group headings stay
 *  together. Permission-true like all nav: Plan & bills for the owner is
 *  here, and never appears for staff without subscription.view. */
export function mobileMoreNav(
  can: (permission: string) => boolean,
  canTenant: (permission: string) => boolean = can,
  ctx?: NavVisibilityContext,
): NavItem[] {
  const bar = new Set(mobileBarTabs(can, canTenant, ctx).map((i) => i.to));
  return visibleNav(can, canTenant, ctx).filter((i) => !bar.has(i.to));
}

/** Plan & bills is pinned at the top of the phone More sheet for
 *  subscription.view holders (owner acceptance: ≤2 taps from anywhere —
 *  More, then Plan & bills, visible without scrolling/searching).
 *  Permission-true: it is simply absent for everyone else. The rest of
 *  More keeps normal grouped order without duplicating the pinned item. */
export function mobileMorePinned(
  can: (permission: string) => boolean,
  canTenant: (permission: string) => boolean = can,
  ctx?: NavVisibilityContext,
): NavItem[] {
  return mobileMoreNav(can, canTenant, ctx).filter((i) => i.to === "/app/subscription");
}

export function mobileMoreRest(
  can: (permission: string) => boolean,
  canTenant: (permission: string) => boolean = can,
  ctx?: NavVisibilityContext,
): NavItem[] {
  return mobileMoreNav(can, canTenant, ctx).filter((i) => i.to !== "/app/subscription");
}

/** Searchable navigation over VISIBLE items only (permission-true: a
 *  screen the person is not assigned to never appears, even by synonym).
 *  Plain synonyms carry low-literacy words (tax, riders, colours) to the
 *  real screen; no invented destinations. Empty query = all visible. */
export function searchNav(items: NavItem[], query: string): NavItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  const words = q.split(/\s+/);
  const matches = items.filter((item) => {
    const hay = [item.label, item.group ?? "", ...(item.synonyms ?? [])]
      .join(" ")
      .toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  // Exact label first ("settings" -> Settings, not Delivery settings),
  // then label prefix; stable otherwise.
  const rank = (item: NavItem) =>
    item.label.toLowerCase() === q ? 0 : item.label.toLowerCase().startsWith(q) ? 1 : 2;
  return matches
    .map((item, i) => ({ item, i }))
    .sort((a, b) => rank(a.item) - rank(b.item) || a.i - b.i)
    .map(({ item }) => item);
}

/** Which sidebar/More item is lit: longest matching route wins, so
 *  /app/orders/new lights New order only (not Orders too) and a branch
 *  detail lights Branches. Home and Shop overview match exactly. */
export function isNavItemActive(
  items: NavItem[],
  item: NavItem,
  pathname: string,
  search = "",
): boolean {
  const matchLength = (candidate: NavItem): number => {
    const [path, query] = candidate.to.split("?");
    // A tab deep link (e.g. Branches, Online storefront, Tables & QR)
    // lights only on its own tab (or declared activeTabs), and outranks
    // the plain /app/store workspace entry.
    if (query) {
      // Branches canonical tab also lights on branch detail routes.
      if (query === "tab=branches" && pathname.startsWith("/app/store/branches/"))
        return candidate.to.length + 10;
      if (pathname !== path) return -1;
      const wanted = new URLSearchParams(query).get("tab");
      const currentTab = new URLSearchParams(search).get("tab");
      if (currentTab === wanted) return candidate.to.length + 10;
      if (currentTab && candidate.activeTabs?.includes(currentTab))
        return candidate.to.length + 9;
      return -1;
    }
    if (path === "/app") return pathname === path ? path.length : -1;
    if (path === "/app/store") {
      if (pathname !== path)
        return candidate.activePrefixes?.some((prefix) => pathname.startsWith(prefix))
          ? candidate.to.length + 10
          : -1;
      const currentTab = new URLSearchParams(search).get("tab");
      if (!currentTab || currentTab === "overview") return path.length;
      return candidate.activeTabs?.includes(currentTab) ? candidate.to.length + 9 : -1;
    }
    return pathname === path || pathname.startsWith(`${path}/`) ? path!.length : -1;
  };
  const mine = matchLength(item);
  if (mine < 0) return false;
  return items.every((other) => other === item || matchLength(other) < mine);
}

export interface Breadcrumb {
  /** Nav group; null when it would only repeat the page title or the
   *  parent label (Customers/Settings — shell review F-6). */
  group: string | null;
  /** Ancestor destinations for detail routes (links), outermost first;
   *  empty on top-level screens, where the page H1 already carries the
   *  title and the breadcrumb shows only the group. */
  ancestors: { to: string; label: string }[];
  /** Immediate parent (last ancestor); null on top-level screens. */
  parent: { to: string; label: string } | null;
  /** Detail segment label (e.g. "Order", "Branch"); null top-level. */
  current: string | null;
}

const DETAIL_PARENTS: { prefix: string; parentTo: string; current: string }[] = [
  { prefix: "/app/orders/new", parentTo: "/app/orders", current: "New order" },
  { prefix: "/app/orders/", parentTo: "/app/orders", current: "Order" },
  { prefix: "/app/tables/", parentTo: "/app/tables", current: "Table session" },
  { prefix: "/app/menu/products/", parentTo: "/app/menu/products", current: "Food" },
  { prefix: "/app/customers/", parentTo: "/app/customers", current: "Customer" },
  { prefix: "/app/store/branches/", parentTo: "/app/store?tab=branches", current: "Branch" },
];

/** Breadcrumb from the nav model (single source): group + ancestors for
 *  detail routes. Receipt nests under its order (Operations › Orders ›
 *  Order › Receipt). A group that merely repeats the screen/parent
 *  label is dropped, and a top-level screen left with nothing but its
 *  own title (Customers, Settings) gets no breadcrumb at all — the H1
 *  already says it. Unknown paths → null. */
export function breadcrumbFor(pathname: string): Breadcrumb | null {
  const detail = DETAIL_PARENTS.find(
    (d) => pathname.startsWith(d.prefix) && pathname.length > d.prefix.length || pathname === d.prefix.replace(/\/$/, "") && d.prefix.endsWith("/new"),
  );
  const parentTo = detail?.parentTo;
  const item =
    NAV.filter(
      (i) =>
        i.to === parentTo ||
        (i.to !== "/app" && (pathname === i.to || pathname.startsWith(`${i.to}/`))) ||
        (i.to === "/app" && pathname === "/app"),
    ).sort((a, b) => b.to.length - a.to.length)[0] ?? null;
  if (!item) return null;
  const group = item.group && item.group !== item.label ? item.group : null;
  if (detail && pathname !== item.to) {
    const ancestors = [{ to: item.to, label: item.label }];
    let current = detail.current;
    const receipt = pathname.match(/^(\/app\/orders\/[^/]+)\/receipt$/);
    if (receipt?.[1]) {
      ancestors.push({ to: receipt[1], label: "Order" });
      current = "Receipt";
    }
    return {
      // Group repeating the parent label adds nothing (Customers › …).
      group: group === item.label ? null : group,
      ancestors,
      parent: ancestors[ancestors.length - 1] ?? null,
      current,
    };
  }
  if (!group) return null;
  return { group, ancestors: [], parent: null, current: null };
}

/** Which bottom-bar tab is lit for a pathname. Longest matching route wins,
 *  so /app/orders/new lights "New order", not "Orders", when both are tabs;
 *  the Menu tab matches all of /app/menu/* via activePrefixes. */
export function isMobileBarTabActive(tabs: NavItem[], item: NavItem, pathname: string): boolean {
  const matchLength = (tab: NavItem): number => {
    const prefixes = tab.activePrefixes ?? [tab.to];
    let best = -1;
    for (const prefix of prefixes) {
      const hit =
        prefix === "/app"
          ? pathname === "/app"
          : pathname === prefix || pathname.startsWith(`${prefix}/`);
      if (hit) best = Math.max(best, prefix.length);
    }
    return best;
  };
  const mine = matchLength(item);
  if (mine < 0) return false;
  return tabs.every((tab) => tab === item || matchLength(tab) < mine);
}

/**
 * Route guard map: the same requirements as the nav, applied to direct URLs
 * (including sub-routes) so an unassigned screen shows a plain
 * "you don't have access" state instead of a broken screen or raw error.
 * Longest prefix wins. Returns null for ungated routes (Home, Settings,
 * unknown paths — the router's NotFound handles those).
 */
const ROUTE_REQUIREMENTS: { prefix: string; requirement: PermissionRequirement }[] = [
  // Table setup is tables.manage OR store.manage (backend any-of);
  // longest-prefix wins over the blanket /app/store rule below.
  { prefix: "/app/store/tables-qr", requirement: { anyOf: [PERM.tablesManage, PERM.storeManage] } },
  // Branches: read with store.view (a branch manager sees their own
  // branches; the page itself limits the list to authorized branches and
  // edit actions stay whole-business store.manage).
  { prefix: "/app/store/branches", requirement: { allOf: [PERM.storeView] } },
  { prefix: "/app/orders/new", requirement: { anyOf: [PERM.ordersCreate] } },
  { prefix: "/app/orders", requirement: { allOf: [PERM.ordersView] } },
  { prefix: "/app/notifications", requirement: { allOf: [PERM.ordersView] } },
  { prefix: "/app/kitchen", requirement: { allOf: [PERM.kitchenView] } },
  { prefix: "/app/delivery", requirement: { anyOf: [PERM.ordersView, PERM.storeManage, PERM.branchesManage] } },
  { prefix: "/app/tables", requirement: { allOf: [PERM.tablesView, PERM.ordersView] } },
  // Menu: foods list is viewable with catalog.view; building/importing
  // are whole-business catalog.manage. The food editor route also opens
  // with catalog.view (read-only there — the page gates every write on
  // whole-business catalog.manage); creating a food stays manage-only.
  { prefix: "/app/menu/products/new", requirement: { anyOf: [PERM.catalogManage], tenantOnly: true } },
  { prefix: "/app/menu/builder", requirement: { anyOf: [PERM.catalogManage], tenantOnly: true } },
  { prefix: "/app/menu/addons", requirement: { anyOf: [PERM.catalogManage], tenantOnly: true } },
  { prefix: "/app/menu/deals", requirement: { anyOf: [PERM.catalogManage], tenantOnly: true } },
  { prefix: "/app/menu/branch-prices", requirement: { anyOf: [PERM.catalogManage], tenantOnly: true } },
  { prefix: "/app/menu/preview", requirement: { anyOf: [PERM.catalogManage], tenantOnly: true } },
  { prefix: "/app/menu/import", requirement: { anyOf: [PERM.catalogManage], tenantOnly: true } },
  { prefix: "/app/menu/products", requirement: { anyOf: [PERM.catalogView, PERM.catalogManage] } },
  { prefix: "/app/menu", requirement: { anyOf: [PERM.catalogManage], tenantOnly: true } },
  { prefix: "/app/customers", requirement: CUSTOMERS },
  { prefix: "/app/reports", requirement: REPORTS },
  // Shop look / Own web address: same whole-business store.manage gate
  // as the blanket /app/store rule below, spelled out so the nav entry
  // and the route guard visibly agree.
  { prefix: "/app/store/storefront", requirement: { allOf: [PERM.storeManage], tenantOnly: true } },
  { prefix: "/app/store/domains", requirement: { allOf: [PERM.storeManage], tenantOnly: true } },
  { prefix: "/app/store", requirement: { allOf: [PERM.storeManage], tenantOnly: true } },
  {
    prefix: "/app/team",
    requirement: { anyOf: [PERM.tenantsMembersRead, PERM.accessRolesRead, PERM.accessAssignmentsRead] },
  },
  { prefix: "/app/subscription", requirement: { allOf: [PERM.subscriptionView], tenantOnly: true } },
];

export function routeRequirement(
  pathname: string,
  search = "",
): PermissionRequirement | null {
  // The Shop workspace guard follows the ?tab= being opened, so each tab
  // keeps exactly the requirement its old route had (Table setup stays
  // reachable for tables.manage; every other tab stays whole-business
  // store.manage). Old store paths below keep their own entries: the
  // guard answers before the redirect to the tab runs.
  if (pathname === "/app/store") return storeWorkspaceRequirement(search);
  const matches = ROUTE_REQUIREMENTS.filter(
    (r) => pathname === r.prefix || pathname.startsWith(`${r.prefix}/`),
  ).sort((a, b) => b.prefix.length - a.prefix.length);
  return matches[0]?.requirement ?? null;
}
