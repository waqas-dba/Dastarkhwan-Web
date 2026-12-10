import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import OnboardingPage from "./OnboardingPage";
import { ApiProblem } from "@/lib/api/problem";

// Mutable fake backend state, driven per-test.
const state = vi.hoisted(() => ({
  tenants: [] as unknown[],
  storeExists: false,
  stage: "create_business",
  emailConfirmed: true,
  storeError: null as Error | null,
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string) => {
    if (path === "/onboarding/status") {
      return {
        stage: state.stage,
        emailConfirmed: state.emailConfirmed,
        preferredTenantId: null,
        tenants: state.tenants,
      };
    }
    if (path === "/store") {
      if (state.storeError) throw state.storeError;
      // The real backend answers 404 store.not_found when no store exists;
      // only that may be read as "no store yet".
      if (!state.storeExists) throw new ApiProblem(404, "store.not_found", "This tenant has no store yet.");
      return { id: "s1", name: "Shop", slug: "shop" };
    }
    if (path === "/store/branches") return { items: [], totalCount: 0 };
    if (path === "/subscription/current") throw new Error("none");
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
  });

  it("starts at step 1 (business) when the user has no business yet", async () => {
    renderWizard();
    expect(await screen.findByText("Let's set up your restaurant")).toBeInTheDocument();
    expect(screen.getByText("Step 1 of 8")).toBeInTheDocument();
    expect(screen.getByLabelText(/Your business name/)).toBeInTheDocument();
  });

  it("resumes at step 2 (restaurant) when the business exists but no store does", async () => {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: true }];
    renderWizard();
    expect(await screen.findByText("Your restaurant", { selector: "h1" })).toBeInTheDocument();
    expect(screen.getByText("Step 2 of 8")).toBeInTheDocument();
    // The plain-language label for the slug field, never the word "slug".
    expect(screen.getByLabelText(/online menu address/)).toBeInTheDocument();
  });

  it("shows the verify-email screen (with resend) when the email is unconfirmed", async () => {
    state.stage = "verify_email";
    state.emailConfirmed = false;
    renderWizard();
    expect(await screen.findByText("Please confirm your email first")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send the email again" })).toBeInTheDocument();
    expect(screen.queryByText("Step 1 of 8")).not.toBeInTheDocument();
  });

  it("does not push a staff member (non-owner) into owner setup steps", async () => {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: false }];
    renderWizard();
    expect(await screen.findByText(/You are part of Khan Foods/)).toBeInTheDocument();
    expect(screen.queryByText("Step 2 of 8")).not.toBeInTheDocument();
  });

  it("treats a non-404 store error as an error, not as 'no store yet'", async () => {
    state.tenants = [{ id: "t1", name: "Khan Foods", status: "Active", isOwner: true }];
    state.storeError = new ApiProblem(403, "access.scope_required", "A tenant scope is required.");
    renderWizard();
    expect(await screen.findByText("We could not load your shop. Please try again.")).toBeInTheDocument();
    expect(screen.queryByText("Step 2 of 8")).not.toBeInTheDocument();
  });
});
