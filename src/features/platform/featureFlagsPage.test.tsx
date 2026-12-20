import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import FeatureFlagsPage from "./FeatureFlagsPage";
import type { FeatureFlagDto } from "./featureFlags";

const state = vi.hoisted(() => ({
  perms: new Set<string>(["platform.feature_flags.manage", "tenants.platform"]),
  list: vi.fn(),
  update: vi.fn(),
  setOverride: vi.fn(),
  removeOverride: vi.fn(),
  audit: vi.fn(),
  listOverrides: vi.fn(),
}));

vi.mock("./featureFlags", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./featureFlags")>();
  return {
    ...actual,
    listFeatureFlags: (...args: unknown[]) => state.list(...args),
    updateFeatureFlag: (...args: unknown[]) => state.update(...args),
    setTenantOverride: (...args: unknown[]) => state.setOverride(...args),
    removeTenantOverride: (...args: unknown[]) => state.removeOverride(...args),
    listFeatureFlagAudit: (...args: unknown[]) => state.audit(...args),
    listTenantOverrides: (...args: unknown[]) => state.listOverrides(...args),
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
  for (const mock of [state.list, state.update, state.setOverride, state.removeOverride, state.audit, state.listOverrides]) {
    mock.mockReset();
  }
  state.list.mockResolvedValue([flag]);
  state.update.mockResolvedValue({ ...flag, killSwitch: true });
  state.setOverride.mockResolvedValue(flag);
  state.listOverrides.mockResolvedValue({ page: 1, pageSize: 25, total: flag.overrides.length, items: flag.overrides });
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
    expect((await screen.findAllByText("Advanced reports")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("reports.advanced").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Preview").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Production").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/1 turned on · 0 turned off/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/also needs plan feature reports\.advanced/).length).toBeGreaterThan(0);
  });

  it("empty state explains that features are added by developers", async () => {
    state.list.mockResolvedValue([]);
    wrap();
    expect(await screen.findByText("No registered features to configure")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /New flag/ })).toBeNull();
  });

  it("keeps legacy unregistered settings visible but disables their actions", async () => {
    state.list.mockResolvedValue([{ ...flag, isRegistered: false }]);
    wrap();
    expect(await screen.findAllByText(/not registered in this app version/i)).not.toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Emergency stop" })).toBeNull();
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
    fireEvent.click((await screen.findAllByRole("button", { name: "Emergency stop" }))[0]!);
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
    fireEvent.click((await screen.findAllByRole("button", { name: "Businesses" }))[0]!);
    expect(await screen.findByText("Turned on")).toBeTruthy();
    expect(screen.getByText("pilot")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Pick Pilot Foods" }).at(-1)!);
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
    await screen.findAllByText("Advanced reports");
    fireEvent.click(screen.getByRole("button", { name: "Show history" }));
    expect(await screen.findByText("Flag created")).toBeTruthy();
    expect(screen.getByText("pilot release")).toBeTruthy();
    expect(screen.getByText(/Before \/ after/)).toBeTruthy();
  });

  it("configuration keeps registered details read-only", async () => {
    wrap();
    await screen.findAllByText("Advanced reports");
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(await screen.findByText("Feature details")).toBeTruthy();
    expect(screen.getAllByText("reports.advanced").length).toBeGreaterThan(0);
    expect(screen.queryByLabelText("Key")).toBeNull();
    expect(screen.queryByLabelText("Plain name")).toBeNull();
  });
});
