import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import OnboardingPage from "./OnboardingPage";
import { ApiProblem } from "@/lib/api/problem";
import { setTenantSession } from "@/lib/auth/session";

// Mutable fake backend state, driven per-test.
const state = vi.hoisted(() => ({
  tenants: [] as unknown[],
  storeExists: false,
  stage: "create_business",
  emailConfirmed: true,
  storeError: null as Error | null,
  subscription: null as unknown,
  branches: [] as unknown[],
  hoursWeekly: [] as unknown[],
  calls: [] as { path: string; method?: string; body?: unknown }[],
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, opts?: { method?: string; body?: unknown }) => {
    state.calls.push({ path, method: opts?.method, body: opts?.body });
    if (path === "/onboarding/status") {
      return {
        stage: state.stage,
        emailConfirmed: state.emailConfirmed,
        preferredTenantId: null,
        tenants: state.tenants,
      };
    }
    if (path === "/store" && opts?.method === "POST") {
      state.storeExists = true;
      return { id: "s1", name: "Shop", slug: "shop", isPublic: false, businessType: null };
    }
    if (path === "/store/profile") {
      return { id: "s1", name: "Shop", slug: "shop", isPublic: false, businessType: null };
    }
    if (path === "/store") {
      if (state.storeError) throw state.storeError;
      // The real backend answers 404 store.not_found when no store exists;
      // only that may be read as "no store yet".
      if (!state.storeExists) throw new ApiProblem(404, "store.not_found", "This tenant has no store yet.");
      return { id: "s1", name: "Shop", slug: "shop" };
    }
    if (path.startsWith("/store/branches/") && path.endsWith("/hours"))
      return { timezone: "Asia/Karachi", weekly: state.hoursWeekly, specialDates: [] };
    if (path.startsWith("/store/branches")) return { items: state.branches, totalCount: state.branches.length };
    if (path.startsWith("/delivery/branches/") && path.endsWith("/settings"))
      return {
        branchId: "b1", enabled: false, deliveryFeeAmount: 0, deliveryRadiusKm: null,
        deliveryAreaType: "radius", deliveryPolygon: null,
        branchLatitude: 31.5, branchLongitude: 74.3,
      };
    if (path === "/catalog/menus/default") throw new ApiProblem(404, "catalog.not_found", "No menu yet.");
    if (path === "/subscription/current") {
      if (!state.subscription)
        throw new ApiProblem(404, "subscription.not_found", "No current subscription was found.");
      return state.subscription;
    }
    if (path.startsWith("/subscription/plans")) {
      return {
        items: [
          {
            id: "plan1",
            code: "STARTER",
            name: "Starter",
            monthlyPrice: 1500,
            annualPrice: 15000,
            currency: "PKR",
            trialDays: 14,
            recommended: true,
            publishedVersionId: "ver1",
            entitlements: [
              { featureKey: "store.max_branches", numericValue: 1 },
              { featureKey: "store.digital_menu", booleanValue: true },
            ],
          },
        ],
        totalCount: 1,
      };
    }
    throw new Error(`unexpected ${path}`);
  }),
}));

function renderWizard() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <OnboardingPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("onboarding wizard resume", () => {
  beforeEach(() => {
    state.tenants = [];
    state.storeExists = false;
    state.stage = "create_business";
    state.emailConfirmed = true;
    state.storeError = null;
    state.subscription = null;
    state.branches = [];
    state.hoursWeekly = [];
    state.calls = [];
    // The wizard runs signed-in; tenant-scoped reads wait for a scoped
    // token (tenant_id claim), so the harness signs in scoped.
    const payload = btoa(JSON.stringify({ tenant_id: "t1" }));
    setTenantSession({
      accessToken: `x.${payload}.y`,
      user: { id: "u1", email: "a@b.c", emailConfirmed: true },
    });
  });

  it("starts at step 1 (business) when the user has no business yet", async () => {
    renderWizard();
    expect(await screen.findByText("Let's set up your restaurant")).toBeInTheDocument();
    expect(screen.getByText("Step 1 of 9")).toBeInTheDocument();
    expect(screen.getByLabelText(/Your business name/)).toBeInTheDocument();
  });

  it("resumes at step 2 (restaurant) when the business exists but no store does", async () => {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: true }];
    renderWizard();
    expect(await screen.findByText("Your restaurant", { selector: "h1" })).toBeInTheDocument();
    expect(screen.getByText("Step 2 of 9")).toBeInTheDocument();
    // The plain-language label for the slug field, never the word "slug".
    expect(screen.getByLabelText(/online menu address/)).toBeInTheDocument();
  });

  it("kind of business is optional: Continue works blank, nothing invented (2026-12-13)", async () => {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: true }];
    renderWizard();
    expect(await screen.findByText("Your restaurant", { selector: "h1" })).toBeInTheDocument();
    expect(screen.getByLabelText(/Kind of business/)).toBeInTheDocument();
    expect(screen.getByText("(optional)")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Restaurant name/), {
      target: { value: "Khan Kitchen" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(
      await screen.findByText("How can customers reach you?", { selector: "h1" }),
    ).toBeInTheDocument();
    // Store created; no profile save inventing a business type.
    expect(state.calls.some((c) => c.path === "/store" && c.method === "POST")).toBe(true);
    expect(state.calls.some((c) => c.path === "/store/profile")).toBe(false);
  });

  it("resumes at the plan step (4) when the store exists but no plan is chosen (D-146F)", async () => {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: true }];
    state.storeExists = true;
    renderWizard();
    expect(await screen.findByText("Choose your plan", { selector: "h1" }, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText("Step 4 of 9")).toBeInTheDocument();
    expect(await screen.findByText(/Starter/)).toBeInTheDocument();
    expect(screen.getByText(/Free for 14 days/)).toBeInTheDocument();
    // Continue stays disabled until a plan is chosen and entitled.
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  });

  it("pending (unpaid) plan: no plan-change offer the backend would refuse", async () => {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: true }];
    state.storeExists = true;
    // Pending=0: chosen, no trial, unpaid. plan-change accepts only
    // Active/Trialing/PastDue, and choosing a new plan refuses while a
    // subscription exists — the step must say pay, not offer a swap.
    state.subscription = { id: "sub1", planId: "other", planName: "Growth", status: 0, entitlements: [] };
    renderWizard();
    expect(await screen.findByText(/payment is still needed/)).toBeInTheDocument();
    const starter = await screen.findByRole("radio", { name: /Starter/ });
    fireEvent.click(starter);
    expect(screen.queryByRole("button", { name: /Change to Starter/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Choose Starter/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  });

  it("shows the verify-email screen (with resend) when the email is unconfirmed", async () => {
    state.stage = "verify_email";
    state.emailConfirmed = false;
    renderWizard();
    expect(await screen.findByText("Please confirm your email first")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send the email again" })).toBeInTheDocument();
    expect(screen.queryByText("Step 1 of 9")).not.toBeInTheDocument();
  });

  it("does not push a staff member (non-owner) into owner setup steps", async () => {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: false }];
    renderWizard();
    expect(await screen.findByText(/You are part of Khan Foods/)).toBeInTheDocument();
    expect(screen.queryByText("Step 2 of 9")).not.toBeInTheDocument();
  });

  it("treats a non-404 store error as an error, not as 'no store yet'", async () => {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: true }];
    state.storeError = new ApiProblem(403, "access.scope_required", "A tenant scope is required.");
    renderWizard();
    expect(await screen.findByText("We could not load your shop. Please try again.")).toBeInTheDocument();
    expect(screen.queryByText("Step 2 of 9")).not.toBeInTheDocument();
  });

  // Live-found: leaving at step 7 with channels never saved resumed at
  // step 8 (branch row exists) and finish was refused store.incomplete.
  function savedBranch(extra: Record<string, unknown> = {}) {
    return {
      id: "b1", name: "Main Branch", code: "main", isMain: true,
      address: { province: "Punjab", district: "Lahore", city: "Lahore", street: "Main Road" },
      latitude: 31.5, longitude: 74.3, timezone: "Asia/Karachi",
      dineInEnabled: false, takeawayEnabled: false,
      whatsAppOrderingEnabled: false,
      status: "Draft",
      ...extra,
    };
  }
  function entitledSetup() {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: true }];
    state.storeExists = true;
    // Trialing (1) = entitled, so resume goes past the plan step.
    state.subscription = { id: "sub1", planId: "plan1", planName: "Starter", status: 1, entitlements: [] };
    state.hoursWeekly = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
      day, intervals: [{ opensAt: "09:00:00", closesAt: "23:00:00" }],
    }));
  }

  it("re-entry with channels never saved resumes at step 7 (ordering ways)", async () => {
    entitledSetup();
    state.branches = [savedBranch()];
    renderWizard();
    expect(await screen.findByText("How can customers order?", { selector: "h1" })).toBeInTheDocument();
    expect(screen.getByText("Step 7 of 9")).toBeInTheDocument();
  });

  it("re-entry with hours never saved resumes at step 6 (opening hours)", async () => {
    entitledSetup();
    state.branches = [savedBranch({ takeawayEnabled: true })];
    state.hoursWeekly = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, intervals: [] }));
    renderWizard();
    expect(await screen.findByText("Opening hours", { selector: "h1" })).toBeInTheDocument();
    expect(screen.getByText("Step 6 of 9")).toBeInTheDocument();
  });
});
