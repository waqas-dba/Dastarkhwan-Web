import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DefaultPlanCard } from "./DefaultPlanCard";
import { ApiProblem } from "@/lib/api/problem";

/** Default plan card states (owner 2026-12-28). Mock API only. */
const basic = {
  planId: "plan-basic", planName: "Basic", versionId: "ver-basic-2", versionNumber: 2,
  price: 1500, currency: "PKR", billingCycle: 0, isPrivate: false,
  commissionRatePercent: 3,
  features: [
    { key: "store.max_branches", name: "Branches", value: 1 },
    { key: "kitchen.display", name: "Kitchen board", value: false },
    { key: "catalog.deals", name: "Deals", value: true },
  ],
};
const growth = {
  planId: "plan-growth", planName: "Growth", versionId: "ver-growth-1", versionNumber: 1,
  price: 2999, currency: "PKR", billingCycle: 1, isPrivate: true,
  commissionRatePercent: 0,
  features: [{ key: "kitchen.display", name: "Kitchen board", value: true }],
};

const state = vi.hoisted(() => ({
  data: null as Record<string, unknown> | null,
  putError: null as Error | null,
  calls: [] as { path: string; method: string; body?: unknown }[],
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, opts?: { method?: string; body?: unknown }) => {
    const method = opts?.method ?? "GET";
    state.calls.push({ path, method, body: opts?.body });
    if (path === "/platform/subscription/default-plan" && method === "GET") return state.data;
    if (path === "/platform/subscription/default-plan" && method === "PUT") {
      if (state.putError) throw state.putError;
      return state.data;
    }
    throw new Error(`unexpected ${method} ${path}`);
  }),
  logoutSession: vi.fn(),
  refreshPlatformSession: vi.fn(),
}));

function renderCard() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <DefaultPlanCard />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  state.putError = null;
  state.calls = [];
  state.data = {
    current: {
      planId: "plan-basic", planName: "Basic", versionId: "ver-basic-2", versionNumber: 2,
      price: 1500, currency: "PKR", billingCycle: 0, isPrivate: false,
      eligible: true, eligibilityIssues: [], changedByName: "Admin A",
      changedAtUtc: "2026-12-28T00:00:00Z", reason: "Quick start",
      concurrencyToken: "tok-1", commissionRatePercent: 3,
    },
    eligiblePlans: [basic, growth],
    history: [
      {
        oldPlanName: "Starter", newPlanName: "Basic", oldVersionNumber: 1, newVersionNumber: 2,
        changedByName: "Admin A", reason: "Quick start", changedAtUtc: "2026-12-28T00:00:00Z",
      },
    ],
    attention: { assignmentFailures: [], planLessTenantCount: 0 },
  };
});

describe("DefaultPlanCard", () => {
  it("current default in plain words: version, price, features incl Kitchen board off, commission, changed by/reason", async () => {
    renderCard();
    expect(await screen.findByText("Basic")).toBeInTheDocument();
    expect(screen.getAllByText(/version 2/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/1,500/).length).toBeGreaterThan(0);
    expect(screen.getByText("Kitchen board")).toBeInTheDocument();
    expect(screen.getByText("Not included")).toBeInTheDocument();
    expect(screen.getByText(/Commission 3%/)).toBeInTheDocument();
    expect(screen.getByText(/Set by Admin A/)).toBeInTheDocument();
    expect(screen.getByText(/Quick start/)).toBeInTheDocument();
    expect(screen.queryByText("Private plan")).not.toBeInTheDocument();
  });

  it("not-set warning state", async () => {
    state.data = { ...state.data!, current: null };
    renderCard();
    expect(await screen.findByText(/No default plan is set/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Set default plan" })).toBeDisabled();
  });

  it("ineligible current default warns with issues; private badge shows", async () => {
    state.data = {
      ...state.data!,
      current: {
        ...(state.data!.current as Record<string, unknown>),
        isPrivate: true, eligible: false,
        eligibilityIssues: ["This plan is paused."],
      },
      eligiblePlans: [growth],
    };
    renderCard();
    expect(await screen.findByText(/cannot be given to new shops right now: This plan is paused\./)).toBeInTheDocument();
    expect(screen.getByText("Private plan")).toBeInTheDocument();
    expect(screen.getByText(/not listed here because it cannot be given/)).toBeInTheDocument();
  });

  it("attention surface: plan-less count + assignment failures", async () => {
    state.data = {
      ...state.data!,
      attention: {
        planLessTenantCount: 2,
        assignmentFailures: [
          {
            tenantId: "t9", tenantName: "Khan Foods", reason: "No default plan was set.",
            occurredAtUtc: "2026-12-28T01:00:00Z",
          },
        ],
      },
    };
    renderCard();
    expect(await screen.findByText("Shops needing attention")).toBeInTheDocument();
    expect(screen.getByText(/2 shops have no plan yet/)).toBeInTheDocument();
    expect(screen.getByText(/Khan Foods could not be given its plan: No default plan was set\./)).toBeInTheDocument();
  });

  it("change needs plan + reason, confirm says new shops only, PUT carries concurrency token", async () => {
    renderCard();
    const select = await screen.findByLabelText("Give new shops this plan");
    fireEvent.change(select, { target: { value: "ver-growth-1" } });
    // Selected preview: private + Kitchen board included.
    expect((await screen.findAllByText(/Growth version 1/)).length).toBeGreaterThan(0);
    const save = screen.getByRole("button", { name: "Change default plan" });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Reason for this change"), {
      target: { value: "Growth is the new starter" },
    });
    expect(save).not.toBeDisabled();
    fireEvent.click(save);
    expect(
      await screen.findByText(/New shops will start on Growth version 1\. Existing shops are unchanged/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save for new shops" }));
    await waitFor(() =>
      expect(
        state.calls.some(
          (c) =>
            c.method === "PUT" &&
            JSON.stringify(c.body) ===
              JSON.stringify({
                planId: "plan-growth",
                versionId: "ver-growth-1",
                reason: "Growth is the new starter",
                concurrencyToken: "tok-1",
              }),
        ),
      ).toBe(true),
    );
    expect(await screen.findByText(/Default plan saved\. New shops will start on Growth/)).toBeInTheDocument();
  });

  it("409 concurrency conflict is a plain error and refetches", async () => {
    state.putError = new ApiProblem(409, "platform.concurrency_failure", "Changed.");
    renderCard();
    fireEvent.change(await screen.findByLabelText("Give new shops this plan"), {
      target: { value: "ver-growth-1" },
    });
    fireEvent.change(screen.getByLabelText("Reason for this change"), {
      target: { value: "Try" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Change default plan" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save for new shops" }));
    expect(await screen.findByText(/Someone else changed the default plan/)).toBeInTheDocument();
    await waitFor(() =>
      expect(state.calls.filter((c) => c.method === "GET").length).toBeGreaterThan(1),
    );
  });

  it("history list toggles", async () => {
    renderCard();
    fireEvent.click(await screen.findByRole("button", { name: /History \(1\)/ }));
    expect(await screen.findByText(/Starter version 1 →/)).toBeInTheDocument();
    expect(screen.getAllByText(/Basic version 2/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/by Admin A/).length).toBeGreaterThan(0);
  });

  it("stale configured version warns; new shops still get it until changed", async () => {
    state.data = {
      ...state.data!,
      current: {
        ...(state.data!.current as Record<string, unknown>),
        isCurrentPublishedVersion: false,
        currentPublishedVersionId: "ver-basic-3",
        currentPublishedVersionNumber: 3,
      },
    };
    renderCard();
    expect(
      await screen.findByText(/Version 2 is no longer the current published version of Basic \(version 3 is\)/),
    ).toBeInTheDocument();
    expect(screen.getByText(/New shops still get version 2/)).toBeInTheDocument();
  });

  it("a non-concurrency 409 keeps its own reason, never 'someone else changed it'", async () => {
    state.putError = new ApiProblem(
      409,
      "subscription.default_plan_in_use",
      "That version cannot be the default while it is paused.",
    );
    renderCard();
    fireEvent.change(await screen.findByLabelText("Give new shops this plan"), {
      target: { value: "ver-growth-1" },
    });
    fireEvent.change(screen.getByLabelText("Reason for this change"), {
      target: { value: "Try" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Change default plan" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save for new shops" }));
    expect(
      await screen.findByText(/That version cannot be the default while it is paused\./),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Someone else changed the default plan/)).not.toBeInTheDocument();
  });

  it("nullable version/price render plainly, never version null or a zero price", async () => {
    state.data = {
      ...state.data!,
      current: {
        ...(state.data!.current as Record<string, unknown>),
        versionId: null, versionNumber: null, price: null, currency: null,
        eligible: false,
        eligibilityIssues: ["This plan has no published version yet."],
      },
      eligiblePlans: [growth],
    };
    renderCard();
    expect((await screen.findAllByText(/no published version yet/)).length).toBeGreaterThan(0);
    expect(screen.getByText(/no price yet/)).toBeInTheDocument();
    expect(screen.queryByText(/version null/)).not.toBeInTheDocument();
    expect(screen.queryByText(/PKR 0|Rs 0/)).not.toBeInTheDocument();
  });

  it("no eligible plans state", async () => {
    state.data = { ...state.data!, current: null, eligiblePlans: [] };
    renderCard();
    expect(await screen.findByText(/No plan can be given to new shops right now/)).toBeInTheDocument();
  });
});
