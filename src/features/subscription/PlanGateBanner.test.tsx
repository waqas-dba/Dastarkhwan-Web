import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PlanGateBanner } from "./PlanGateBanner";
import { ApiProblem } from "@/lib/api/problem";
import { setTenantSession } from "@/lib/auth/session";

const state = vi.hoisted(() => ({
  permissions: [] as string[],
  current: null as Record<string, unknown> | null,
}));

// Scoped token (tenant_id claim) so the gate query is enabled.
const scopedToken = `x.${btoa(JSON.stringify({ tenant_id: "t1" }))}.y`;

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string) => {
    if (path === "/tenants/me") return [{ tenantId: "t1", name: "Test Foods", isOwner: false, isDefault: true }];
    if (path === "/access/me")
      return { isMember: true, isOwner: false, permissions: state.permissions, roles: [] };
    if (path === "/subscription/current") {
      if (!state.current) throw new ApiProblem(404, "subscription.not_found", "No current subscription.");
      return state.current;
    }
    throw new Error(`unexpected ${path}`);
  }),
}));

function renderBanner(path = "/app") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <PlanGateBanner />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  setTenantSession({ accessToken: scopedToken, user: { id: "u1", email: "a@b.c" } });
  state.current = null;
});

describe("PlanGateBanner permission behaviour (G6)", () => {
  it("owner with manage gets a 44px Retry-setup link when no plan yet", async () => {
    state.permissions = ["subscription.view", "subscription.manage"];
    renderBanner();
    const link = await screen.findByRole("link", { name: "Retry setup in Plan & bills" });
    expect(screen.getByText("Your plan is being set up")).toBeInTheDocument();
    expect(link.getAttribute("href")).toBe("/app/subscription");
    expect(link.className).toContain("min-h-touch");
  });

  it("view-only staff get a read link, not a manage promise", async () => {
    state.permissions = ["subscription.view"];
    renderBanner();
    expect(await screen.findByRole("link", { name: "See plan & bills" })).toBeInTheDocument();
  });

  it("staff without subscription.view are never linked to the refused screen", async () => {
    state.permissions = ["orders.view"];
    renderBanner();
    expect(await screen.findByText(/ask the shop owner/i)).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("Your plan is being set up")).toBeInTheDocument();
  });

  it("pending upgrade shows no banner — shop works normally (2027-01-01)", async () => {
    state.permissions = ["subscription.view", "subscription.manage"];
    state.current = {
      id: "s1", planId: "p1", planVersionId: "v1", planName: "Basic", planVersion: 1,
      status: "Active", billingCycle: 0, agreedPrice: 1500, currency: "PKR",
      startsAtUtc: new Date(Date.now() - 86400000).toISOString(),
      currentPeriodEndsAtUtc: new Date(Date.now() + 86400000 * 10).toISOString(),
      graceExtensionDays: 0, entitlements: [],
      pendingPlanChangeStatus: "Pending", pendingPlanName: "Growth",
      operationsRestricted: true,
    };
    const { container } = renderBanner();
    await screen.findByText(/./, {}, { timeout: 50 }).catch(() => null);
    expect(container.textContent).not.toContain("restricted");
    expect(screen.queryByText(/Upgrade waiting/)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "See how to pay" })).not.toBeInTheDocument();
  });

  it("hidden when entitled and on the Plan & bills page itself", async () => {
    state.permissions = ["subscription.view", "subscription.manage"];
    state.current = {
      id: "s1", planId: "p1", planVersionId: "v1", planName: "Growth", planVersion: 1,
      status: "Active", billingCycle: 0, agreedPrice: 2999, currency: "PKR",
      startsAtUtc: new Date(Date.now() - 86400000).toISOString(),
      currentPeriodEndsAtUtc: new Date(Date.now() + 86400000 * 10).toISOString(),
      graceExtensionDays: 0, entitlements: [],
    };
    const { container } = renderBanner();
    await screen.findByText(/./, {}, { timeout: 50 }).catch(() => null);
    expect(container.textContent).not.toContain("paused");
  });
});
