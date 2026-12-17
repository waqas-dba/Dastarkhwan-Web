import { enumName } from "@/lib/utils";
import { SESSION_STATUS } from "@/lib/enums";
import type { BranchSectionDto, BranchTableDto, TableSession } from "./api";

/** Canonical staff route for one table session (router: tables/sessions/:id). */
export function sessionPath(sessionId: string): string {
  return `/app/tables/sessions/${sessionId}`;
}

export type TableState = "free" | "eating" | "bill-asked" | "off" | "closed";

export const TABLE_STATE_LABEL: Record<TableState, string> = {
  free: "Free",
  eating: "Eating",
  "bill-asked": "Bill asked",
  off: "Turned off",
  closed: "Closed",
};

/** Floor state of one table from backend truth only: a live session is
 *  Open ("Eating") or BillRequested ("Bill asked"); no live session on an
 *  active table is "Free". There is no call-waiter state in the backend. */
export function tableState(
  table: BranchTableDto,
  session: TableSession | undefined,
): TableState {
  // A live session wins over "turned off": guests are sitting there even
  // if the table was deactivated mid-session.
  if (session) {
    const status = enumName(session.status, SESSION_STATUS);
    if (status === "BillRequested") return "bill-asked";
    if (status === "Open") return "eating";
  }
  if (!table.isActive) return "off";
  return "free";
}

export interface BillOrderLike {
  orderNumber: string;
  status: string | number;
  total: number;
  amountPaid: number;
  amountRefunded: number;
}

/** Mirrors the backend close rule (M5): every order Cancelled/Rejected, or
 *  Completed and settled (paid − refunded ≥ total). Returns what still
 *  blocks closing, in plain words, so staff are never left guessing. */
export function closeBlockers(orders: BillOrderLike[]): string[] {
  const blockers: string[] = [];
  for (const o of orders) {
    const status = enumName(o.status, [
      "PendingConfirmation", "Confirmed", "Preparing", "Ready", "Completed", "Rejected", "Cancelled",
    ]);
    if (status === "Cancelled" || status === "Rejected") continue;
    if (status === "Completed") {
      if (o.amountPaid - o.amountRefunded < o.total)
        blockers.push(`Order ${o.orderNumber} is finished but not fully paid — take it with “Take payment for whole table” below.`);
      continue;
    }
    const words: Record<string, string> = {
      PendingConfirmation: "waiting to be accepted",
      Confirmed: "accepted but not started",
      Preparing: "still being prepared",
      Ready: "ready but not handed over and completed",
    };
    blockers.push(
      `Order ${o.orderNumber} is ${words[status] ?? "not finished"} — it cannot be settled yet; finish it first, then pay for the whole table.`,
    );
  }
  return blockers;
}

export function isLiveSession(session: TableSession): boolean {
  const status = enumName(session.status, SESSION_STATUS);
  return status === "Open" || status === "BillRequested";
}

export interface FloorGroup {
  section: BranchSectionDto | null;
  tables: BranchTableDto[];
}

/** Group tables by area/section (section display order first, "No area"
 *  last), tables sorted by name within a group. Inactive sections keep
 *  their tables visible so nothing silently disappears from the floor. */
export function groupTablesBySection(
  tables: BranchTableDto[],
  sections: BranchSectionDto[],
): FloorGroup[] {
  const sortedSections = [...sections].sort(
    (a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name),
  );
  const byName = (a: BranchTableDto, b: BranchTableDto) =>
    a.name.localeCompare(b.name, undefined, { numeric: true });
  const groups: FloorGroup[] = [];
  for (const section of sortedSections) {
    const inSection = tables.filter((t) => t.sectionId === section.id).sort(byName);
    if (inSection.length > 0) groups.push({ section, tables: inSection });
  }
  const known = new Set(sortedSections.map((s) => s.id));
  const noArea = tables
    .filter((t) => !t.sectionId || !known.has(t.sectionId))
    .sort(byName);
  if (noArea.length > 0) groups.push({ section: null, tables: noArea });
  return groups;
}

/** "How many tables?" fast setup: the Table 1..N names that do not exist
 *  yet (active or turned off — names are unique among active tables, but
 *  reusing a turned-off table's name would confuse staff, so skip both). */
export function missingTableNames(existing: BranchTableDto[], wantedTotal: number): string[] {
  const have = new Set(existing.map((t) => t.name.trim().toLowerCase()));
  const missing: string[] = [];
  for (let n = 1; n <= wantedTotal; n++) {
    const name = `Table ${n}`;
    if (!have.has(name.toLowerCase())) missing.push(name);
  }
  return missing;
}

/** "My tables" for a waiter: tables whose live session is assigned to me,
 *  plus free tables (so the waiter can seat the next guests without
 *  switching views). Other waiters' occupied tables are hidden. */
export function visibleInMyTables(
  table: BranchTableDto,
  session: TableSession | undefined,
  myUserId: string | null,
): boolean {
  if (!session || !isLiveSession(session)) return true;
  return !!myUserId && session.waiterUserId === myUserId;
}
