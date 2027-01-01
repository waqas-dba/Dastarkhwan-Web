import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BranchProvider, BranchSelector, useBranch } from "./BranchContext";
import { setSelectedBranchId } from "./branchState";
import type { MyBranch } from "@/lib/auth/useSession";

/** Switcher wording (UX-010): the branch picker/indicator takes the
 *  one shop-status vocabulary — owner-paused is "Paused by you",
 *  closed is "Closed forever", and an Active branch (hours not read
 *  here) carries no suffix/badge rather than a faked "Open now". */

const state = vi.hoisted(() => ({
  branches: [] as MyBranch[] | undefined,
  isError: false,
  isSuccess: true,
  accessPermissions: ["store.view"] as string[],
  accessBranches: [] as { branchId: string; roles: string[]; permissions: string[] }[],
}));

vi.mock("@/lib/auth/useSession", () => ({
  useCurrentTenant: () => ({ tenantId: "t1", name: "Test Foods", isOwner: true, isDefault: true }),
  useTenantSession: () => ({ user: { id: "u1" }, isSignedIn: true }),
  usePermissions: () => ({
    access: {
      isMember: true,
      isOwner: true,
      permissions: state.accessPermissions,
      roles: ["Owner"],
      branches: state.accessBranches,
    },
    refetch: vi.fn(),
  }),
  useMyBranches: () => ({
    data: state.branches,
    isError: state.isError,
    isSuccess: state.isSuccess,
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
  state.isError = false;
  state.isSuccess = true;
  state.accessPermissions = ["store.view"];
  state.accessBranches = [];
});

function SelectedProbe() {
  const { selectedBranchId } = useBranch();
  return <p>selected:{selectedBranchId ?? "none"}</p>;
}

function renderProvider(qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const makeTree = () => (
    <QueryClientProvider client={qc}>
      <BranchProvider>
        <SelectedProbe />
      </BranchProvider>
    </QueryClientProvider>
  );
  const utils = render(makeTree());
  return { qc, ...utils, rerenderProvider: () => utils.rerender(makeTree()) };
}

describe("BranchSelector status words (UX-010)", () => {
  it("picker options suffix the shared words, Active carries none", () => {
    state.branches = [
      branch("b1", "Main", "Active", true),
      branch("b2", "North", "Suspended"),
      branch("b3", "Old Town", "Closed"),
      branch("b4", "New Site", "Draft"),
    ];
    renderSelector();
    fireEvent.click(screen.getByRole("combobox"));
    const options = screen.getAllByRole("option").map((o) => o.textContent ?? "");
    expect(options.some((t) => t.includes("Main"))).toBe(true);
    expect(options.some((t) => t.includes("North — Paused by you"))).toBe(true);
    expect(options.some((t) => t.includes("Old Town — Closed forever"))).toBe(true);
    expect(options.some((t) => t.includes("New Site — Not open yet"))).toBe(true);
    expect(screen.getByRole("option", { name: /Old Town/ })).toHaveAttribute("aria-disabled", "true");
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

describe("H3/D-M2: initial pick + revoked drop invalidate like a manual switch", () => {
  it("initial pick invalidates branch-scoped queries (not access/tenants)", async () => {
    state.branches = [branch("b1", "Main", "Active", true)];
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidate = vi.spyOn(qc, "invalidateQueries");
    renderProvider(qc);
    expect(await screen.findByText("selected:b1")).toBeInTheDocument();
    expect(invalidate).toHaveBeenCalled();
    const predicate = invalidate.mock.calls[0]?.[0]?.predicate as
      | ((q: { queryKey: unknown[] }) => boolean)
      | undefined;
    expect(predicate?.({ queryKey: ["orders"] })).toBe(true);
    expect(predicate?.({ queryKey: ["access", "me"] })).toBe(false);
    expect(predicate?.({ queryKey: ["tenants", "me"] })).toBe(false);
  });

  it("revoked drop invalidates too", async () => {
    localStorage.setItem("dk-branch:t1:u1", "b1");
    state.branches = [branch("b1", "Main", "Active", true), branch("b2", "North", "Active")];
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidate = vi.spyOn(qc, "invalidateQueries");
    const { rerenderProvider } = renderProvider(qc);
    expect(await screen.findByText("selected:b1")).toBeInTheDocument();
    const callsAfterPick = invalidate.mock.calls.length;
    // b1 access revoked: whole-business user drops to "all branches".
    state.branches = [branch("b2", "North", "Active")];
    rerenderProvider();
    expect(await screen.findByText("selected:none")).toBeInTheDocument();
    expect(invalidate.mock.calls.length).toBeGreaterThan(callsAfterPick);
  });

  it("D-M2: error fallback does not latch or overwrite the persisted pick; real data re-picks", async () => {
    localStorage.setItem("dk-branch:t1:u1", "b2");
    // my-branches errored; /access/me fallback knows only b1, and
    // the person is branch-only there — provisional pick is b1.
    state.branches = undefined;
    state.isError = true;
    state.isSuccess = false;
    state.accessPermissions = [];
    state.accessBranches = [{ branchId: "b1", roles: ["Cashier"], permissions: ["orders.view"] }];
    const { rerenderProvider } = renderProvider();
    expect(await screen.findByText("selected:b1")).toBeInTheDocument();
    // The real persisted pick survived the provisional one.
    expect(localStorage.getItem("dk-branch:t1:u1")).toBe("b2");
    // Real branch data arrives: re-pick from persisted against it.
    state.branches = [
      { ...branch("b1", "Main", "Active", true), accessLevel: "branch" },
      { ...branch("b2", "North", "Active"), accessLevel: "branch" },
    ];
    state.isError = false;
    state.isSuccess = true;
    rerenderProvider();
    expect(await screen.findByText("selected:b2")).toBeInTheDocument();
    expect(localStorage.getItem("dk-branch:t1:u1")).toBe("b2");
  });
});
