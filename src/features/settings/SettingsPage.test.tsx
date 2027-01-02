import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SettingsPage from "./SettingsPage";

/** B8/UX-019 permission truth: the New order sound setting appears
 *  only for people who receive order alerts (orders.view — the same
 *  gate TenantShell uses to run useOrderAlerts). */

const state = vi.hoisted(() => ({
  permissions: [] as string[],
  isOwner: false,
  roles: [] as string[],
  emailConfirmed: true as boolean | undefined,
  branches: [] as { branchId: string; name: string; accessLevel: string }[],
  // Plan gate truth: entitled plan readable only with subscription.view;
  // staff fall back to the operations check (entitled flag below).
  entitled: true,
  noPlan: false,
  tenants: [{ tenantId: "t1", tenantName: "Thori Restaurant", isDefault: true }] as {
    tenantId: string; tenantName: string; isDefault: boolean;
  }[],
  // Permissions held in some branch but not the selected one (F-4b);
  // null = same as the selected-branch set.
  anyBranchPermissions: null as string[] | null,
}));

vi.mock("@/lib/auth/useSession", () => ({
  useTenantSession: () => ({
    user: { id: "u1", email: "owner@example.com", mobile: "03001234567", displayName: "Owner" },
  }),
  useMyTenants: () => ({ data: state.tenants, isError: false }),
  useHasTenantScope: () => true,
  useCurrentTenant: () => ({ tenantId: "t1", tenantName: "Thori Restaurant", isDefault: true }),
  useMyBranches: () => ({ data: state.branches }),
  usePermissions: () => ({
    can: (p: string) => state.permissions.includes(p),
    canTenant: (p: string) => state.permissions.includes(p),
    canInBranch: (p: string) => state.permissions.includes(p),
    canInAnyBranch: (p: string) =>
      (state.anyBranchPermissions ?? state.permissions).includes(p),
    canAny: (ps: string[]) => ps.some((p) => state.permissions.includes(p)),
    canAll: (ps: string[]) => ps.every((p) => state.permissions.includes(p)),
    access: { isOwner: state.isOwner, roles: state.roles, permissions: state.permissions, branches: [] },
    isLoading: false,
  }),
}));

// Printing is on for this business in these journeys (the flag-off
// wording is covered in printingSectionFlag.test.tsx).
vi.mock("@/features/printing/printingFlag", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@/features/printing/printingFlag")>();
  return {
    ...original,
    usePrintingFlag: () => ({ state: "on", enabled: true, refetch: () => undefined }),
  };
});

const pushState = vi.hoisted(() => ({
  status: {
    configured: false, flagEnabled: false, entitled: false,
    thisDeviceRegistered: false, deviceCount: 0,
    preferences: [], eligibleCategories: [], firebase: null,
  } as Record<string, unknown>,
  // The refreshed /me identity (session user above is "u1").
  meId: "u1",
  statusCalls: [] as { userId?: string | null }[],
}));
vi.mock("@/lib/push/pushClient", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/push/pushClient")>();
  return {
    ...original,
    fetchPushStatus: vi.fn(async (_plane: string, context?: { userId?: string | null }) => {
      pushState.statusCalls.push(context ?? {});
      return pushState.status;
    }),
  };
});

vi.mock("@/features/auth/api", () => ({
  cancelAccountDeletion: vi.fn(),
  changePassword: vi.fn(),
  fetchAccountDeletionRequest: vi.fn(async () => null),
  fetchMe: vi.fn(async () => ({
    id: pushState.meId,
    email: "owner@example.com",
    mobile: "03001234567",
    displayName: "Owner",
    emailConfirmed: state.emailConfirmed,
  })),
  sendVerification: vi.fn(async () => undefined),
  logout: vi.fn(async () => true),
  requestAccountDeletion: vi.fn(),
  switchTenant: vi.fn(),
  updateProfile: vi.fn(),
}));

vi.mock("@/features/subscription/api", () => ({
  subscriptionApi: {
    current: vi.fn(async () => {
      const { ApiProblem } = await import("@/lib/api/problem");
      if (state.noPlan)
        throw new ApiProblem(404, "subscription.not_found", "No subscription.");
      if (!state.permissions.includes("subscription.view"))
        throw new ApiProblem(403, "access.forbidden", "Forbidden.");
      return {
        planName: "Basic",
        status: "Active",
        startsAtUtc: "2026-12-28T00:00:00Z",
        currentPeriodEndsAtUtc: "2027-01-28T00:00:00Z",
      };
    }),
    operationsEntitled: vi.fn(async () => ({
      entitled: state.entitled && !state.noPlan,
      reason: null,
    })),
  },
}));

function renderSettings(path = "/app/settings") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/app/settings" element={<SettingsPage />} />
          <Route path="/app/subscription" element={<div>Plan and bills body</div>} />
          <Route path="/app/store" element={<div>Store setup body</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  pushState.status = {
    configured: false, flagEnabled: false, entitled: false,
    thisDeviceRegistered: false, deviceCount: 0,
    preferences: [], eligibleCategories: [], firebase: null,
  };
  state.anyBranchPermissions = null;
  state.isOwner = false;
  state.roles = [];
  state.emailConfirmed = true;
  state.branches = [];
  state.entitled = true;
  state.noPlan = false;
  state.tenants = [{ tenantId: "t1", tenantName: "Thori Restaurant", isDefault: true }];
  pushState.meId = "u1";
  pushState.statusCalls = [];
});

describe("SettingsPage order sound gate", () => {
  it("shows New order sound to a person who receives order alerts", async () => {
    state.permissions = ["orders.view"];
    renderSettings("/app/settings?section=preferences");
    expect(await screen.findByRole("heading", { name: /New order sound/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Test sound/ })).toBeInTheDocument();
  });

  it("hides New order sound from a person without orders.view", async () => {
    state.permissions = ["kitchen.view", "catalog.view"];
    renderSettings("/app/settings?section=preferences");
    expect(await screen.findByRole("tab", { name: "Look — Preferences" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /New order sound/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Test sound/ })).not.toBeInTheDocument();
  });

  it("shows Printing on this device to orders.view and kitchen.view, hides it otherwise", async () => {
    state.permissions = ["orders.view"];
    const first = renderSettings("/app/settings?section=printing");
    expect(
      await screen.findByRole("heading", { name: /Printing on this device/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Test receipt/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Test kitchen ticket/ })).toBeInTheDocument();
    first.unmount();

    state.permissions = ["kitchen.view"];
    const second = renderSettings("/app/settings?section=printing");
    expect(
      await screen.findByRole("heading", { name: /Printing on this device/ }),
    ).toBeInTheDocument();
    second.unmount();

    state.permissions = ["catalog.view"];
    renderSettings("/app/settings?section=printing");
    expect(await screen.findByRole("region", { name: /Your account/ })).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: /Printing on this device/ }),
    ).not.toBeInTheDocument();
  });

  it("shows Printing on this device to a branch-only printer user in another branch (F-4b)", async () => {
    // Selected branch grants no printing permission; another branch does.
    state.permissions = ["catalog.view"];
    state.anyBranchPermissions = ["catalog.view", "kitchen.view"];
    renderSettings("/app/settings?section=printing");
    expect(
      await screen.findByRole("heading", { name: /Printing on this device/ }),
    ).toBeInTheDocument();
    // Order sound stays selected-branch gated.
    expect(
      screen.queryByRole("heading", { name: /New order sound/ }),
    ).not.toBeInTheDocument();
  });
});

describe("SettingsPage legacy section deep links", () => {
  // Settings is account-only now; shop/plan sections live at their own
  // destinations, so the old ?section= links redirect there.
  it("?section=plan redirects to Plan & bills", async () => {
    state.permissions = ["store.manage", "subscription.view"];
    renderSettings("/app/settings?section=plan");
    expect(await screen.findByText("Plan and bills body")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /Your account/ })).not.toBeInTheDocument();
  });

  it("?section=shop redirects to Store setup", async () => {
    state.permissions = ["orders.view"];
    renderSettings("/app/settings?section=shop");
    expect(await screen.findByText("Store setup body")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /Your account/ })).not.toBeInTheDocument();
  });
});

describe("P2 Settings discoverable contextual tabs", () => {
  it("My account / Preferences / Printing tabs visible; Phone alerts absent while gated off", async () => {
    state.permissions = ["orders.view"];
    renderSettings();
    expect(await screen.findByRole("tab", { name: "My account" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Look — Preferences" })).toBeInTheDocument();
    expect(await screen.findByRole("tab", { name: "Printing on this device" })).toBeInTheDocument();
    // Gated-off phone alerts: no ordinary tab (born-dark/not in plan).
    expect(screen.queryByRole("tab", { name: "Phone alerts" })).not.toBeInTheDocument();
    // Tab switch reaches Preferences without search.
    fireEvent.click(screen.getByRole("tab", { name: "Look — Preferences" }));
    expect(await screen.findByRole("heading", { name: /New order sound/ })).toBeInTheDocument();
  });

  it("entitled but provider/flag off: no Alerts on this phone heading, sound card only", async () => {
    state.permissions = ["orders.view"];
    pushState.status = {
      configured: false, flagEnabled: false, entitled: true,
      thisDeviceRegistered: false, deviceCount: 0,
      preferences: [], eligibleCategories: ["orders"], firebase: null,
    };
    renderSettings();
    // Born-dark: phone alerts absent from ordinary My account even
    // though the plan includes them; browser sound still shows.
    expect(
      await screen.findByRole("heading", { name: /Order alerts in this browser/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /Alerts on this phone/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Phone alerts" })).not.toBeInTheDocument();
  });

  it("attempt deep link explains phone alerts instead of absent", async () => {
    state.permissions = ["orders.view"];
    renderSettings("/app/settings?section=phone-alerts");
    expect(await screen.findByRole("tab", { name: "Phone alerts" })).toBeInTheDocument();
    expect(await screen.findByText(/not switched on for businesses yet|does not include phone alerts/)).toBeInTheDocument();
  });

  it("already-registered device keeps Phone alerts tab so it can be turned off", async () => {
    state.permissions = ["orders.view"];
    pushState.status = {
      configured: true, flagEnabled: false, entitled: false,
      thisDeviceRegistered: true, deviceCount: 1,
      preferences: [], eligibleCategories: ["orders"],
      firebase: { apiKey: "x", authDomain: "x", projectId: "x", messagingSenderId: "x", appId: "x", vapidKey: "x" },
    };
    renderSettings();
    expect(await screen.findByRole("tab", { name: "Phone alerts" })).toBeInTheDocument();
  });

  it("phone tab verdict and section check the same refreshed account id", async () => {
    state.permissions = ["orders.view"];
    // Stale session person u1; /me says the account is u2. The tab
    // verdict and the section must both bind/check as u2 — never the
    // tab as u1 (binding mismatch hides a registered phone).
    pushState.meId = "u2";
    pushState.status = {
      configured: true, flagEnabled: false, entitled: false,
      thisDeviceRegistered: true, deviceCount: 1,
      preferences: [], eligibleCategories: ["orders"],
      firebase: { apiKey: "x", authDomain: "x", projectId: "x", messagingSenderId: "x", appId: "x", vapidKey: "x" },
    };
    renderSettings("/app/settings?section=phone-alerts");
    expect(await screen.findByRole("tab", { name: "Phone alerts" })).toBeInTheDocument();
    // Section rendered (jsdom browser cannot do push, so it says so).
    expect(await screen.findByText(/cannot show phone alerts/)).toBeInTheDocument();
    expect(pushState.statusCalls.length).toBeGreaterThan(0);
    expect(pushState.statusCalls.every((call) => call.userId === "u2")).toBe(true);
  });

  it("no printing permission = no printing tab, attempt falls back to My account", async () => {
    state.permissions = ["catalog.view"];
    renderSettings("/app/settings?section=printing");
    expect(await screen.findByRole("region", { name: /Your account/ })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Printing on this device" })).not.toBeInTheDocument();
  });
});

describe("My account varied cards role/plan (approved prototype)", () => {
  it("owner: role/branch chips, verified email, plan line + Plan & bills, no fake MFA/change-email", async () => {
    state.permissions = ["orders.view", "subscription.view"];
    state.isOwner = true;
    state.branches = [{ branchId: "b1", name: "Thori", accessLevel: "tenant" }];
    renderSettings();
    expect((await screen.findAllByText("Owner")).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("All branches")).toBeInTheDocument();
    expect(await screen.findByText("Verified")).toBeInTheDocument();
    expect(await screen.findByText("Basic")).toBeInTheDocument();
    expect(screen.getByText(/plan · renews 28 Jan 2027/)).toBeInTheDocument();
    expect(screen.getByText("Ordering is on")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Plan & bills/ })).toBeInTheDocument();
    expect(screen.getByText(/platform admins only/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Change email/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: /authenticator|two-step|MFA/i })).not.toBeInTheDocument();
    // Password form stays collapsed until asked.
    expect(screen.queryByLabelText("Current password")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Change password/ }));
    expect(await screen.findByLabelText("Current password")).toBeInTheDocument();
  });

  it("branch manager: assigned branches, no plan figure/switch, owner row fills; unverified resend only", async () => {
    state.permissions = ["orders.view", "catalog.manage"];
    state.roles = ["branch-manager"];
    state.emailConfirmed = false;
    state.branches = [
      { branchId: "b1", name: "Thori", accessLevel: "branch" },
      { branchId: "b2", name: "City", accessLevel: "branch" },
    ];
    state.tenants = [
      { tenantId: "t1", tenantName: "Thori Restaurant", isDefault: true },
      { tenantId: "t2", tenantName: "Second Shop", isDefault: false },
    ];
    renderSettings();
    expect(await screen.findByText("Branch Manager")).toBeInTheDocument();
    expect(screen.getByText("2 assigned branches")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Plan & bills/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Switch business")).not.toBeInTheDocument();
    expect(screen.queryByText("Basic")).not.toBeInTheDocument();
    expect(await screen.findByText("The owner looks after the plan and bills")).toBeInTheDocument();
    expect(await screen.findByText("Not verified")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Send email again/ })).toBeInTheDocument();
  });

  it("kitchen: own branch, no alerts strip without order alerts, no Plan & bills", async () => {
    state.permissions = ["kitchen.view"];
    state.roles = ["kitchen"];
    state.branches = [{ branchId: "b1", name: "Thori", accessLevel: "branch" }];
    renderSettings();
    expect(await screen.findByRole("heading", { name: /Your business/ })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /Alerts on this phone/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Plan & bills/ })).not.toBeInTheDocument();
  });

  it("owner with two businesses sees Switch business; sound is a real switch", async () => {
    state.permissions = ["orders.view", "subscription.view"];
    state.isOwner = true;
    state.branches = [{ branchId: "b1", name: "Thori", accessLevel: "tenant" }];
    state.tenants = [
      { tenantId: "t1", tenantName: "Thori Restaurant", isDefault: true },
      { tenantId: "t2", tenantName: "Second Shop", isDefault: false },
    ];
    renderSettings();
    expect(await screen.findByText("Switch business")).toBeInTheDocument();
    const sound = await screen.findByRole("switch", { name: "New order sound" });
    const before = sound.getAttribute("aria-checked");
    fireEvent.click(sound);
    expect(sound).toHaveAttribute("aria-checked", before === "true" ? "false" : "true");
  });

  it("owner no plan: No plan figure, data saved, Pay bill, alerts strip absent", async () => {
    state.permissions = ["orders.view", "subscription.view"];
    state.isOwner = true;
    state.noPlan = true;
    state.branches = [{ branchId: "b1", name: "Thori", accessLevel: "tenant" }];
    renderSettings();
    expect(await screen.findByText("No plan")).toBeInTheDocument();
    expect(screen.getByText("ordering is off")).toBeInTheDocument();
    expect(screen.getByText("Your details and menu stay saved")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Pay bill/ })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /Alerts on this phone|Order alerts/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "New order sound" })).not.toBeInTheDocument();
  });

  it("staff no plan: ask the owner, no Pay bill, alerts strip absent", async () => {
    state.permissions = ["orders.view"];
    state.roles = ["cashier"];
    state.noPlan = true;
    state.branches = [{ branchId: "b1", name: "Thori", accessLevel: "branch" }];
    renderSettings();
    expect(await screen.findByText("No plan")).toBeInTheDocument();
    expect(screen.getByText("Thori only")).toBeInTheDocument();
    expect(await screen.findByText(/Ask the owner to pay the bill/)).toBeInTheDocument();
    expect(screen.getByText("Your details and menu stay saved")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Pay bill|Plan & bills/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "New order sound" })).not.toBeInTheDocument();
  });

  it("delete expands inline with password confirm; Keep my account collapses", async () => {
    state.permissions = ["orders.view", "subscription.view"];
    state.isOwner = true;
    renderSettings();
    const trigger = await screen.findByRole("button", { name: /Delete my account/ });
    expect(screen.queryByLabelText(/Write your password to prove it is you/)).not.toBeInTheDocument();
    fireEvent.click(trigger);
    expect(await screen.findByLabelText(/Write your password to prove it is you/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Yes, delete my account/ })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /Keep my account/ }));
    expect(screen.queryByLabelText(/Write your password to prove it is you/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Sign out/ })).toBeInTheDocument();
  });
});
