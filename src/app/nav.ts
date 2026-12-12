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
 * - Customers and Reports: the backend enforces only orders.view, which every
 *   role holds — that would show sales reports and the customer book to
 *   waiters and kitchen staff. They additionally require billing.view
 *   (cashier, owner) or tenants.members.read (manager, owner — the manager
 *   template has no billing.view, a backend gap). Direct URLs are guarded by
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
   *  of one group must stay next to each other in NAV. Home has no group
   *  (no heading above it). */
  group?: string;
}

export const NAV: NavItem[] = [
  { to: "/app", label: "Home", icon: Home },
  { to: "/app/orders", label: "Orders", icon: ClipboardList, group: "Daily work", requirement: { allOf: [PERM.ordersView] } },
  {
    to: "/app/orders/new",
    label: "New order",
    icon: Plus,
    group: "Daily work",
    requirement: { anyOf: [PERM.ordersCreate] },
  },
  { to: "/app/kitchen", label: "Kitchen", icon: ClipboardList, group: "Daily work", requirement: { allOf: [PERM.kitchenView] } },
  {
    to: "/app/delivery",
    label: "Delivery",
    icon: Bike,
    group: "Daily work",
    // Board needs orders.view; delivery settings need store.manage.
    // Either one opens the Delivery area (the other tab stays hidden).
    requirement: { anyOf: [PERM.ordersView, PERM.storeManage] },
  },
  {
    to: "/app/tables",
    label: "Tables",
    icon: LayoutGrid,
    group: "Daily work",
    requirement: { allOf: [PERM.tablesView, PERM.ordersView] },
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
    icon: BookOpen,
    group: "Menu",
    // Menu view: branch staff may look at the foods; changing them stays
    // whole-business catalog.manage (actions on the page are gated so).
    requirement: { anyOf: [PERM.catalogView, PERM.catalogManage] },
  },
  {
    to: "/app/menu/import",
    label: "Import menu",
    icon: Upload,
    group: "Menu",
    requirement: { anyOf: [PERM.catalogManage], tenantOnly: true },
  },
  { to: "/app/customers", label: "Customers", icon: Users, group: "Sales & customers", requirement: CUSTOMERS },
  { to: "/app/reports", label: "Reports", icon: TrendingUp, group: "Sales & customers", requirement: REPORTS },
  // Store redesign IA (Phase 0 §8.1): one "My shop" group — Overview,
  // Shop details, Branches, Tables & QR, Orders & payments, Your online
  // shop. Slug/domain/theme live under Your online shop (single home);
  // /app/store/domains stays routable from there.
  { to: "/app/store", label: "Overview", icon: LayoutDashboard, group: "My shop", requirement: { allOf: [PERM.storeManage], tenantOnly: true } },
  { to: "/app/store/details", label: "Shop details", icon: StoreIcon, group: "My shop", requirement: { allOf: [PERM.storeManage], tenantOnly: true } },
  { to: "/app/store/branches", label: "Branches", icon: LayoutGrid, group: "My shop", requirement: { allOf: [PERM.storeView] } },
  { to: "/app/store/tables-qr", label: "Tables & QR", icon: QrCode, group: "My shop", requirement: { anyOf: [PERM.tablesManage, PERM.storeManage] } },
  { to: "/app/store/orders-payments", label: "Orders & payments", icon: ReceiptText, group: "My shop", requirement: { allOf: [PERM.storeManage], tenantOnly: true } },
  { to: "/app/store/online", label: "Your online shop", icon: Palette, group: "My shop", requirement: { allOf: [PERM.storeManage], tenantOnly: true } },
  {
    to: "/app/team",
    label: "Manage employees",
    icon: Users,
    group: "Team & account",
    requirement: { anyOf: [PERM.tenantsMembersRead, PERM.accessRolesRead, PERM.accessAssignmentsRead] },
  },
  { to: "/app/subscription", label: "Plan & bills", icon: CreditCard, group: "Team & account", requirement: { allOf: [PERM.subscriptionView], tenantOnly: true } },
  { to: "/app/settings", label: "Settings", icon: SettingsIcon, group: "Team & account" },
];

export function visibleNav(
  can: (permission: string) => boolean,
  canTenant: (permission: string) => boolean = can,
): NavItem[] {
  return NAV.filter((item) => requirementMet(can, canTenant, item.requirement));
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

export function mobileNav(
  can: (permission: string) => boolean,
  canTenant: (permission: string) => boolean = can,
): NavItem[] {
  const visible = visibleNav(can, canTenant);
  return MOBILE_PREFERENCE.map((to) => visible.find((i) => i.to === to))
    .filter((i): i is NavItem => !!i)
    .slice(0, 5);
}

/** Mobile header menu (legacy "more" list): every destination the person may
 *  open that did not fit the five-slot quick menu. Kept exported because the
 *  shell now uses mobileBarNav / mobileMoreNav below, but the contract is
 *  still covered by nav.test.ts. */
export function mobileMenuNav(
  can: (permission: string) => boolean,
  canTenant: (permission: string) => boolean = can,
): NavItem[] {
  const quick = new Set(mobileNav(can, canTenant).map((i) => i.to));
  return visibleNav(can, canTenant).filter((i) => !quick.has(i.to));
}

/** Number of destination slots in the phone bottom bar. The bar always adds
 *  a fifth, labelled "More" button after these, so five equal columns keep
 *  every label readable on a small Android phone. */
export const MOBILE_BAR_SLOTS = 4;

/** Phone bottom bar: the first MOBILE_BAR_SLOTS daily destinations the
 *  person may open (same preference order as mobileNav). */
export function mobileBarNav(
  can: (permission: string) => boolean,
  canTenant: (permission: string) => boolean = can,
): NavItem[] {
  return mobileNav(can, canTenant).slice(0, MOBILE_BAR_SLOTS);
}

/** Phone "More" sheet: every destination the person may open that is not in
 *  the bottom bar, in normal navigation order so group headings stay
 *  together. Permission-true like all nav: Plan & bills for the owner is
 *  here, and never appears for staff without subscription.view. */
export function mobileMoreNav(
  can: (permission: string) => boolean,
  canTenant: (permission: string) => boolean = can,
): NavItem[] {
  const bar = new Set(mobileBarNav(can, canTenant).map((i) => i.to));
  return visibleNav(can, canTenant).filter((i) => !bar.has(i.to));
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
  // Menu: foods list is viewable with catalog.view; building/importing and
  // the food editor are whole-business catalog.manage.
  { prefix: "/app/menu/products/new", requirement: { anyOf: [PERM.catalogManage], tenantOnly: true } },
  { prefix: "/app/menu/builder", requirement: { anyOf: [PERM.catalogManage], tenantOnly: true } },
  { prefix: "/app/menu/import", requirement: { anyOf: [PERM.catalogManage], tenantOnly: true } },
  { prefix: "/app/menu/products", requirement: { anyOf: [PERM.catalogView, PERM.catalogManage] } },
  { prefix: "/app/menu", requirement: { anyOf: [PERM.catalogManage], tenantOnly: true } },
  { prefix: "/app/customers", requirement: CUSTOMERS },
  { prefix: "/app/reports", requirement: REPORTS },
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
