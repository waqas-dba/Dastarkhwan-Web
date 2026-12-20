import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import FeatureFlagsPage from "./FeatureFlagsPage";
import type { FeatureFlagDto } from "./featureFlags";

const state = vi.hoisted(() => ({
  perms: new Set<string>(["platform.feature_flags.manage", "tenants.platform"]),
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  setOverride: vi.fn(),
  removeOverride: vi.fn(),
  audit: vi.fn(),
}));

vi.mock("./featureFlags", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./featureFlags")>();
  return {
    ...actual,
    listFeatureFlags: (...args: unknown[]) => state.list(...args),
    createFeatureFlag: (...args: unknown[]) => state.create(...args),
    updateFeatureFlag: (...args: unknown[]) => state.update(...args),
    setTenantOverride: (...args: unknown[]) => state.setOverride(...args),
    removeTenantOverride: (...args: unknown[]) => state.removeOverride(...args),
    listFeatureFlagAudit: (...args: unknown[]) => state.audit(...args),
  };
});

vi.mock("./platformAccess", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./platformAccess")>();
  return {
    ...actual,
    usePlatformAccess: () => ({ can: (p: string) => state.perms.has(p) }),
  };
});

vi.mock("./pickers", () => ({
  TenantPicker: ({
    value,
    onChange,
  }: {
    value: { id: string; name: string } | null;
    onChange: (t: { id: string; name: string } | null) => void;
  }) =>
    value ? (
      <p>Picked {value.name}</p>
    ) : (
      <button
        type="button"
        onClick={() =>
          onChange({ id: "22222222-2222-2222-2222-222222222222", name: "Pilot Foods" })
        }
      >
        Pick Pilot Foods
      </button>
    ),
}));

const flag: FeatureFlagDto = {
  key: "reports.advanced",
  name: "Advanced reports",
  description: null,
  owningModule: "Orders",
  lifecycle: 2, // Preview
  defaultEnabled: false,
  environments: ["Production"],
  killSwitch: false,
  entitlementKeyDependency: "reports.advanced",
  introducedInRelease: null,
  configRevision: 1,
  createdAtUtc: "2026-12-20T00:00:00Z",
  updatedAtUtc: null,
  overrides: [
    {
      tenantId: "11111111-1111-1111-1111-111111111111",
      state: 0,
      reason: "pilot",
      changedBy: null,
      changedAtUtc: "2026-12-20T01:00:00Z",
    },
  ],
};

function wrap() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <FeatureFlagsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  state.perms = new Set(["platform.feature_flags.manage", "tenants.platform"]);
  for (const mock of [state.list, state.create, state.update, state.setOverride, state.removeOverride, state.audit]) {
    mock.mockReset();
  }
  state.list.mockResolvedValue([flag]);
  state.update.mockResolvedValue({ ...flag, killSwitch: true });
  state.setOverride.mockResolvedValue(flag);
  state.audit.mockResolvedValue([
    {
      id: "a1",
      featureKey: "reports.advanced",
      operation: "feature_flag.created",
      tenantId: null,
      actorId: "33333333-3333-3333-3333-333333333333",
      reason: "pilot release",
      beforeJson: null,
      afterJson: "{\"key\":\"reports.advanced\"}",
      occurredAtUtc: "2026-12-20T00:00:00Z",
    },
  ]);
});

describe("feature flags page (VER-02)", () => {
  it("lists flags with plain stage, default, environments and individual counts", async () => {
    wrap();
    expect(await screen.findByText("Advanced reports")).toBeTruthy();
    expect(screen.getByText("reports.advanced")).toBeTruthy();
    expect(screen.getByText("Preview")).toBeTruthy();
    expect(screen.getByText("Production")).toBeTruthy();
    expect(screen.getByText(/1 turned on · 0 turned off/)).toBeTruthy();
    expect(screen.getByText(/also needs plan feature reports\.advanced/)).toBeTruthy();
  });

  it("empty state is honest and offers creation", async () => {
    state.list.mockResolvedValue([]);
    wrap();
    expect(await screen.findByText("No feature flags yet")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /New flag/ }).length).toBeGreaterThan(0);
  });

  it("load failure ends in error with retry, never a stuck skeleton", async () => {
    state.list.mockRejectedValue(new Error("down"));
    wrap();
    expect(await screen.findByText("Feature flags could not be loaded.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Try again/ })).toBeTruthy();
  });

  it("without the permission nothing is fetched and access is plainly refused", async () => {
    state.perms = new Set(["platform.support.read"]);
    wrap();
    expect(await screen.findByText(/don't have access to feature flags/)).toBeTruthy();
    expect(state.list).not.toHaveBeenCalled();
  });

  it("emergency stop needs a reason and confirms before engaging", async () => {
    wrap();
    fireEvent.click(await screen.findByRole("button", { name: "Emergency stop" }));
    const engage = await screen.findByRole("button", { name: "Engage emergency stop" });
    expect((engage as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Reason \(required\)/), {
      target: { value: "Totals are wrong" },
    });
    expect((engage as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(engage);
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1));
    const [key, form] = state.update.mock.calls[0] as [string, { killSwitch: boolean; reason: string }];
    expect(key).toBe("reports.advanced");
    expect(form.killSwitch).toBe(true);
    expect(form.reason).toBe("Totals are wrong");
    expect(await screen.findByText(/Emergency stop engaged/)).toBeTruthy();
  });

  it("businesses dialog lists overrides and sets a new one via the picker", async () => {
    wrap();
    fireEvent.click(await screen.findByRole("button", { name: "Businesses" }));
    expect(await screen.findByText("Turned on")).toBeTruthy();
    expect(screen.getByText("pilot")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Pick Pilot Foods" }));
    fireEvent.click(screen.getByRole("button", { name: "Save business setting" }));
    await waitFor(() =>
      expect(state.setOverride).toHaveBeenCalledWith(
        "reports.advanced",
        "22222222-2222-2222-2222-222222222222",
        0,
        "",
      ),
    );
  });

  it("history shows plain operations with reason and before/after", async () => {
    wrap();
    await screen.findByText("Advanced reports");
    fireEvent.click(screen.getByRole("button", { name: "Show history" }));
    expect(await screen.findByText("Flag created")).toBeTruthy();
    expect(screen.getByText("pilot release")).toBeTruthy();
    expect(screen.getByText(/Before \/ after/)).toBeTruthy();
  });

  it("create form validates the key before any request", async () => {
    wrap();
    await screen.findByText("Advanced reports");
    fireEvent.click(screen.getByRole("button", { name: /New flag/ }));
    fireEvent.change(await screen.findByLabelText("Key"), { target: { value: "Bad Key" } });
    fireEvent.change(screen.getByLabelText("Plain name"), { target: { value: "X" } });
    fireEvent.click(screen.getByRole("button", { name: "Create flag" }));
    expect(await screen.findByText(/dotted lowercase/)).toBeTruthy();
    expect(state.create).not.toHaveBeenCalled();
  });
});
