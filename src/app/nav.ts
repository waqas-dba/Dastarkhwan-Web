import {
  Bell,
  Bike,
  BookOpen,
  ChefHat,
  Globe,
  Layers,
  MapPin,
  Percent,
  UtensilsCrossed,
  ClipboardList,
  CreditCard,
  Home,
  LayoutGrid,
  Menu as MenuIcon,
  LayoutDashboard,
  Palette,
  Plus,
  QrCode,
  ReceiptText,
  ShoppingBag,
  Settings as SettingsIcon,
  Store as StoreIcon,
  TrendingUp,
  Upload,
  Users,
  type LucideIcon,
} from "lucide-react";
import { PERM } from "@/lib/permissions";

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
 *   Customers is tenantOnly (R-03): the customer directory is whole-business
 *   only on the backend, so a branch job's tenants.members.read must not
 *   show it. Reports stay on the effective set — branch-restricted reports
 *   work for a branch manager.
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
  tenantOnly: true,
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
}

export const NAV: NavItem[] = [
  // IA (redesign 2026-12-14): jobs, not modules — Today / Menu / Shop /
  // People & money / Account. Alerts, Shop look and Own web address are
  // first-class entries here (previously bell-only / hub-only), gated
  // exactly as their routes are.
  { to: "/app", label: "Home", icon: Home, group: "Today" },
  { to: "/app/orders", label: "Orders", icon: ClipboardList, group: "Today", requirement: { allOf: [PERM.ordersView] } },
  {
    to: "/app/orders/new",
    label: "New order",
    icon: Plus,
    group: "Today",
    requirement: { anyOf: [PERM.ordersCreate] },
  },
  { to: "/app/kitchen", label: "Kitchen", icon: ChefHat, group: "Today", requirement: { allOf: [PERM.kitchenView] } },
  {
    to: "/app/delivery",
    label: "Delivery",
    icon: Bike,
    group: "Today",
    // Board needs orders.view; delivery settings need store.manage.
    // Either one opens the Delivery area (the other tab stays hidden).
    requirement: { anyOf: [PERM.ordersView, PERM.storeManage] },
  },
  {
    to: "/app/tables",
    label: "Tables",
    icon: LayoutGrid,
    group: "Today",
    requirement: { allOf: [PERM.tablesView, PERM.ordersView] },
  },
  {
    to: "/app/notifications",
    label: "Alerts",
    icon: Bell,
    group: "Today",
    requirement: { allOf: [PERM.ordersView] },
  },
  {
    to: "/app/menu/builder",
    label: "Menu builder",
    icon: MenuIcon,
    group: "Menu",
    requirement: { anyOf: [PERM.catalogManage], tenantOnly: true },
  },
  {
    to: "/app/menu/products",
    label: "All foods",
    icon: UtensilsCrossed,
    group: "Menu",
    // Menu view: branch staff may look at the foods; changing them stays
    // whole-business catalog.manage (actions on the page are gated so).
    requirement: { anyOf: [PERM.catalogView, PERM.catalogManage] },
  },
  {
    to: "/app/menu/addons",
    label: "Add-on groups",
    icon: Layers,
    group: "Menu",
    requirement: { anyOf: [PERM.catalogManage], tenantOnly: true },
  },
  {
    to: "/app/menu/deals",
    label: "Deals",
    icon: Percent,
    group: "Menu",
    requirement: { anyOf: [PERM.catalogManage], tenantOnly: true },
  },
  {
    to: "/app/menu/branch-prices",
    label: "Branch prices",
    icon: MapPin,
    group: "Menu",
    // Deliberate narrowing (owner decision, recorded 2026-12-16 review
    // F-14a): the backend would let a branch-scoped manager with branch
    // catalog.manage set that branch's prices, but this screen stays
    // whole-business catalog.manage like the rest of menu building, so
    // branch prices are set by the owner / store manager only. Widening
    // needs an owner decision, not a silent nav change.
    requirement: { anyOf: [PERM.catalogManage], tenantOnly: true },
  },
  {
    to: "/app/menu/import",
    label: "Import / Export",
    icon: Upload,
    group: "Menu",
    requirement: { anyOf: [PERM.catalogManage], tenantOnly: true },
  },
  { to: "/app/store", label: "Overview", icon: LayoutDashboard, group: "Shop", requirement: { allOf: [PERM.storeManage], tenantOnly: true } },
  { to: "/app/store/details", label: "Shop details", icon: StoreIcon, group: "Shop", requirement: { allOf: [PERM.storeManage], tenantOnly: true } },
  { to: "/app/store/branches", label: "Branches", icon: MapPin, group: "Shop", requirement: { allOf: [PERM.storeView] } },
  { to: "/app/store/tables-qr", label: "Tables & QR", icon: QrCode, group: "Shop", requirement: { anyOf: [PERM.tablesManage, PERM.storeManage] } },
  { to: "/app/store/orders-payments", label: "Orders & payments", icon: ReceiptText, group: "Shop", requirement: { allOf: [PERM.storeManage], tenantOnly: true } },
  { to: "/app/store/online", label: "Online shop", icon: ShoppingBag, group: "Shop", requirement: { allOf: [PERM.storeManage], tenantOnly: true } },
  { to: "/app/store/storefront", label: "Shop look & colours", icon: Palette, group: "Shop", requirement: { allOf: [PERM.storeManage], tenantOnly: true } },
  { to: "/app/store/domains", label: "Own web address", icon: Globe, group: "Shop", requirement: { allOf: [PERM.storeManage], tenantOnly: true } },
  {
    to: "/app/team",
    label: "Manage employees",
    icon: Users,
    group: "People & money",
    requirement: { anyOf: [PERM.tenantsMembersRead, PERM.accessRolesRead, PERM.accessAssignmentsRead] },
  },
  { to: "/app/customers", label: "Customers", icon: Users, group: "People & money", requirement: CUSTOMERS },
  { to: "/app/reports", label: "Reports", icon: TrendingUp, group: "People & money", requirement: REPORTS },
  { to: "/app/subscription", label: "Plan & bills", icon: CreditCard, group: "People & money", requirement: { allOf: [PERM.subscriptionView], tenantOnly: true } },
  { to: "/app/settings", label: "Settings", icon: SettingsIcon, group: "Account" },
  // Store Guide: visual help for every signed-in person; the page itself
  // permission-gates its sections, so no requirement here (kitchen-only
  // staff still get their orders section).
  { to: "/app/guide", label: "Guide", icon: BookOpen, group: "Account" },
];

export function visibleNav(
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
  // Tables & QR setup is tables.manage OR store.manage (backend any-of);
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
  { prefix: "/app/delivery", requirement: { anyOf: [PERM.ordersView, PERM.storeManage] } },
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

export function routeRequirement(pathname: string): PermissionRequirement | null {
  const matches = ROUTE_REQUIREMENTS.filter(
    (r) => pathname === r.prefix || pathname.startsWith(`${r.prefix}/`),
  ).sort((a, b) => b.prefix.length - a.prefix.length);
  return matches[0]?.requirement ?? null;
}
