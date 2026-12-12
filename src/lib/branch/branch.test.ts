import { describe, expect, it } from "vitest";
import { effectivePermissions, type EffectiveAccess } from "@/lib/auth/useSession";
import { roleDescription, roleLabel } from "@/lib/rolePresentation";
import {
  branchStorageKey,
  clearPersistedBranches,
  getSelectedBranchId,
  persistBranch,
  readPersistedBranch,
  setSelectedBranchId,
} from "./branchState";

const ACCESS: EffectiveAccess = {
  isMember: true,
  isOwner: false,
  permissions: ["tenants.members.read"],
  roles: ["Manager"],
  branches: [
    { branchId: "b1", roles: ["Branch Manager"], permissions: ["orders.view", "store.view"] },
    { branchId: "b2", roles: ["Cashier"], permissions: ["payments.confirm"] },
  ],
};

describe("branch permission union", () => {
  it("whole-business only when no branch is named", () => {
    const set = effectivePermissions(ACCESS, null);
    expect(set.has("tenants.members.read")).toBe(true);
    expect(set.has("orders.view")).toBe(false);
  });
  it("tenant ∪ named branch, never another branch", () => {
    const set = effectivePermissions(ACCESS, "b1");
    expect(set.has("orders.view")).toBe(true);
    expect(set.has("payments.confirm")).toBe(false);
  });
  it("selected branch drives the default effective set", () => {
    setSelectedBranchId("b2");
    expect(effectivePermissions(ACCESS).has("payments.confirm")).toBe(true);
    setSelectedBranchId(null);
  });
});

describe("branch persistence", () => {
  it("is keyed by tenant+user and cleared on sign-out", () => {
    persistBranch("t1", "u1", "b1");
    persistBranch("t1", "u2", "b2");
    localStorage.setItem("dk-kitchen-branch", "old");
    expect(readPersistedBranch("t1", "u1")).toBe("b1");
    expect(branchStorageKey("t1", "u1")).not.toBe(branchStorageKey("t1", "u2"));
    setSelectedBranchId("b1");
    clearPersistedBranches();
    expect(readPersistedBranch("t1", "u1")).toBeNull();
    expect(localStorage.getItem("dk-kitchen-branch")).toBeNull();
    expect(getSelectedBranchId()).toBeNull();
  });
});

describe("plain-language roles", () => {
  it("Manager reads as Business Manager, branch roles keep their names", () => {
    expect(roleLabel("Manager")).toBe("Business Manager");
    expect(roleLabel("Branch Manager")).toBe("Branch Manager");
    expect(roleLabel("Senior waiter")).toBe("Senior waiter");
    expect(roleDescription({ name: "Kitchen" })).toContain("kitchen orders");
    expect(roleDescription({ name: "Kitchen", description: "Own words" })).toBe("Own words");
  });
});
