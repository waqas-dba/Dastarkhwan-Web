import { describe, expect, it } from "vitest";
import { branchScopeLine, branchScopeName, resolveBranchIdParam, showBranchSelector } from "./branchScope";

const one = [{ id: "b1", name: "Main Branch" }];
const two = [...one, { id: "b2", name: "City Branch" }];

describe("J-05 single-branch predicate", () => {
  it("selector only when there is a real choice", () => {
    expect(showBranchSelector(0)).toBe(false);
    expect(showBranchSelector(1)).toBe(false);
    expect(showBranchSelector(2)).toBe(true);
  });
  it("single branch scope names the branch, never All branches", () => {
    expect(branchScopeLine("Show branch", one, "")).toBe("Show branch: Main Branch");
    expect(branchScopeLine("Working branch", one, null)).toBe("Working branch: Main Branch");
  });
  it("stale branchId param resolves to the only branch at one branch", () => {
    expect(resolveBranchIdParam("ghost-branch", one)).toBe("b1");
    expect(resolveBranchIdParam("b1", one)).toBe("b1");
    expect(resolveBranchIdParam(null, one)).toBe("b1");
    // Scope line and resolved filter now name the same branch.
    expect(branchScopeLine("Show branch", one, resolveBranchIdParam("ghost", one))).toBe(
      "Show branch: Main Branch",
    );
  });
  it("stale param is dropped multi-branch; unknown list keeps it unjudged", () => {
    expect(resolveBranchIdParam("ghost", two)).toBeNull();
    expect(resolveBranchIdParam("b2", two)).toBe("b2");
    expect(resolveBranchIdParam(null, two)).toBeNull();
    expect(resolveBranchIdParam("b2", [])).toBe("b2");
    expect(resolveBranchIdParam(null, [])).toBeNull();
  });
  it("multi-branch scope keeps All only when nothing is selected", () => {
    expect(branchScopeName(two, "")).toBe("All branches");
    expect(branchScopeName(two, "b2")).toBe("City Branch");
  });
});
