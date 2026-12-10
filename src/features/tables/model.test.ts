import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  groupTablesBySection,
  missingTableNames,
  sessionPath,
  tableState,
  closeBlockers,
  visibleInMyTables,
} from "./model";
import type { BranchSectionDto, BranchTableDto, TableSession } from "./api";

const table = (patch: Partial<BranchTableDto>): BranchTableDto => ({
  id: "t1",
  branchId: "b1",
  name: "Table 1",
  isActive: true,
  ...patch,
});
const session = (patch: Partial<TableSession>): TableSession => ({
  id: "s1",
  branchId: "b1",
  tableId: "t1",
  status: 0,
  openedAtUtc: "2026-12-10T10:00:00Z",
  concurrencyStamp: "stamp",
  ...patch,
});

describe("session route link", () => {
  it("links to the canonical session route the router defines", () => {
    expect(sessionPath("abc-123")).toBe("/app/tables/sessions/abc-123");
    const router = readFileSync("src/app/router.tsx", "utf8");
    expect(router).toContain('path: "tables/sessions/:sessionId"');
  });
});

describe("tableState", () => {
  it("maps backend states to floor words", () => {
    expect(tableState(table({}), undefined)).toBe("free");
    expect(tableState(table({}), session({ status: 0 }))).toBe("eating");
    expect(tableState(table({}), session({ status: 1 }))).toBe("bill-asked");
    expect(tableState(table({ isActive: false }), session({ status: 0 }))).toBe("eating"); // live session wins over off
    expect(tableState(table({ isActive: false }), undefined)).toBe("off");
    expect(tableState(table({}), session({ status: "BillRequested" }))).toBe("bill-asked");
  });
});

describe("missingTableNames", () => {
  it("creates Table 1..N on a fresh floor", () => {
    expect(missingTableNames([], 3)).toEqual(["Table 1", "Table 2", "Table 3"]);
  });
  it("only adds the missing numbers", () => {
    const existing = [table({ name: "Table 1" }), table({ id: "t2", name: "table 3" })];
    expect(missingTableNames(existing, 4)).toEqual(["Table 2", "Table 4"]);
    expect(missingTableNames(existing, 1)).toEqual([]);
  });
});

describe("groupTablesBySection", () => {
  it("groups by area in display order, no-area last, names numeric-sorted", () => {
    const sections: BranchSectionDto[] = [
      { id: "out", branchId: "b1", name: "Outside", displayOrder: 1, isActive: true },
      { id: "in", branchId: "b1", name: "Inside", displayOrder: 0, isActive: true },
    ];
    const tables = [
      table({ id: "a", name: "Table 10", sectionId: "in" }),
      table({ id: "b", name: "Table 2", sectionId: "in" }),
      table({ id: "c", name: "Table 1", sectionId: "out" }),
      table({ id: "d", name: "Family 1", sectionId: null }),
    ];
    const groups = groupTablesBySection(tables, sections);
    expect(groups.map((g) => g.section?.name ?? null)).toEqual(["Inside", "Outside", null]);
    expect(groups[0]!.tables.map((t) => t.name)).toEqual(["Table 2", "Table 10"]);
  });
});

describe("visibleInMyTables", () => {
  it("shows mine and free tables, hides other waiters' tables", () => {
    expect(visibleInMyTables(table({}), undefined, "me")).toBe(true);
    expect(visibleInMyTables(table({}), session({ waiterUserId: "me" }), "me")).toBe(true);
    expect(visibleInMyTables(table({}), session({ waiterUserId: "other" }), "me")).toBe(false);
    expect(visibleInMyTables(table({}), session({ waiterUserId: null }), "me")).toBe(false);
  });
});

describe("closeBlockers", () => {
  const o = (patch: Partial<Parameters<typeof closeBlockers>[0][number]>) => ({
    orderNumber: "1", status: 4, total: 500, amountPaid: 500, amountRefunded: 0, ...patch,
  });
  it("allows close when all terminal and settled", () => {
    expect(closeBlockers([o({}), o({ status: 6, amountPaid: 0 }), o({ status: 5, amountPaid: 0 })])).toEqual([]);
    expect(closeBlockers([])).toEqual([]);
  });
  it("blocks unfinished and unsettled orders with reasons", () => {
    expect(closeBlockers([o({ status: 2 })])[0]).toMatch(/being prepared/);
    expect(closeBlockers([o({ amountPaid: 0 })])[0]).toMatch(/not fully paid/);
    expect(closeBlockers([o({ amountPaid: 500, amountRefunded: 500 })])[0]).toMatch(/not fully paid/);
  });
});
