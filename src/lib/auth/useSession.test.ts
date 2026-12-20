import { describe, expect, it } from "vitest";
import { canAccessAnyBranch, type EffectiveAccess } from "./useSession";

/** Any-branch permission check (review F-4b): device-level controls
 *  must not depend on which branch is currently selected. */

const access: EffectiveAccess = {
  isMember: true,
  isOwner: false,
  permissions: ["catalog.view"],
  roles: [],
  branches: [
    { branchId: "b1", roles: [], permissions: ["orders.view"] },
    { branchId: "b2", roles: [], permissions: ["kitchen.view"] },
  ],
};

describe("canAccessAnyBranch", () => {
  it("matches whole-business and any single branch grant", () => {
    expect(canAccessAnyBranch(access, "catalog.view")).toBe(true);
    expect(canAccessAnyBranch(access, "orders.view")).toBe(true);
    expect(canAccessAnyBranch(access, "kitchen.view")).toBe(true);
  });

  it("refuses permissions held nowhere and missing access", () => {
    expect(canAccessAnyBranch(access, "store.manage")).toBe(false);
    expect(canAccessAnyBranch(null, "orders.view")).toBe(false);
    expect(canAccessAnyBranch(undefined, "orders.view")).toBe(false);
  });
});
