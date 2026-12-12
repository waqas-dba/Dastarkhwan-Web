import {
  Bike,
  BookOpen,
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
  Settings as SettingsIcon,
  Store as StoreIcon,
  TrendingUp,
  Upload,
  Users,
  type LucideIcon,
} from "lucide-react";

/**
 * Permission-true navigation (owner directive 2026-12-10): a screen a person
 * is not assigned to is NOT VISIBLE — hidden, never shown disabled. Every
 * entry below is gated on the permission(s) the destination screen's own API
 * calls enforce (GET /access/me is the source; owner passes everything).
 *
 * Two deliberate narrowings, because the backend permission catalogue is
 * coarser than the screens:
 * - Shop settings ("My shop", branches, shop look, web address) gate on
 *   store.manage, not store.view. Waiters and managers hold store.view only
 *   so the tables page can read branches/tables; showing them shop settings
 *   they cannot change would be a false promise. (Manager store.manage is a
 *   pending owner decision in the backend — until then managers run the menu
 *   via catalog.manage and daily work via orders.*.)
 * - Menu screens gate on catalog.manage (the only permission catalog writes enforce;
 *   products.manage is enforced by no endpoint), not catalog.view /
 *   products.view. Waiter/kitchen/cashier hold the view permissions so order
 *   and table screens can read the menu; the menu builder is not their job.
 * - Customers and Reports: the backend enforces only orders.view, which every
 *   role holds — that would show sales reports and the customer book to
 *   waiters and kitchen staff. They additionally require billing.view
 *   (cashier, owner) or tenants.members.read (manager, owner — the manager
 *   template has no billing.view, a backend gap). Direct URLs are guarded by
 *   the same rule, so the screens are unreachable, not just unlisted.
 */
export interface PermissionRequirement {
  /** At least one of these must be held. */
  anyOf?: string[];
  /** Every one of these must be held. */
  allOf?: string[];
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

const CUSTOMERS_AND_REPORTS: PermissionRequirement = {
  allOf: ["orders.view"],
  anyOf: ["billing.view", "tenants.members.read"],
};

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  requirement?: PermissionRequirement;
  /** Sidebar group heading (Store redesign P1: one "My shop" group). */
  group?: string;
}

export const NAV: NavItem[] = [
  { to: "/app", label: "Home", icon: Home },
  { to: "/app/orders", label: "Orders", icon: ClipboardList, requirement: { allOf: ["orders.view"] } },
  {
    to: "/app/orders/new",
    label: "New order",
    icon: Plus,
    requirement: { anyOf: ["orders.create"] },
  },
  { to: "/app/kitchen", label: "Kitchen", icon: ClipboardList, requirement: { allOf: ["kitchen.view"] } },
  {
    to: "/app/delivery",
    label: "Delivery",
    icon: Bike,
    // Board needs orders.view; delivery settings need store.manage.
    // Either one opens the Delivery area (the other tab stays hidden).
    requirement: { anyOf: ["orders.view", "store.manage"] },
  },
  {
    to: "/app/tables",
    label: "Tables",
    icon: LayoutGrid,
    requirement: { allOf: ["tables.view", "orders.view"] },
  },
  {
    to: "/app/menu/builder",
    label: "Menu builder",
    icon: MenuIcon,
    requirement: { anyOf: ["catalog.manage"] },
  },
  {
    to: "/app/menu/products",
    label: "All foods",
    icon: BookOpen,
    requirement: { anyOf: ["catalog.manage"] },
  },
  {
    to: "/app/menu/import",
    label: "Import menu",
    icon: Upload,
    requirement: { anyOf: ["catalog.manage"] },
  },
  { to: "/app/customers", label: "Customers", icon: Users, requirement: CUSTOMERS_AND_REPORTS },
  { to: "/app/reports", label: "Reports", icon: TrendingUp, requirement: CUSTOMERS_AND_REPORTS },
  // Store redesign IA (Phase 0 §8.1): one "My shop" group — Overview,
  // Shop details, Branches, Tables & QR, Orders & payments, Your online
  // shop. Slug/domain/theme live under Your online shop (single home);
  // /app/store/domains stays routable from there.
  { to: "/app/store", label: "Overview", icon: LayoutDashboard, group: "My shop", requirement: { allOf: ["store.manage"] } },
  { to: "/app/store/details", label: "Shop details", icon: StoreIcon, group: "My shop", requirement: { allOf: ["store.manage"] } },
  { to: "/app/store/branches", label: "Branches", icon: LayoutGrid, group: "My shop", requirement: { allOf: ["store.manage"] } },
  { to: "/app/store/tables-qr", label: "Tables & QR", icon: QrCode, group: "My shop", requirement: { anyOf: ["tables.manage", "store.manage"] } },
  { to: "/app/store/orders-payments", label: "Orders & payments", icon: ReceiptText, group: "My shop", requirement: { allOf: ["store.manage"] } },
  { to: "/app/store/online", label: "Your online shop", icon: Palette, group: "My shop", requirement: { allOf: ["store.manage"] } },
  {
    to: "/app/team",
    label: "Your team",
    icon: Users,
    requirement: { anyOf: ["tenants.members.read", "access.roles.read"] },
  },
  { to: "/app/subscription", label: "Plan & bills", icon: CreditCard, requirement: { allOf: ["subscription.view"] } },
  { to: "/app/settings", label: "Settings", icon: SettingsIcon },
];

export function visibleNav(can: (permission: string) => boolean): NavItem[] {
  return NAV.filter((item) => meetsRequirement(can, item.requirement));
}

/** Mobile quick menu: the most-used destinations the person may actually
 *  open, capped at five so labels stay readable. */
const MOBILE_PREFERENCE = [
  "/app",
  "/app/orders",
  "/app/orders/new",
  "/app/tables",
  "/app/kitchen",
  "/app/delivery",
  "/app/menu/builder",
  "/app/menu/products",
  "/app/menu/import",
  "/app/store",
  "/app/settings",
];

export function mobileNav(can: (permission: string) => boolean): NavItem[] {
  const visible = visibleNav(can);
  return MOBILE_PREFERENCE.map((to) => visible.find((i) => i.to === to))
    .filter((i): i is NavItem => !!i)
    .slice(0, 5);
}

/** Mobile header menu ("more"): every destination the person may open that
 *  did not fit the five-slot bottom quick menu — Plan & bills for the
 *  owner, My shop / Branches / Your team, and so on. Without this a phone
 *  owner could not reach Plan & bills from navigation at all (G1): the
 *  bottom bar is daily-work destinations and stays capped at five, so
 *  occasional owner screens live one tap away in the header menu instead
 *  of displacing Orders/Tables/Kitchen. Permission-true like all nav. */
export function mobileMenuNav(can: (permission: string) => boolean): NavItem[] {
  const quick = new Set(mobileNav(can).map((i) => i.to));
  return visibleNav(can).filter((i) => !quick.has(i.to));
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
  { prefix: "/app/store/tables-qr", requirement: { anyOf: ["tables.manage", "store.manage"] } },
  { prefix: "/app/orders/new", requirement: { anyOf: ["orders.create"] } },
  { prefix: "/app/orders", requirement: { allOf: ["orders.view"] } },
  { prefix: "/app/notifications", requirement: { allOf: ["orders.view"] } },
  { prefix: "/app/kitchen", requirement: { allOf: ["kitchen.view"] } },
  { prefix: "/app/delivery", requirement: { anyOf: ["orders.view", "store.manage"] } },
  { prefix: "/app/tables", requirement: { allOf: ["tables.view", "orders.view"] } },
  { prefix: "/app/menu", requirement: { anyOf: ["catalog.manage"] } },
  { prefix: "/app/customers", requirement: CUSTOMERS_AND_REPORTS },
  { prefix: "/app/reports", requirement: CUSTOMERS_AND_REPORTS },
  { prefix: "/app/store", requirement: { allOf: ["store.manage"] } },
  { prefix: "/app/team", requirement: { anyOf: ["tenants.members.read", "access.roles.read"] } },
  { prefix: "/app/subscription", requirement: { allOf: ["subscription.view"] } },
];

export function routeRequirement(pathname: string): PermissionRequirement | null {
  const matches = ROUTE_REQUIREMENTS.filter(
    (r) => pathname === r.prefix || pathname.startsWith(`${r.prefix}/`),
  ).sort((a, b) => b.prefix.length - a.prefix.length);
  return matches[0]?.requirement ?? null;
}
