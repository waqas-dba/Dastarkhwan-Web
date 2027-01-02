import {
  Bell,
  Bike,
  BookOpen,
  Building2,
  CalendarCheck,
  ChartColumn,
  ChefHat,
  CircleUserRound,
  Eye,
  Globe,
  Link2,
  ListChecks,
  MapPin,
  Palette,
  PencilLine,
  Percent,
  Plus,
  Printer,
  QrCode,
  ReceiptText,
  Settings as SettingsIcon,
  ShieldCheck,
  Soup,
  Store as StoreIcon,
  Tag,
  TicketPercent,
  Upload,
  UserRound,
  Users,
  UtensilsCrossed,
  Wallet,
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

/** The eight flat sidebar homes (P0, owner approved 2026-12-30).
 *  Every destination belongs to exactly one home; the sidebar, tablet
 *  rail and phone More show homes only — one level, no expandable
 *  groups, no flyouts. Children stay reachable inside their home
 *  (in-page section strip, Shop hub, Settings sections) and by
 *  search shortcut; none is search-only. */
export type NavHomeKey =
  | "today" | "orders" | "kitchen" | "delivery" | "tables"
  | "menu" | "shop" | "reports" | "team" | "plan" | "settings";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  requirement?: PermissionRequirement;
  /** The one sidebar home this destination lives under. */
  home: NavHomeKey;
  /** Set only on the primary home items visibleNav returns. */
  homeKey?: NavHomeKey;
  group?: NavHome["group"];
  /** One plain line saying what is inside — phone More rows only
   *  (deep review: flat More with explanations, sidebar order). */
  description?: string;
  /** Extra route prefixes that light this item up, including workspace
   *  detail pages that sit below the destination route. */
  activePrefixes?: string[];
  /** Extra ?tab= values on the same path that should also light this item up
   *  (e.g. Online storefront owns online, look, domain; Tables & QR owns
   *  tables-qr). */
  activeTabs?: string[];
  /** Mobile bar only: the centre job tab, drawn raised and filled so the
   *  day's main action is findable by thumb and by eye. Only set on
   *  mobile-bar clones, never on NAV itself. */
  prominent?: boolean;
  /** Plain words a person may type in nav search for this screen
   *  (tax, riders, colours…). Search only — never a route or label. */
  synonyms?: string[];
  /** Inner destination of a home (a Shop tab, a Settings section,
   *  Advanced reports): reached inside its home and by search
   *  shortcut, never a duplicate sidebar/More row. */
  childOnly?: boolean;
  /** P1: a visible action inside its home, never a tab/section chip
   *  (New order in the shell header / phone centre; Import & export
   *  beside the Menu tabs; Preview is search/deep-link only — the
   *  visible customer view is "See as customer", owner 2026-12-31).
   *  The route, search-by-name attempt surface and deep links stay;
   *  ordinary tab strips skip it. */
  actionOnly?: boolean;
  /** P2: secondary inside its home page (Advanced reports below the
   *  basic summary), never a primary home tab. Search/deep link still
   *  land on it; ordinary tabs are Reports / Customers only. */
  secondary?: boolean;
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

/** Every tenant destination, each mapped to its one sidebar home.
 *  Order inside a home is the in-home section order. Alerts lives
 *  under Orders for active-state/search, but its ordinary entry is
 *  the topbar bell — never a nav row or section chip. */
export const NAV: NavItem[] = [
  { to: "/app", label: "Dashboard", icon: CalendarCheck, home: "today", synonyms: ["home", "dashboard", "overview"] },

  { to: "/app/orders", label: "Orders", icon: ReceiptText, home: "orders", requirement: { allOf: [PERM.ordersView] }, synonyms: ["sales orders", "order list", "print receipt", "receipt", "bill", "daily work"] },
  {
    to: "/app/orders/new",
    label: "New order",
    actionOnly: true,
    icon: Plus,
    home: "orders",
    requirement: { anyOf: [PERM.ordersCreate] },
    synonyms: ["take order", "create order", "counter order"],
  },
  { to: "/app/kitchen", label: "Kitchen", icon: ChefHat, home: "kitchen", entitlement: "kitchen.display", requirement: { allOf: [PERM.kitchenView] }, synonyms: ["cooking", "chef", "kitchen board", "kitchen ticket", "print kitchen ticket"] },
  {
    to: "/app/delivery",
    entitlement: "ordering.delivery",
    label: "Delivery",
    icon: Bike,
    home: "delivery",
    requirement: { allOf: [PERM.ordersView] },
    synonyms: ["delivery board", "delivery orders", "riders", "rider", "dispatch"],
  },
  {
    to: "/app/tables",
    entitlement: "ordering.dine_in",
    label: "Tables",
    icon: UtensilsCrossed,
    home: "tables",
    requirement: { allOf: [PERM.tablesView, PERM.ordersView] },
    synonyms: ["tables now", "tables", "dine in", "table sessions", "live tables", "open tables"],
  },
  {
    to: "/app/notifications",
    label: "Alerts",
    icon: Bell,
    home: "orders",
    requirement: { allOf: [PERM.ordersView] },
    synonyms: ["notifications", "new orders", "bell"],
  },

  {
    to: "/app/menu/products",
    label: "Foods",
    icon: Soup,
    home: "menu",
    requirement: { anyOf: [PERM.catalogView, PERM.catalogManage] },
    synonyms: ["all foods", "items", "products", "dishes"],
  },
  {
    to: "/app/menu/addons",
    entitlement: "store.digital_menu",
    label: "Extra choices",
    icon: ListChecks,
    home: "menu",
    requirement: { anyOf: [PERM.catalogManage], tenantOnly: true },
    synonyms: ["extra choices", "add-ons", "add-on groups", "extras", "add ons", "toppings", "options"],
  },
  {
    to: "/app/menu/deals",
    entitlement: "catalog.deals", grandfatheredBy: "deals",
    label: "Deals",
    icon: TicketPercent,
    home: "menu",
    requirement: { anyOf: [PERM.catalogManage], tenantOnly: true },
    synonyms: ["offers", "bundles", "discount deals"],
  },
  {
    // Single-menu management (owner 2027-01-01): no Menu tab and no
    // menu dropdown — Foods is the one menu (groups, order, Put
    // live now, seasonal dates all live there). The builder route
    // stays reachable by search/deep link only, under the layer.
    to: "/app/menu/builder",
    entitlement: "store.digital_menu",
    label: "Menu",
    actionOnly: true,
    icon: BookOpen,
    home: "menu",
    requirement: { anyOf: [PERM.catalogManage], tenantOnly: true },
    synonyms: ["menu builder", "edit menu", "publish menu", "put live", "groups"],
  },
  {
    to: "/app/menu/branch-prices",
    hideWhenSingleBranch: true,
    label: "Prices",
    icon: Tag,
    home: "menu",
    // Branch Sold/Price is branch-scoped daily work (owner
    // 2027-01-01): a branch manager holding catalog.manage for
    // their branch sees Prices for that branch only; the page
    // lists only branches they may access and the server
    // re-checks every write.
    requirement: { anyOf: [PERM.catalogManage] },
    synonyms: ["branch prices", "price per branch", "different price", "prices"],
  },
  {
    to: "/app/menu/preview",
    entitlement: "store.digital_menu",
    label: "Preview",
    actionOnly: true,
    icon: Eye,
    home: "menu",
    requirement: { anyOf: [PERM.catalogManage], tenantOnly: true },
    synonyms: ["preview menu", "preview", "see menu", "customer view", "check menu"],
  },
  {
    to: "/app/menu/import",
    entitlement: "store.digital_menu",
    label: "Import & export",
    actionOnly: true,
    icon: Upload,
    home: "menu",
    requirement: { anyOf: [PERM.catalogManage], tenantOnly: true },
    synonyms: ["import", "export", "spreadsheet", "excel", "upload menu", "download menu"],
  },

  { to: "/app/reports", label: "Reports", icon: ChartColumn, home: "reports", requirement: REPORTS, synonyms: ["sales", "income", "earnings", "summary", "insights", "reports & customers"] },
  { to: "/app/reports?advanced=1", home: "reports", label: "Advanced reports", icon: ChartColumn, childOnly: true, secondary: true, entitlement: "reports.advanced", requirement: REPORTS, synonyms: ["advanced reports", "detailed reports", "best selling", "sales each day"] },
  { to: "/app/customers", label: "Customers", icon: UserRound, home: "reports", requirement: CUSTOMERS, synonyms: ["customer book", "phone book", "insights", "reports & customers"] },

  // Shop sections in final frequent-first order (owner 2026-12-31,
  // no Overview): Branches, Delivery, Tables & QR, Details, Online,
  // Look, Policies, Tax, Domain, Business. Search
  // words for the retired overview land on Branches (setup strip)
  // and Business (pause/close) — never a dead destination.
  { to: "/app/store?tab=branches", label: "Branches", icon: MapPin, home: "shop", requirement: { allOf: [PERM.storeView] }, synonyms: ["branch", "locations", "opening hours", "hours", "payment ways", "branch printers", "printer", "printers", "print receipt", "kitchen ticket", "my shop", "shop status", "before you open", "finish setup", "start shop"] },
  { to: "/app/store?tab=delivery", home: "shop", label: "Delivery settings", icon: Bike, entitlement: "ordering.delivery", childOnly: true, requirement: { anyOf: [PERM.storeManage, PERM.branchesManage] }, synonyms: ["delivery fee", "delivery on off", "delivery area", "zones", "delivery areas"] },
  { to: "/app/store?tab=tables-qr", home: "shop", label: "Tables & QR codes", icon: QrCode, entitlement: "ordering.dine_in", childOnly: true, requirement: { anyOf: [PERM.tablesManage, PERM.storeManage] }, synonyms: ["table setup", "tables and qr", "table setup & qr", "qr code", "qr codes", "qr", "table qr", "add table", "table areas", "dine in check"] },
  { to: "/app/store?tab=details", home: "shop", label: "Details", icon: PencilLine, childOnly: true, requirement: { allOf: [PERM.storeManage], tenantOnly: true }, synonyms: ["details & pictures", "shop details", "shop name", "phone", "address", "logo", "cover picture", "cover", "contact", "map pin"] },
  { to: "/app/store?tab=online", home: "shop", label: "Shop link & sharing", icon: Globe, childOnly: true, entitlement: "store.digital_menu", requirement: { allOf: [PERM.storeManage], tenantOnly: true }, synonyms: ["online shop", "link & sharing", "shop link", "share shop", "share", "website address", "address name", "slug", "look", "colours", "theme", "custom domain"] },
  { to: "/app/store?tab=look", home: "shop", label: "Look & colours", icon: Palette, childOnly: true, requirement: { allOf: [PERM.storeManage], tenantOnly: true }, synonyms: ["shop look", "colours", "colors", "theme", "design"] , entitlement: "storefront.customization", },
  { to: "/app/store?tab=policies", home: "shop", label: "Policies", icon: ShieldCheck, childOnly: true, requirement: { allOf: [PERM.storeManage], tenantOnly: true }, synonyms: ["customer policies", "privacy", "privacy policy", "terms", "ordering terms", "legal & policies", "privacy & terms"] },
  { to: "/app/store?tab=tax", home: "shop", label: "Tax & charges", icon: Percent, childOnly: true, requirement: { allOf: [PERM.storeManage], tenantOnly: true }, synonyms: ["tax", "service charge", "discount approval", "discount", "charges", "orders & payments"] },
  { to: "/app/store?tab=domain", home: "shop", label: "Own web address", icon: Link2, childOnly: true, requirement: { allOf: [PERM.storeManage], tenantOnly: true }, synonyms: ["own web address", "domain", "website", "custom domain"] , entitlement: "store.custom_domain", grandfatheredBy: "domains", },
  { to: "/app/store?tab=business", label: "Business account", icon: Building2, home: "shop", childOnly: true, requirement: { allOf: [PERM.storeManage], tenantOnly: true }, synonyms: ["business", "business name", "exports", "downloads", "activity", "pause shop", "close shop", "re-open shop"] },

  {
    to: "/app/team",
    label: "Team",
    icon: Users,
    home: "team",
    requirement: { anyOf: [PERM.tenantsMembersRead, PERM.accessRolesRead, PERM.accessAssignmentsRead] },
    synonyms: ["manage employees", "staff", "employees", "jobs", "roles", "roles & access", "access"],
  },
  { to: "/app/subscription", label: "Plan & bills", icon: Wallet, home: "plan", requirement: { allOf: [PERM.subscriptionView], tenantOnly: true }, synonyms: ["bills", "plan", "subscription", "payment due", "renew"] },

  // P2 Settings sections: every essential section is a visible tab
  // inside Settings (My account / Preferences always; Printing /
  // Phone alerts contextual) — search shortcuts land on the same
  // tabs, nothing essential is search-only.
  { to: "/app/settings?section=account", home: "settings", label: "My account", icon: CircleUserRound, childOnly: true, synonyms: ["my account", "account", "password", "change password", "switch business", "sign out", "delete account", "google sign in"] },
  { to: "/app/settings?section=preferences", home: "settings", label: "Preferences", icon: Palette, childOnly: true, synonyms: ["preferences", "appearance", "dark mode", "light mode", "app colour", "sound", "new order sound"] },
  { to: "/app/settings?section=printing", home: "settings", label: "Printing on this device", icon: Printer, childOnly: true, flag: "printing.enabled", requirement: { anyOf: [PERM.ordersView, PERM.kitchenView] }, synonyms: ["printing", "printer", "paper size", "test print", "receipt printer"] },
  { to: "/app/settings?section=phone-alerts", home: "settings", label: "Phone alerts", icon: Bell, childOnly: true, entitlement: "notifications.push_alerts", flag: "notifications.push_delivery", synonyms: ["phone alerts", "push alerts", "alerts on this phone", "notifications on phone"] },
  { to: "/app/settings", label: "Settings", icon: SettingsIcon, home: "settings", synonyms: ["settings", "account", "my account", "password", "appearance", "dark mode", "switch business", "sound", "delete account", "printer", "printing", "paper size", "test print"] },
];

export interface NavHome {
  key: NavHomeKey;
  label: string;
  /** Sidebar group heading (separate homes prototype 2027-01-02). */
  group: "Run today" | "Run shop" | "Account";
  /** Plain explanation shown under the label in phone More. */
  description: string;
  icon: LucideIcon;
  /** Landing destinations in priority order: the first one this
   *  person may ordinarily open is where the home row goes (Menu
   *  builder for managers, Foods for view-only staff; Branches
   *  for Shop, Delivery/Tables for branch-only jobs). */
  landings: string[];
}

/** Separate sidebar homes (owner 2027-01-02, exact prototype):
 *  eleven homes grouped Run today / Run shop / Account. Orders,
 *  Kitchen, Delivery and Tables are separate staff jobs — not
 *  separate order kinds; one order travels between them. */
export const NAV_HOMES: NavHome[] = [
  { key: "today", label: "Dashboard", group: "Run today", description: "See today, urgent first", icon: CalendarCheck, landings: ["/app"] },
  { key: "orders", label: "Orders", group: "Run today", description: "Answer + find", icon: ReceiptText, landings: ["/app/orders", "/app/orders/new"] },
  { key: "kitchen", label: "Kitchen", group: "Run today", description: "Cook only", icon: ChefHat, landings: ["/app/kitchen"] },
  { key: "delivery", label: "Delivery", group: "Run today", description: "Rider + cash", icon: Bike, landings: ["/app/delivery"] },
  { key: "tables", label: "Tables", group: "Run today", description: "Floor + bills", icon: UtensilsCrossed, landings: ["/app/tables"] },
  { key: "menu", label: "Menu", group: "Run shop", description: "Foods, deals, prices", icon: BookOpen, landings: ["/app/menu/products"] },
  { key: "shop", label: "Shop", group: "Run shop", description: "Branches and setup", icon: StoreIcon, landings: ["/app/store?tab=branches", "/app/store?tab=delivery", "/app/store?tab=tables-qr"] },
  { key: "reports", label: "Reports & customers", group: "Run shop", description: "Sales and customer book", icon: ChartColumn, landings: ["/app/reports", "/app/customers"] },
  { key: "team", label: "Team", group: "Run shop", description: "People and jobs", icon: Users, landings: ["/app/team"] },
  { key: "plan", label: "Plan & bills", group: "Account", description: "Pay and receipts", icon: Wallet, landings: ["/app/subscription"] },
  { key: "settings", label: "Settings", group: "Account", description: "My account and this app", icon: SettingsIcon, landings: ["/app/settings"] },
];

export function navHomeLabel(key: NavHomeKey): string {
  return NAV_HOMES.find((h) => h.key === key)?.label ?? key;
}

/** Ordinary child destinations this person may open: permission-true
 *  and entitlement/flag-true (not included / born-dark = absent).
 *  These render inside their home, never in the sidebar. */
export function childNav(
  can: (permission: string) => boolean,
  canTenant: (permission: string) => boolean = can,
  ctx?: NavVisibilityContext,
): NavItem[] {
  return NAV.filter(
    (item) => requirementMet(can, canTenant, item.requirement) && navItemInOrdinaryNav(item, ctx),
  );
}

/** Visible tab children of one home, in tab order (Menu =
 *  Foods/Extra choices/Deals/Prices — one menu, no Menu tab
 *  (owner 2027-01-01); Orders =
 *  Orders/Kitchen/Delivery/Tables). Alerts is excluded (topbar bell)
 *  and actionOnly items are excluded (shell header / beside-tab
 *  actions, never tabs). Prices carries hideWhenSingleBranch, so it
 *  appears only when branch pricing can actually differ;
 *  Kitchen/Delivery/Tables/Deals follow their entitlement verdicts. */
export function homeChildren(
  can: (permission: string) => boolean,
  canTenant: (permission: string) => boolean = can,
  ctx?: NavVisibilityContext,
  home?: NavHomeKey,
): NavItem[] {
  return childNav(can, canTenant, ctx).filter(
    (item) =>
      item.home === home &&
      item.to !== "/app/notifications" &&
      !item.actionOnly &&
      !item.secondary,
  );
}

/** Visible beside-tab actions of one home (Menu: Import & export
 *  only — Preview stays a search/deep-link destination so the tab
 *  row never shows two customer-view promises, owner 2026-12-31),
 *  permission/entitlement-true like the tabs. New order is
 *  deliberately not rendered from here: the shell owns exactly one
 *  per breakpoint (desktop/tablet header, phone centre). */
export function homeActions(
  can: (permission: string) => boolean,
  canTenant: (permission: string) => boolean = can,
  ctx?: NavVisibilityContext,
  home?: NavHomeKey,
): NavItem[] {
  if (home !== "menu") return [];
  return childNav(can, canTenant, ctx).filter(
    (item) => item.home === home && item.to === "/app/menu/import",
  );
}

/** The flat sidebar / rail / More list: at most the eight homes, a
 *  home present only when this person may ordinarily open at least
 *  one destination inside it (no permission = absent; a home whose
 *  every child is not-in-plan/born-dark is absent too). Today and
 *  Settings are ungated, so they are always present. */
export function visibleNav(
  can: (permission: string) => boolean,
  canTenant: (permission: string) => boolean = can,
  ctx?: NavVisibilityContext,
): NavItem[] {
  const children = childNav(can, canTenant, ctx);
  const homes: NavItem[] = [];
  for (const home of NAV_HOMES) {
    const mine = children.filter((i) => i.home === home.key && i.to !== "/app/notifications");
    if (mine.length === 0) continue;
    const landing =
      home.landings.map((to) => mine.find((i) => i.to === to)).find(Boolean) ?? mine[0]!;
    homes.push({
      to: landing.to,
      label: home.label,
      description: home.description,
      icon: home.icon,
      home: home.key,
      homeKey: home.key,
      group: home.group,
    });
  }
  return homes;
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
  const visible = new Map(childNav(can, canTenant, ctx).map((i) => [i.to, i]));
  const team = visible.get("/app/team");
  const centreCandidates: (NavItem | undefined)[] = [
    visible.get("/app/orders/new"),
    visible.get("/app/kitchen"),
    visible.get("/app/tables"),
    team ? { ...team, label: "Team" } : undefined,
    visible.get("/app/delivery"),
    visible.get("/app/notifications"),
  ];
  // Single menu: phone Menu opens Foods (the one menu) for everyone.
  const menu = visible.get("/app/menu/products");
  // Stable centre (deep review): the role's main job stays in the
  // centre slot (third of five with More) even when Orders/Menu are
  // absent — fillers take the empty side slots first, never pushing
  // the centre job sideways. Owner order is unchanged.
  const used = new Set<string>();
  const take = (item: NavItem | undefined) => {
    if (!item || used.has(item.to)) return undefined;
    used.add(item.to);
    return item;
  };
  const left = [take(visible.get("/app")), take(visible.get("/app/orders"))].filter(
    (i): i is NavItem => !!i,
  );
  const centreItem = centreCandidates.map((i) => (i && !used.has(i.to) ? i : undefined)).find(Boolean);
  const centreTaken = take(centreItem);
  const right = [
    take(menu ? { ...menu, label: "Menu", activePrefixes: ["/app/menu"] } : undefined),
  ].filter((i): i is NavItem => !!i);
  const fillers = [...centreCandidates, visible.get("/app/settings")];
  if (centreTaken) {
    for (const candidate of fillers) {
      if (left.length >= 2) break;
      const filler = take(candidate);
      if (filler) left.push(filler);
    }
  }
  const tabs = [...left, ...(centreTaken ? [{ ...centreTaken, prominent: true }] : []), ...right];
  for (const item of fillers) {
    if (tabs.length >= MOBILE_BAR_SLOTS) break;
    const filler = take(item);
    if (filler) tabs.push(filler);
  }
  return tabs.slice(0, MOBILE_BAR_SLOTS);
}

/** Phone "More" sheet: the flat homes not already in the bottom
 *  bar, in sidebar order — no groups, no pinned duplicates. Plan &
 *  bills is one of at most five short rows, visible without
 *  scrolling for subscription.view holders, absent for everyone
 *  else (permission-true like all nav). */
export function mobileMoreNav(
  can: (permission: string) => boolean,
  canTenant: (permission: string) => boolean = can,
  ctx?: NavVisibilityContext,
): NavItem[] {
  const barHomes = new Set(mobileBarTabs(can, canTenant, ctx).map((i) => i.home));
  return visibleNav(can, canTenant, ctx).filter((i) => !barHomes.has(i.home));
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
    const hay = [item.label, navHomeLabel(item.home), ...(item.synonyms ?? [])]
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

/** Route match strength for one destination: longest matching route
 *  wins, so /app/orders/new matches New order over Orders and a
 *  branch detail matches Branches. Bare /app/store and the retired
 *  ?tab=overview match Branches, the Shop landing. */
function navMatchLength(candidate: NavItem, pathname: string, search: string): number {
  const [path, query] = candidate.to.split("?");
  // A tab/section deep link lights only on its own tab/section (or
  // declared activeTabs), and outranks the plain workspace entry.
  if (query) {
    if (query === "tab=branches" && pathname.startsWith("/app/store/branches/"))
      return candidate.to.length + 10;
    if (query === "tab=branches" && pathname === path) {
      const tab = new URLSearchParams(search).get("tab");
      if (!tab || tab === "overview") return candidate.to.length + 9;
    }
    if (pathname !== path) return -1;
    const wanted = new URLSearchParams(query);
    const current = new URLSearchParams(search);
    if ([...wanted].every(([k, v]) => current.get(k) === v))
      return candidate.to.length + 10;
    const currentTab = current.get("tab");
    if (currentTab && candidate.activeTabs?.includes(currentTab))
      return candidate.to.length + 9;
    return -1;
  }
  if (path === "/app") return pathname === path ? path.length : -1;
  return pathname === path || pathname.startsWith(`${path}/`) ? path!.length : -1;
}

/** Which sidebar home a route belongs to (active row, section
 *  strip, breadcrumb): the home of the best-matching destination.
 *  Unknown tenant paths belong to no home. */
export function homeForPath(pathname: string, search = ""): NavHomeKey | null {
  let best: NavItem | null = null;
  let bestLength = -1;
  for (const item of NAV) {
    const length = navMatchLength(item, pathname, search);
    if (length > bestLength) {
      bestLength = length;
      best = item;
    }
  }
  return bestLength >= 0 && best ? best.home : null;
}

/** Which nav item is lit. A primary home row lights on every route
 *  inside its home; a child destination lights only on its own
 *  route (longest match wins among the compared set). */
export function isNavItemActive(
  items: NavItem[],
  item: NavItem,
  pathname: string,
  search = "",
): boolean {
  if (item.homeKey) return homeForPath(pathname, search) === item.homeKey;
  const mine = navMatchLength(item, pathname, search);
  if (mine < 0) return false;
  return items.every(
    (other) => other === item || other.homeKey || navMatchLength(other, pathname, search) < mine,
  );
}

export interface Breadcrumb {
  /** Sidebar home label; null when it would only repeat the page
   *  title or the parent label (Orders/Team/Settings). */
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

/** Breadcrumb from the nav model (single source): home + ancestors
 *  for detail routes. Receipt nests under its order (Orders › Order
 *  › Receipt). A home that merely repeats the screen/parent label
 *  is dropped, and a top-level screen left with nothing but its own
 *  title (Orders, Settings) gets no breadcrumb at all — the H1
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
  const homeLabel = navHomeLabel(item.home);
  const group = homeLabel !== item.label ? homeLabel : null;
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
  // Prices easy (owner 2027-01-02): catalog.view reaches Prices
  // view-only (cashier); changing still needs catalog.manage in
  // that branch, and waiter/kitchen get the page's plain state.
  // The Prices TAB above stays catalog.manage-only (nav truth).
  { prefix: "/app/menu/branch-prices", requirement: { anyOf: [PERM.catalogView, PERM.catalogManage] } },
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
