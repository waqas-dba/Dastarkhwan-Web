/**
 * Branch workspace (B3, UX-012/029/031): every branch setting lives as a
 * tab of /app/store/branches/:branchId/:tab — Basics, Address & map,
 * Opening hours, Ways to order, Delivery, Orders & payments,
 * Tables & QR, Printers, Employees. Delivery / Orders & payments / Tables & QR
 * embed the same page components their Shop-workspace / Delivery-area
 * homes render, with the branch fixed (no picker inside a branch).
 *
 * This module is the single source for tab identity, old section-name
 * aliases and tab visibility, so the workspace, deep links and tests
 * cannot drift apart. Visibility is the role matrix as shipped:
 * - Basics/Address/Hours/Ways: the branch route's store.view read;
 *   editing stays whole-business store.manage (page-enforced).
 * - Delivery and Orders & payments: whole-business store.manage, the
 *   exact gate their old homes had (Delivery settings tab, Shop tab).
 * - Tables & QR: tables.manage OR whole-business store.manage, the
 *   backend any-of its Shop tab keeps — a branch manager who could set
 *   up tables before still can, here and there.
 * - Printers: store.manage OR branches.manage in this branch — the
 *   exact write gate of PUT /printing/branches/{id}/settings, so the tab is hidden
 *   from people who could only look at disabled controls.
 * - Employees: assignments-read in this branch or whole-business.
 * The Shop-workspace tabs and /app/delivery?tab=settings stay as the
 * whole-shop entry points with a (synced) branch picker; their old
 * standalone routes keep redirecting to the Shop tab (B2), because a
 * tables.manage holder without store.view must not be redirected into
 * the store.view-guarded branch route.
 */
export type BranchTabKey =
  | "basics"
  | "address"
  | "hours"
  | "ways-to-order"
  | "delivery"
  | "orders-payments"
  | "tables-qr"
  | "printers"
  | "people";

export interface BranchTab {
  key: BranchTabKey;
  label: string;
}

export const BRANCH_TABS: BranchTab[] = [
  { key: "basics", label: "Basics" },
  { key: "address", label: "Address & map" },
  { key: "hours", label: "Opening hours" },
  { key: "ways-to-order", label: "Ways to order" },
  { key: "delivery", label: "Delivery areas" },
  { key: "orders-payments", label: "Payment ways" },
  { key: "tables-qr", label: "Table setup" },
  { key: "printers", label: "Printers" },
  { key: "people", label: "Team at this branch" },
];

export function branchTab(key: string | null | undefined): BranchTab | null {
  return BRANCH_TABS.find((t) => t.key === key) ?? null;
}

/** True when pathname is this branch's workspace (any tab, or the bare
 *  branch URL): moving between its tabs keeps unsaved edits mounted, so
 *  the leave blocker must exempt it — only the switch-tab confirm
 *  applies there. Another branch, or anywhere else, is leaving. */
export function isSameBranchWorkspaceUrl(branchId: string, pathname: string): boolean {
  const base = `/app/store/branches/${branchId}`;
  return pathname === base || pathname.startsWith(`${base}/`);
}

/** Canonical branch-workspace URL for a tab. */
export function branchTabUrl(branchId: string, key: BranchTabKey): string {
  return `/app/store/branches/${branchId}/${key}`;
}

/** Old section names land on their tab inside this branch, never on a
 *  link out to another home (the old link-as-tab deception, UX-012). */
const SECTION_ALIASES: Record<string, BranchTabKey> = {
  overview: "basics",
  payment: "orders-payments",
  payments: "orders-payments",
  qr: "tables-qr",
  tables: "tables-qr",
  employees: "people",
  printer: "printers",
  printing: "printers",
  delivery: "delivery",
};

/**
 * Resolve a :section route param to a tab. Returns the tab to show, or
 * a redirect target when the param is an alias / unknown / a tab this
 * person may not open (land on Basics, the first tab everyone with
 * branch read can open — never a dead end, never the hidden tab).
 */
export function resolveBranchSection(
  branchId: string,
  section: string | undefined,
  visible: BranchTabKey[],
): { tab: BranchTabKey } | { redirect: string } {
  if (section === undefined) return { tab: "basics" };
  const alias = SECTION_ALIASES[section];
  if (alias && alias !== section)
    return { redirect: branchTabUrl(branchId, alias) };
  const tab = branchTab(section);
  if (!tab || !visible.includes(tab.key))
    return { redirect: branchTabUrl(branchId, "basics") };
  return { tab: tab.key };
}

export interface BranchTabAccess {
  /** Whole-business store.manage (tenant set, not a branch role). */
  canManageShop: boolean;
  /** tables.manage in the effective (whole-business ∪ branch) set. */
  canManageTables: boolean;
  /** access assignments-read in this branch or whole-business. */
  canSeePeople: boolean;
  /** store.manage (whole-business) or branches.manage in this branch:
   *  the Printing settings write gate. */
  canManagePrinters: boolean;
}

/** Tabs this person may open, in workspace order. Role matrix unchanged. */
export function visibleBranchTabs(access: BranchTabAccess): BranchTab[] {
  return BRANCH_TABS.filter((t) => {
    switch (t.key) {
      case "delivery":
      case "orders-payments":
        return access.canManageShop;
      case "tables-qr":
        return access.canManageTables || access.canManageShop;
      case "printers":
        return access.canManagePrinters;
      case "people":
        return access.canSeePeople;
      default:
        return true;
    }
  });
}

export type EditedVsWorking =
  | { kind: "same"; branchName: string }
  | { kind: "all-branches"; editedName: string }
  | { kind: "different"; editedName: string; workingName: string };

/** Edited branch (this workspace) vs working branch (shell switcher,
 *  which drives orders/kitchen/delivery board). Pure so the banner
 *  wording and its tests share one derivation (UX-029). */
export function editedVsWorking(
  edited: { id: string; name: string },
  working: { id: string; name: string } | null,
): EditedVsWorking {
  if (!working) return { kind: "all-branches", editedName: edited.name };
  if (working.id === edited.id) return { kind: "same", branchName: edited.name };
  return { kind: "different", editedName: edited.name, workingName: working.name };
}
