import { describe, expect, it, vi, beforeEach } from "vitest";

const calls: string[] = [];
const menus = [
  { id: "a", name: "Menu A", isPublished: true, hasUnpublishedChanges: true, status: 0 },
  { id: "b", name: "Menu B", isPublished: true, hasUnpublishedChanges: true, status: 0 },
];
vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string) => {
    calls.push(path);
    if (path.includes("/products/") && path.endsWith("/menus")) return [menus[0]];
    if (path.includes("/publish")) return { ...menus[0], warnings: [] };
    return { items: menus, totalCount: menus.length, page: 1, pageSize: 50 };
  }),
  apiDownload: vi.fn(),
}));

import { publishAffectedMenus, publishAffectedMenusForProducts } from "./api";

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
});
