import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import PauseOrdersShortcut from "./PauseOrdersShortcut";
import type { BranchDto } from "@/features/store-admin/api";

const state = vi.hoisted(() => ({
  tenantPerms: ["store.manage"] as string[],
  branchPerms: {} as Record<string, string[]>,
  pauseBranch: vi.fn(async (..._args: unknown[]) => ({})),
  resumeBranch: vi.fn(async (..._args: unknown[]) => ({})),
  getBranch: vi.fn(async (..._args: unknown[]) => null as unknown),
}));

vi.mock("@/lib/auth/useSession", () => ({
  usePermissions: () => ({
    canTenant: (p: string) => state.tenantPerms.includes(p),
    canInBranch: (p: string, id: string) => (state.branchPerms[id] ?? []).includes(p),
    access: { permissions: state.tenantPerms, branches: [] },
  }),
}));

vi.mock("@/lib/branch/BranchContext", () => ({
  useBranch: () => ({
    branches: [
      {
        branchId: "b1",
        name: "Main Branch",
        status: "Active",
        isMain: true,
        accessLevel: "tenant",
        roles: [],
        permissions: state.branchPerms["b1"] ?? [],
      },
    ],
    selectedBranchId: "b1",
    selectedBranch: null,
    selectBranch: vi.fn(),
    hasTenantWideAccess: true,
    isBranchOnly: false,
    isLoading: false,
    branchesUnavailable: false,
    refetch: vi.fn(),
  }),
}));

vi.mock("@/features/store-admin/api", () => ({
  storeApi: {
    getBranch: (...args: unknown[]) => state.getBranch(...args),
    pauseBranch: (...args: unknown[]) => state.pauseBranch(...args),
    resumeBranch: (...args: unknown[]) => state.resumeBranch(...args),
  },
}));

const branch = (over: Partial<BranchDto> = {}): BranchDto =>
  ({
    id: "b1",
    name: "Main Branch",
    timezone: "Asia/Karachi",
    status: "Active",
    ...over,
  }) as BranchDto;

function renderShortcut(planBlocked = false, knownBranches: BranchDto[] = [branch()]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <PauseOrdersShortcut planBlocked={planBlocked} knownBranches={knownBranches} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  state.tenantPerms = ["store.manage"];
  state.branchPerms = {};
  state.pauseBranch.mockClear();
  state.resumeBranch.mockClear();
  state.getBranch.mockClear();
});

describe("Pause orders Today shortcut", () => {
  it("owner: dialog durations, customer preview, auto-resume note, sends reason", async () => {
    renderShortcut();
    fireEvent.click(screen.getByRole("button", { name: "Pause orders" }));
    expect(screen.getByText("30 minutes")).toBeInTheDocument();
    expect(screen.getByText("Until tomorrow morning")).toBeInTheDocument();
    expect(screen.getByText("Until I turn it back on")).toBeInTheDocument();
    expect(screen.getByText(/Paused for a while · Back at/)).toBeInTheDocument();
    expect(screen.getAllByText(/start again by themselves/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("radio", { name: /30 minutes/ }));
    fireEvent.change(screen.getByLabelText(/Note for your team/), {
      target: { value: "kitchen break" },
    });
    const before = Date.now();
    fireEvent.click(screen.getAllByRole("button", { name: "Pause orders" }).at(-1)!);
    await waitFor(() => expect(state.pauseBranch).toHaveBeenCalledTimes(1));
    const [id, until, reason] = state.pauseBranch.mock.calls[0] as [string, string, string];
    expect(id).toBe("b1");
    expect(reason).toBe("kitchen break");
    const untilMs = new Date(until).getTime();
    expect(untilMs).toBeGreaterThanOrEqual(before + 29 * 60_000);
    expect(untilMs).toBeLessThanOrEqual(Date.now() + 31 * 60_000);
    expect(await screen.findByText(/Orders paused at Main Branch/)).toBeInTheDocument();
  });

  it("paused state shows Resume + until time, resume calls the endpoint", async () => {
    const until = new Date(Date.now() + 60 * 60_000).toISOString();
    renderShortcut(false, [
      branch({ isPaused: true, pausedAtUtc: new Date().toISOString(), pausedUntilUtc: until }),
    ]);
    expect(screen.getByText(/Orders paused at Main Branch/)).toBeInTheDocument();
    expect(screen.getByText(/back .* by themselves/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pause orders" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Resume orders at Main Branch" }));
    await waitFor(() => expect(state.resumeBranch).toHaveBeenCalledWith("b1"));
  });

  it("absent without manage permission and absent when the plan is known blocked", () => {
    state.tenantPerms = ["orders.view"];
    const { unmount } = renderShortcut();
    expect(screen.queryByRole("button", { name: "Pause orders" })).toBeNull();
    unmount();
    state.tenantPerms = ["store.manage"];
    renderShortcut(true);
    expect(screen.queryByRole("button", { name: "Pause orders" })).toBeNull();
  });

  it("branch manager (branches.manage here, no store.manage) sees it via branch read", async () => {
    state.tenantPerms = ["orders.view"];
    state.branchPerms = { b1: ["branches.manage"] };
    state.getBranch.mockResolvedValue(branch());
    renderShortcut(false, []);
    expect(await screen.findByRole("button", { name: "Pause orders" })).toBeInTheDocument();
    expect(state.getBranch).toHaveBeenCalledWith("b1");
  });
});
