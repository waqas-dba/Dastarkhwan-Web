/**
 * Branch workspace (P0b, owner approved 2026-12-30): the nine branch
 * settings live in three sections of /app/store/branches/:branchId/
 * :section — Details (Basics, Address & map, Opening hours),
 * Ordering (Ways to order, Delivery areas, Payment ways, Tables &
 * QR codes, building area) and Team & equipment (Team at this
 * branch, Branch printers). Each part keeps its own editor, save
 * boundary and permission gate; parts stack inside their section.
 * Old tab URLs (…/hours, …/people, aliases like …/payment) redirect
 * to their section with a #part- anchor, so bookmarks keep working.
 *
 * This module is the single source for section/part identity, old
 * aliases and part visibility, so the workspace, deep links and
 * tests cannot drift apart. Visibility mirrors the verified API
 * gates:
 * - Basics/Address/Hours/Ways: the branch route's store.view read;
 *   editing is store.manage or branches.manage here (page-enforced).
 * - Delivery areas: store.manage OR branches.manage in this branch.
 * - Payment ways: whole-business store.manage ONLY — a branch-only
 *   manager never sees the part.
 * - Tables & QR codes: tables.manage in THIS branch OR whole-business
 *   store.manage.
 * - Branch printers: store.manage OR branches.manage in this branch.
 * - Team at this branch: assignments-read in this branch or whole-business.
 * The building area is whole-shop (one boundary for every branch):
 * Ordering names it and links to its Shop home instead of embedding
 * a second editor. The Shop-workspace tabs stay as whole-shop entry
 * points with a (synced) branch picker.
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
  { key: "tables-qr", label: "Tables & QR codes" },
  { key: "printers", label: "Branch printers" },
  { key: "people", label: "Team at this branch" },
];

export function branchTab(key: string | null | undefined): BranchTab | null {
  return BRANCH_TABS.find((t) => t.key === key) ?? null;
}

export type BranchSectionKey = "details" | "ordering" | "team-equipment";

export interface BranchSection {
  key: BranchSectionKey;
  label: string;
  parts: BranchTabKey[];
}

/** Exactly three sections, in workspace order (owner P0b). */
export const BRANCH_SECTIONS: BranchSection[] = [
  { key: "details", label: "Details", parts: ["basics", "address", "hours"] },
  {
    key: "ordering",
    label: "Ordering",
    parts: ["ways-to-order", "delivery", "orders-payments", "tables-qr"],
  },
  { key: "team-equipment", label: "Team & equipment", parts: ["people", "printers"] },
];

export function branchSection(key: string | null | undefined): BranchSection | null {
  return BRANCH_SECTIONS.find((s) => s.key === key) ?? null;
}

export function sectionOfPart(part: BranchTabKey): BranchSection {
  return BRANCH_SECTIONS.find((s) => s.parts.includes(part))!;
}

/** Sections with at least one part this person may open. The tab
 *  strip itself always shows all three sections (staff see the
 *  lock inside a section they cannot open); this helper remains
 *  for callers that need the openable set. */
export function visibleBranchSections(visibleParts: BranchTabKey[]): BranchSection[] {
  return BRANCH_SECTIONS.filter((s) => s.parts.some((p) => visibleParts.includes(p)));
}

/** True when pathname is this branch's workspace (any section, or the
 *  bare branch URL): moving between its sections keeps unsaved edits
 *  mounted, so the leave blocker must exempt it — only the
 *  switch-section confirm applies there. Another branch, or anywhere
 *  else, is leaving. */
export function isSameBranchWorkspaceUrl(branchId: string, pathname: string): boolean {
  const base = `/app/store/branches/${branchId}`;
  return pathname === base || pathname.startsWith(`${base}/`);
}

/** Canonical branch-workspace URL for a section, optionally anchored
 *  to one part inside it. */
export function branchSectionUrl(
  branchId: string,
  section: BranchSectionKey,
  part?: BranchTabKey,
): string {
  return `/app/store/branches/${branchId}/${section}${part ? `#part-${part}` : ""}`;
}

/** URL for one part: its section, anchored to the part. Every old
 *  tab link in the app lands in the right section through this. */
export function branchTabUrl(branchId: string, key: BranchTabKey): string {
  return branchSectionUrl(branchId, sectionOfPart(key).key, key);
}

/** Old section names land on their part inside this branch. */
const SECTION_ALIASES: Record<string, BranchTabKey> = {
  overview: "basics",
  payment: "orders-payments",
  payments: "orders-payments",
  qr: "tables-qr",
  tables: "tables-qr",
  employees: "people",
  printer: "printers",
  printing: "printers",
};

/**
 * Resolve a :section route param. Returns the section to show, or a
 * redirect target when the param is an old tab/alias (land on its
 * section, anchored to the part), unknown, or a part this person
 * may not open (land on Details — never a dead end, never the
 * hidden part). A named section always resolves: staff without a
 * part in it see the prototype lock inside that tab.
 */
export function resolveBranchSection(
  branchId: string,
  section: string | undefined,
  visible: BranchTabKey[],
): { section: BranchSectionKey } | { redirect: string } {
  if (section === undefined) return { section: "details" };
  const asSection = branchSection(section);
  if (asSection) {
    // All three tabs always show (branch expert prototype): a
    // section with no part this person may open renders its plain
    // lock inside the tab instead of redirecting away. A hidden
    // PART (old tab URL) still lands on Details below.
    return { section: asSection.key };
  }
  const part = SECTION_ALIASES[section] ?? branchTab(section)?.key;
  if (part && visible.includes(part))
    return { redirect: branchTabUrl(branchId, part) };
  return { redirect: branchSectionUrl(branchId, "details") };
}

export interface BranchTabAccess {
  /** Whole-business store.manage (tenant set, not a branch role). */
  canManageShop: boolean;
  /** store.manage OR branches.manage in THIS branch (delivery gate). */
  canManageBranch: boolean;
  /** tables.manage in THIS branch (whole-business ∪ this branch only). */
  canManageTables: boolean;
  /** access assignments-read in this branch or whole-business. */
  canSeePeople: boolean;
  /** store.manage (whole-business) or branches.manage in this branch:
   *  the Printing settings write gate. */
  canManagePrinters: boolean;
}

/** Parts this person may open, in workspace order. Role matrix unchanged. */
export function visibleBranchTabs(access: BranchTabAccess): BranchTab[] {
  return BRANCH_TABS.filter((t) => {
    switch (t.key) {
      case "delivery":
        return access.canManageBranch;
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
