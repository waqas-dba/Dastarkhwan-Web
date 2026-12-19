import {
  Bell,
  Bike,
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
  MapPin,
  Menu as MenuIcon,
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
  return meetsRequirement(requirement.tenantOnly ? canTenant : can, requirement);
}

export function meetsRequirement(
  can: (permission: string) => boolean,
  requirement?: PermissionRequirement,
): boolean {
  if (!requirement) return true;
  if (requirement.allOf && !requirement.allOf.every((p) => can(p))) return false;
  if (requirement.anyOf && !requirement.anyOf.some((p) => can(p))) return false;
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
  /** Extra route prefixes that light this item up (the mobile "Menu" tab
   *  is active on every /app/menu/* screen, whichever menu screen it
   *  opens). Only set on mobile-bar clones, never on NAV itself. */
  activePrefixes?: string[];
  /** Mobile bar only: the centre job tab, drawn raised and filled so the
   *  day's main action is findable by thumb and by eye. Only set on
   *  mobile-bar clones, never on NAV itself. */
  prominent?: boolean;
  /** Plain words a person may type in nav search for this screen
   *  (tax, riders, colours…). Search only — never a route or label. */
  synonyms?: string[];
  /** Search-only destination (a Shop workspace tab): findable by its
   *  plain words in nav search, never a sidebar/More row — the Shop
   *  entry is the one visible destination for its tabs. */
  searchOnly?: boolean;
}

export const NAV: NavItem[] = [
  // IA (admin UX 2026-12-19, task nav): Today / Orders / Menu / Shop /
  // Team / Reports / Plan & bills / Settings. Sub-screens (kitchen,
  // delivery board, tables, customers, menu tools, branches) stay
  // reachable inside their task group; gates are unchanged.
  // Labels, paths and gates are unchanged from the jobs IA except the
  // owner-ruled additions: Preview promoted into Menu nav, the store
  // overview item renamed "Shop overview" (group Overview is Home),
  // Reports under Business, and Tax reachable via search synonym on
  // Orders & payments (no invented Tax route). Entitlements never gate
  // nav visibility; plan notes stay in-page.
  { to: "/app", label: "Today", icon: Home, group: "Today", synonyms: ["home", "dashboard", "overview"] },
  {
    to: "/app/notifications",
    label: "Alerts",
    icon: Bell,
    group: "Today",
    requirement: { allOf: [PERM.ordersView] },
    synonyms: ["notifications", "new orders", "bell"],
  },
  { to: "/app/orders", label: "Orders", icon: ClipboardList, group: "Orders", requirement: { allOf: [PERM.ordersView] }, synonyms: ["sales orders", "order list"] },
  {
    to: "/app/orders/new",
    label: "New order",
    icon: Plus,
    group: "Orders",
    requirement: { anyOf: [PERM.ordersCreate] },
    synonyms: ["take order", "create order", "counter order"],
  },
  { to: "/app/kitchen", label: "Kitchen", icon: ChefHat, group: "Orders", requirement: { allOf: [PERM.kitchenView] }, synonyms: ["cooking", "chef", "kitchen board"] },
  {
    to: "/app/delivery",
    label: "Delivery orders",
    icon: Bike,
    group: "Orders",
    // Board only: delivery settings live in Shop > Delivery (one home).
    // The old ?tab=settings deep link still redirects there.
    requirement: { allOf: [PERM.ordersView] },
    synonyms: ["riders", "rider", "delivery area", "delivery fee", "zones"],
  },
  {
    to: "/app/tables",
    label: "Tables now",
    icon: LayoutGrid,
    group: "Orders",
    requirement: { allOf: [PERM.tablesView, PERM.ordersView] },
    synonyms: ["tables", "dine in", "table sessions", "live tables", "open tables"],
  },
  { to: "/app/customers", label: "Customers", icon: Users, group: "Orders", requirement: CUSTOMERS, synonyms: ["customer book", "phone book"] },
  {
    to: "/app/menu/builder",
    label: "Menu builder",
    icon: MenuIcon,
    group: "Menu",
    requirement: { anyOf: [PERM.catalogManage], tenantOnly: true },
    synonyms: ["edit menu", "publish menu", "put live"],
  },
  {
    to: "/app/menu/products",
    label: "All foods",
    icon: UtensilsCrossed,
    group: "Menu",
    // Menu view: branch staff may look at the foods; changing them stays
    // whole-business catalog.manage (actions on the page are gated so).
    requirement: { anyOf: [PERM.catalogView, PERM.catalogManage] },
    synonyms: ["foods", "items", "products", "dishes"],
  },
  {
    to: "/app/menu/preview",
    label: "Preview",
    icon: Eye,
    group: "Menu",
    // Promoted from chip-only (buried = absent): same whole-business
    // catalog.manage gate as its route guard.
    requirement: { anyOf: [PERM.catalogManage], tenantOnly: true },
    synonyms: ["see menu", "customer view", "check menu"],
  },
  {
    to: "/app/menu/addons",
    label: "Add-on groups",
    icon: Layers,
    group: "Menu",
    requirement: { anyOf: [PERM.catalogManage], tenantOnly: true },
    synonyms: ["extras", "add ons", "toppings", "options"],
  },
  {
    to: "/app/menu/deals",
    label: "Deals",
    icon: Percent,
    group: "Menu",
    requirement: { anyOf: [PERM.catalogManage], tenantOnly: true },
    synonyms: ["offers", "bundles", "discount deals"],
  },
  {
    to: "/app/menu/branch-prices",
    label: "Branch prices",
    icon: Tags,
    group: "Menu",
    // Deliberate narrowing (owner decision, recorded 2026-12-16 review
    // F-14a): the backend would let a branch-scoped manager with branch
    // catalog.manage set that branch's prices, but this screen stays
    // whole-business catalog.manage like the rest of menu building, so
    // branch prices are set by the owner / store manager only. Widening
    // needs an owner decision, not a silent nav change.
    requirement: { anyOf: [PERM.catalogManage], tenantOnly: true },
    synonyms: ["price per branch", "different price"],
  },
  {
    to: "/app/menu/import",
    label: "Import / Export",
    icon: Upload,
    group: "Menu",
    requirement: { anyOf: [PERM.catalogManage], tenantOnly: true },
    synonyms: ["spreadsheet", "excel", "upload menu", "download menu"],
  },
  // B2 Store workspace: one Shop entry opens /app/store with tabs
  // (Overview, Details & pictures, Online shop, Look & colours, Own web
  // address, Building boundary, Orders & payments, Table setup,
  // Business). Synonyms carry every old screen's plain words to it.
  // Table setup keeps its own entry because tables.manage holders who
  // are not whole-business store managers must still reach that tab.
  { to: "/app/store", label: "Shop", icon: StoreIcon, group: "Shop", requirement: { allOf: [PERM.storeManage], tenantOnly: true }, synonyms: ["my shop", "shop overview", "shop status", "pause shop", "close shop"] },
  { to: "/app/store?tab=details", label: "Profile", icon: PencilLine, group: "Shop", searchOnly: true, requirement: { allOf: [PERM.storeManage], tenantOnly: true }, synonyms: ["details & pictures", "shop details", "shop name", "phone", "address", "logo", "cover picture", "contact"] },
  { to: "/app/store?tab=online", label: "Online shop", icon: Globe, group: "Shop", searchOnly: true, requirement: { allOf: [PERM.storeManage], tenantOnly: true }, synonyms: ["shop link", "share shop", "website address", "slug"] },
  { to: "/app/store?tab=look", label: "Look & colours", icon: Palette, group: "Shop", searchOnly: true, requirement: { allOf: [PERM.storeManage], tenantOnly: true }, synonyms: ["shop look", "colours", "colors", "theme", "design"] },
  { to: "/app/store?tab=domain", label: "Own web address", icon: Link2, group: "Shop", searchOnly: true, requirement: { allOf: [PERM.storeManage], tenantOnly: true }, synonyms: ["domain", "website", "custom domain"] },
  { to: "/app/store?tab=boundary", label: "Building boundary", icon: SquareDashed, group: "Shop", searchOnly: true, requirement: { allOf: [PERM.storeManage], tenantOnly: true }, synonyms: ["boundary", "building", "map boundary"] },
  { to: "/app/store?tab=delivery", label: "Delivery on/off & fee", icon: Truck, group: "Shop", searchOnly: true, requirement: { anyOf: [PERM.storeManage, PERM.branchesManage] }, synonyms: ["delivery fee", "delivery on off", "delivery area", "zones"] },
  { to: "/app/store?tab=business", label: "Business", icon: Building2, group: "Shop", searchOnly: true, requirement: { allOf: [PERM.storeManage], tenantOnly: true }, synonyms: ["business name", "business account"] },
  { to: "/app/store?tab=branches", label: "Branches", icon: MapPin, group: "Shop", requirement: { allOf: [PERM.storeView] }, synonyms: ["branch", "locations", "opening hours", "hours"] },
  { to: "/app/store?tab=tables-qr", label: "Table setup", icon: QrCode, group: "Shop", requirement: { anyOf: [PERM.tablesManage, PERM.storeManage] }, synonyms: ["tables & qr", "tables and qr", "table setup & qr", "qr code", "qr codes", "qr", "table qr", "add table", "table areas"] },
  {
    to: "/app/team",
    label: "Team",
    icon: UserCog,
    group: "Team",
    requirement: { anyOf: [PERM.tenantsMembersRead, PERM.accessRolesRead, PERM.accessAssignmentsRead] },
    synonyms: ["manage employees", "staff", "employees", "jobs", "roles"],
  },
  { to: "/app/reports", label: "Reports", icon: TrendingUp, group: "Reports", requirement: REPORTS, synonyms: ["sales", "income", "earnings", "summary"] },
  { to: "/app/subscription", label: "Plan & bills", icon: CreditCard, group: "Plan & bills", requirement: { allOf: [PERM.subscriptionView], tenantOnly: true }, synonyms: ["bills", "plan", "subscription", "payment due", "renew"] },
  { to: "/app/settings?section=shop", label: "Tax & charges", icon: Receipt, group: "Settings", searchOnly: true, requirement: { allOf: [PERM.storeManage], tenantOnly: true }, synonyms: ["tax", "service charge", "discount approval"] },
  { to: "/app/settings", label: "Settings", icon: SettingsIcon, group: "Settings", synonyms: ["account", "password", "appearance", "dark mode", "switch business"] },
];

/** One icon per nav group (UX-022/051): the group header button and the
 *  collapsed-rail group button both carry it, so a group is recognisable
 *  by picture as well as words. Every group icon differs from the other
 *  groups'; most echo the group's main screen (gear = Settings). */
export const NAV_GROUP_ICONS: Record<string, LucideIcon> = {
  Today: LayoutDashboard,
  Orders: ClipboardList,
  Menu: MenuIcon,
  Shop: StoreIcon,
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

/** Persisted collapsed groups (UX-022): a JSON list of group names,
 *  stored per user+business by the shell (preference only, no token).
 *  Parsing is forgiving — corrupt or stale values (a group that no
 *  longer exists) fall back to "everything open", never a broken nav. */
export function parseCollapsedNavGroups(raw: string | null): string[] {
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
): NavItem[] {
  return NAV.filter(
    (item) => !item.searchOnly && requirementMet(can, canTenant, item.requirement),
  );
}

/** Nav search destinations: visible nav plus search-only tab deep
 *  links, all permission-true. Sidebar/More keep using visibleNav. */
export function searchableNav(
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
): NavItem[] {
  const visible = new Map(visibleNav(can, canTenant).map((i) => [i.to, i]));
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
): NavItem[] {
  const bar = new Set(mobileBarTabs(can, canTenant).map((i) => i.to));
  return visibleNav(can, canTenant).filter((i) => !bar.has(i.to));
}

/** Plan & bills is pinned at the top of the phone More sheet for
 *  subscription.view holders (owner acceptance: ≤2 taps from anywhere —
 *  More, then Plan & bills, visible without scrolling/searching).
 *  Permission-true: it is simply absent for everyone else. The rest of
 *  More keeps normal grouped order without duplicating the pinned item. */
export function mobileMorePinned(
  can: (permission: string) => boolean,
  canTenant: (permission: string) => boolean = can,
): NavItem[] {
  return mobileMoreNav(can, canTenant).filter((i) => i.to === "/app/subscription");
}

export function mobileMoreRest(
  can: (permission: string) => boolean,
  canTenant: (permission: string) => boolean = can,
): NavItem[] {
  return mobileMoreNav(can, canTenant).filter((i) => i.to !== "/app/subscription");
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
    // A tab deep link (Table setup inside the Shop workspace) lights
    // only on its own tab, and outranks the plain workspace entry.
    if (query) {
      // Branches canonical tab also lights on branch detail routes.
      if (query === "tab=branches" && pathname.startsWith("/app/store/branches/"))
        return candidate.to.length + 10;
      if (pathname !== path) return -1;
      const wanted = new URLSearchParams(query).get("tab");
      return new URLSearchParams(search).get("tab") === wanted
        ? candidate.to.length + 10
        : -1;
    }
    if (path === "/app" || path === "/app/store")
      return pathname === path ? path.length : -1;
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
