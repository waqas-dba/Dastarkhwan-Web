import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AddEmployeeDialog } from "./AddEmployeeFlow";

/**
 * D5 (real-stack 2026-12-28): at one branch the add-employee flow
 * opened with "Which branch will they work at?" and a single radio.
 * One branch = no choice: open on their details, no Branch step.
 * Mock-API only.
 */
vi.mock("@/lib/auth/useSession", () => ({
  usePermissions: () => ({
    access: { isOwner: true, permissions: [], branches: [] },
  }),
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string) => {
    if (path.includes("/employee-usage"))
      return {
        branchId: "b1",
        used: 0,
        limit: 5,
        isUnlimited: false,
        isConfigured: true,
        remaining: 5,
        isOverLimit: false,
      };
    if (path.includes("/roles")) return [];
    return null;
  }),
}));

function wrap(branches: { branchId: string; name: string }[]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <AddEmployeeDialog
        tenantId="t1"
        branches={branches}
        onClose={vi.fn()}
        onFinished={vi.fn()}
      />
    </QueryClientProvider>,
  );
}

describe("AddEmployeeDialog branch step (D5)", () => {
  it("one branch: no branch radio, opens on their details", async () => {
    wrap([{ branchId: "b1", name: "Main Branch" }]);
    expect(await screen.findByLabelText(/Their full name/)).toBeInTheDocument();
    expect(screen.queryByText(/Which branch will they work at/)).not.toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: /Main Branch/ })).not.toBeInTheDocument();
    expect(screen.getByText(/They will work at/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
  });

  it("two branches: branch choice is still asked", async () => {
    wrap([
      { branchId: "b1", name: "Main Branch" },
      { branchId: "b2", name: "City Branch" },
    ]);
    expect(await screen.findByText(/Which branch will they work at/)).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Main Branch/ })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /City Branch/ })).toBeInTheDocument();
  });
});
