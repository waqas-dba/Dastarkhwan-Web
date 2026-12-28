import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import KitchenPage, { isKitchenForbidden, kitchenRefusalReason } from "./KitchenPage";
import { ApiProblem } from "@/lib/api/problem";

/**
 * Kitchen board contextual visibility (kitchen.display): known
 * not-included explains and never polls; a queue 403 stops polling
 * and never renders fake-empty; unknown/paused/legacy/included keep
 * the board. Mock API only — not real-contract proof.
 */
const state = vi.hoisted(() => ({
  permissions: ["kitchen.view", "kitchen.update", "orders.view", "store.view", "subscription.view"] as string[],
  verdict: { state: "included" } as Record<string, unknown> | Error,
  queueError: null as Error | null,
  calls: [] as string[],
}));

vi.mock("@/lib/auth/useSession", () => ({
  usePermissions: () => ({
    can: (p: string) => state.permissions.includes(p),
    canTenant: (p: string) => state.permissions.includes(p),
    canInBranch: (p: string) => state.permissions.includes(p),
    access: { isMember: true, isOwner: true, permissions: state.permissions, roles: ["Owner"], branches: [] },
    effectivePermissions: new Set(state.permissions),
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(async () => ({})),
  }),
  useHasTenantScope: () => true,
}));

vi.mock("@/lib/branch/BranchContext", () => ({
  useBranch: () => ({
    selectedBranchId: "b1",
    branches: [{ branchId: "b1", name: "Main" }],
    selectedBranch: { branchId: "b1", name: "Main" },
    hasTenantWideAccess: true,
    isBranchOnly: false,
    selectBranch: vi.fn(),
  }),
}));

vi.mock("@/features/printing/api", () => ({
  PRINT_POLICY_DEGRADED_NOTE: "Print settings could not be loaded.",
  useBranchPrintPolicy: () => ({
    isLoading: false,
    isError: false,
    settings: { kitchenPrintingEnabled: false },
  }),
}));
vi.mock("@/features/printing/PrintActions", () => ({
  KitchenPrintButton: () => null,
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string) => {
    state.calls.push(path);
    if (path === "/subscription/kitchen-board-access") {
      if (state.verdict instanceof Error) throw state.verdict;
      return state.verdict;
    }
    if (path.startsWith("/store/branches")) {
      return { items: [{ id: "b1", name: "Main" }], totalCount: 1 };
    }
    if (path.startsWith("/orders/kitchen/queue")) {
      if (state.queueError) throw state.queueError;
      return { branchId: "b1", orders: [] };
    }
    if (path.startsWith("/orders")) return { items: [], totalCount: 0 };
    throw new Error(`unexpected ${path}`);
  }),
}));

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <KitchenPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const queueCalls = () => state.calls.filter((c) => c.includes("/orders/kitchen/queue")).length;
const discoveryCalls = () =>
  state.calls.filter((c) => c.startsWith("/orders?") || c.startsWith("/store/branches")).length;

beforeEach(() => {
  state.permissions = ["kitchen.view", "kitchen.update", "orders.view", "store.view", "subscription.view"];
  state.verdict = { state: "included" };
  state.queueError = null;
  state.calls = [];
});

describe("Kitchen board contextual visibility", () => {
  it("not_included: explain + upgrade, no queue or discovery polling, no fake-empty", async () => {
    state.verdict = { state: "not_included" };
    renderPage();
    expect(await screen.findByText("Kitchen board is not in your plan")).toBeInTheDocument();
    expect(screen.getByText(/does not include the kitchen board/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cook from Orders" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /See plans in Plan & bills/ })).toBeInTheDocument();
    expect(screen.queryByText(/No orders|Nothing to cook|queue is empty/i)).not.toBeInTheDocument();
    await waitFor(() => expect(state.calls).toContain("/subscription/kitchen-board-access"));
    expect(queueCalls()).toBe(0);
    expect(discoveryCalls()).toBe(0);
  });

  it("not_included staff without subscription.view: ask-the-owner wording, no plan link", async () => {
    state.verdict = { state: "not_included" };
    state.permissions = ["kitchen.view", "kitchen.update", "orders.view"];
    renderPage();
    expect(await screen.findByText(/Ask the owner/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /See plans/ })).not.toBeInTheDocument();
    expect(queueCalls()).toBe(0);
  });

  it.each(["included", "paused", "legacy_included"])(
    "%s: board renders and polls the queue",
    async (verdict) => {
      state.verdict = { state: verdict };
      renderPage();
      expect(await screen.findByText(/Working branch: Main/)).toBeInTheDocument();
      await waitFor(() => expect(queueCalls()).toBeGreaterThan(0));
      expect(screen.queryByText("Kitchen board is not in your plan")).not.toBeInTheDocument();
    },
  );

  it("verdict error (unknown): board still renders — unknown never hides", async () => {
    state.verdict = new ApiProblem(500, "server.error", "Boom");
    renderPage();
    expect(await screen.findByText(/Working branch: Main/)).toBeInTheDocument();
    await waitFor(() => expect(queueCalls()).toBeGreaterThan(0));
  });

  it("queue 403: plain explain, never fake-empty, polling stops", async () => {
    state.queueError = new ApiProblem(403, "subscription.feature_not_included", "Not included.");
    renderPage();
    expect(await screen.findByText("Kitchen board is not in your plan")).toBeInTheDocument();
    expect(screen.queryByText(/No orders|Nothing to cook|queue is empty/i)).not.toBeInTheDocument();
    const after = queueCalls();
    expect(after).toBeGreaterThan(0);
    // No further queue/discovery calls after the refusal latches.
    await new Promise((r) => setTimeout(r, 300));
    expect(queueCalls()).toBe(after);
  });

  it("paused verdict + queue 403: paused copy, never 'not in your plan'", async () => {
    state.verdict = { state: "paused" };
    state.queueError = new ApiProblem(403, "subscription.plan_paused", "Paused.");
    renderPage();
    expect(await screen.findByText("Kitchen board is paused with your plan")).toBeInTheDocument();
    expect(screen.getByText(/plan is paused right now/)).toBeInTheDocument();
    expect(screen.queryByText("Kitchen board is not in your plan")).not.toBeInTheDocument();
    expect(screen.queryByText(/does not include the kitchen board/)).not.toBeInTheDocument();
  });

  it("unclassified 403: unavailable copy, claims neither paused nor not-in-plan", async () => {
    state.queueError = new ApiProblem(403, "access.forbidden", "No.");
    renderPage();
    expect(await screen.findByText("Kitchen board is not available right now")).toBeInTheDocument();
    expect(screen.queryByText(/not in your plan|paused with your plan/)).not.toBeInTheDocument();
  });

  it("Try again resets the latch: board returns once the refusal clears", async () => {
    state.queueError = new ApiProblem(403, "subscription.feature_not_included", "Not included.");
    renderPage();
    expect(await screen.findByText("Kitchen board is not in your plan")).toBeInTheDocument();
    state.queueError = null;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/Working branch: Main/)).toBeInTheDocument();
    await waitFor(() => expect(queueCalls()).toBeGreaterThan(1));
  });

  it("kitchenRefusalReason classifies verdict first, then code", () => {
    expect(kitchenRefusalReason("paused", null)).toBe("paused");
    expect(kitchenRefusalReason("not_included", null)).toBe("not-in-plan");
    expect(kitchenRefusalReason("included", new ApiProblem(403, "subscription.suspended", "x"))).toBe("paused");
    expect(kitchenRefusalReason(undefined, new ApiProblem(403, "orders.kitchen_not_entitled", "x"))).toBe("not-in-plan");
    expect(kitchenRefusalReason("included", new ApiProblem(403, "access.forbidden", "x"))).toBe("unavailable");
  });

  it("isKitchenForbidden only matches 403 problems", () => {
    expect(isKitchenForbidden(new ApiProblem(403, "x", "y"))).toBe(true);
    expect(isKitchenForbidden(new ApiProblem(500, "x", "y"))).toBe(false);
    expect(isKitchenForbidden(new Error("no"))).toBe(false);
    expect(isKitchenForbidden(null)).toBe(false);
  });
});
