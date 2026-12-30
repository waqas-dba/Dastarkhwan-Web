import { describe, expect, it, vi, beforeEach } from "vitest";

const calls: string[] = [];
// Menu A is live with NO unpublished-changes flag: a product-level
// edit (e.g. a new photo) must still republish it, because customers
// only see the publish snapshot and the flag is not proof the
// snapshot already carries the edit (owner report 2026-12-30: updated
// product image not showing on the frontend while the save claimed
// "Customers see it now").
const menus = [
  { id: "a", name: "Menu A", isPublished: true, hasUnpublishedChanges: false, status: 0 },
  { id: "b", name: "Menu B", isPublished: true, hasUnpublishedChanges: true, status: 0 },
  { id: "c", name: "Menu C", isPublished: false, hasUnpublishedChanges: true, status: 0 },
];
vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string) => {
    calls.push(path);
    if (path.includes("/products/") && path.endsWith("/menus")) return [menus[0], menus[2]];
    if (path.includes("/publish")) return { ...menus[0], warnings: [] };
    return { items: menus, totalCount: menus.length, page: 1, pageSize: 50 };
  }),
  apiDownload: vi.fn(),
}));

import {
  publishAffectedMenus,
  publishAffectedMenusForProduct,
  publishAffectedMenusForProducts,
  publishAllMenusForProduct,
} from "./api";

describe("C-A09 publish scope", () => {
  beforeEach(() => { calls.length = 0; });
  it("unscoped call publishes nothing", async () => {
    const out = await publishAffectedMenus();
    expect(out.published).toEqual([]);
    expect(calls.filter((c) => c.includes("/publish"))).toEqual([]);
  });
  it("product edit republishes only menus containing it, not stale menu B", async () => {
    const out = await publishAffectedMenusForProducts(["p1"]);
    expect(out.published).toEqual(["Menu A"]);
    expect(calls.filter((c) => c.includes("/publish"))).toEqual(["/catalog/menus/a/publish"]);
  });
  it("live menu without the stale flag is still republished after a product edit", async () => {
    const out = await publishAffectedMenusForProduct("p1");
    expect(out.published).toEqual(["Menu A"]);
    expect(out.notLive).toEqual(["Menu C"]);
    expect(calls.filter((c) => c.includes("/publish"))).toEqual(["/catalog/menus/a/publish"]);
  });
  it("Put live now publishes live-clean and draft containing menus alike", async () => {
    const out = await publishAllMenusForProduct("p1");
    expect(out.published).toEqual(["Menu A", "Menu C"]);
    expect(calls.filter((c) => c.includes("/publish"))).toEqual([
      "/catalog/menus/a/publish",
      "/catalog/menus/c/publish",
    ]);
  });
});
