import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BranchProvider, BranchSelector } from "./BranchContext";
import { setSelectedBranchId } from "./branchState";
import type { MyBranch } from "@/lib/auth/useSession";

/** Switcher wording (UX-010): the branch picker/indicator takes the
 *  one shop-status vocabulary — owner-paused is "Paused by you",
 *  closed is "Closed forever", and an Active branch (hours not read
 *  here) carries no suffix/badge rather than a faked "Open now". */

const state = vi.hoisted(() => ({ branches: [] as MyBranch[] }));

vi.mock("@/lib/auth/useSession", () => ({
  useCurrentTenant: () => ({ tenantId: "t1", name: "Test Foods", isOwner: true, isDefault: true }),
  useTenantSession: () => ({ user: { id: "u1" }, isSignedIn: true }),
  usePermissions: () => ({
    access: { isMember: true, isOwner: true, permissions: ["store.view"], roles: ["Owner"], branches: [] },
    refetch: vi.fn(),
  }),
  useMyBranches: () => ({
    data: state.branches,
    isError: false,
    isSuccess: true,
    isLoading: false,
    refetch: vi.fn(),
  }),
}));

const branch = (branchId: string, name: string, status: string, isMain = false): MyBranch => ({
  branchId,
  name,
  status,
  isMain,
  accessLevel: "tenant",
  roles: [],
  permissions: [],
});

function renderSelector() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <BranchProvider>
        <BranchSelector />
      </BranchProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  setSelectedBranchId(null);
  state.branches = [];
});

describe("BranchSelector status words (UX-010)", () => {
  it("picker options suffix the shared words, Active carries none", () => {
    state.branches = [
      branch("b1", "Main", "Active", true),
      branch("b2", "North", "Suspended"),
      branch("b3", "Old Town", "Closed"),
      branch("b4", "New Site", "Draft"),
    ];
    renderSelector();
    const options = screen.getAllByRole("option").map((o) => o.textContent);
    expect(options).toContain("Main (main)");
    expect(options).toContain("North — Paused by you");
    expect(options).toContain("Old Town — Closed forever");
    expect(options).toContain("New Site — Not open yet");
    expect(screen.getByRole("option", { name: /Old Town/ })).toBeDisabled();
  });

  it("single owner-paused branch badges 'Paused by you', never bare 'Paused'", async () => {
    state.branches = [branch("b1", "Main", "Suspended", true)];
    renderSelector();
    expect(await screen.findByText("Paused by you")).toBeInTheDocument();
    expect(screen.queryByText("Paused")).toBeNull();
  });

  it("single Active branch shows no status badge (plain Open, hours unread)", async () => {
    state.branches = [branch("b1", "Main", "Active", true)];
    renderSelector();
    const indicator = await screen.findByRole("status");
    expect(indicator.textContent).toContain("Main");
    expect(indicator.textContent).not.toContain("Open");
  });
});
