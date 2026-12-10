import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import OnboardingPage from "./OnboardingPage";

// Mutable fake backend state, driven per-test.
const state = vi.hoisted(() => ({
  tenants: [] as unknown[],
  storeExists: false,
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string) => {
    if (path === "/onboarding/status") {
      return { stage: "Start", emailConfirmed: true, preferredTenantId: null, tenants: state.tenants };
    }
    if (path === "/store") {
      if (!state.storeExists) throw new Error("no store yet");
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
});
