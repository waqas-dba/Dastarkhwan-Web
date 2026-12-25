/**
 * BILL-11 branch-directory payload validation: the real
 * listCommissionBranches against a mocked transport. A malformed
 * payload must throw (caller's error + retry path), never reach the
 * picker as a render crash or a fake empty list.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { listCommissionBranches } from "./commission";

const apiRequestMock = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiRequest: (...args: unknown[]) => apiRequestMock(...args),
}));

const TENANT = "11111111-2222-3333-4444-555555555555";

beforeEach(() => apiRequestMock.mockReset());

describe("listCommissionBranches shape validation", () => {
  it("passes a well-formed list through (null/blank names included)", async () => {
    const rows = [
      { branchId: "b1", name: "Main Branch" },
      { branchId: "b2", name: null },
      { branchId: "b3", name: "  " },
      { branchId: "b4" },
    ];
    apiRequestMock.mockResolvedValue(rows);
    await expect(listCommissionBranches(TENANT)).resolves.toEqual(rows);
    expect(apiRequestMock).toHaveBeenCalledWith(
      `/platform/subscriptions/${TENANT}/commission/branches`,
      { auth: "platform" },
    );
  });

  it.each([
    ["object instead of array", {}],
    ["null entry", [null]],
    ["numeric name", [{ branchId: "b1", name: 123 }]],
    ["missing branchId", [{ name: "Main Branch" }]],
    ["numeric branchId", [{ branchId: 123, name: "Main Branch" }]],
    ["empty branchId", [{ branchId: "", name: "Main Branch" }]],
    ["bare string", "branches"],
    ["null payload", null],
  ])("throws on malformed payload: %s", async (_label, payload) => {
    apiRequestMock.mockResolvedValue(payload);
    await expect(listCommissionBranches(TENANT)).rejects.toThrow(
      "Malformed branch list",
    );
  });
});
