import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiProblem } from "@/lib/api/problem";
import FeatureFlagsPage from "./FeatureFlagsPage";
import { updateFlagBody, type FeatureFlagDto, type FeatureFlagForm } from "./featureFlags";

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
  key: "test.sample_feature",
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
  concurrencyStamp: "stamp-1",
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
      featureKey: "test.sample_feature",
      operation: "feature_flag.created",
      tenantId: null,
      actorId: "33333333-3333-3333-3333-333333333333",
      reason: "pilot release",
      beforeJson: null,
      afterJson: "{\"key\":\"test.sample_feature\"}",
      occurredAtUtc: "2026-12-20T00:00:00Z",
    },
  ]);
});

describe("feature flags page (VER-02)", () => {
  it("lists flags in plain words: who gets it, plan feature needed, no key or module", async () => {
    wrap();
    expect((await screen.findAllByText("Advanced reports")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Preview businesses only").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Production").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/1 turned on · 0 turned off/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Plan feature needed: Advanced reports/).length).toBeGreaterThan(0);
    // System identifier and application area stay out of the list.
    expect(screen.queryByText("test.sample_feature")).toBeNull();
    expect(screen.queryByText("Orders")).toBeNull();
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
    const [key, form, opts] = state.update.mock.calls[0] as [
      string,
      { killSwitch: boolean; reason: string; concurrencyStamp: string },
      { omitEnvironments?: boolean },
    ];
    expect(key).toBe("test.sample_feature");
    expect(form.killSwitch).toBe(true);
    expect(form.reason).toBe("Totals are wrong");
    expect(form.concurrencyStamp).toBe("stamp-1");
    // P1-4: the emergency path never round-trips environments, so the
    // stored allowlist is preserved exactly for the later release.
    expect(opts).toEqual({ omitEnvironments: true });
    expect(await screen.findByText(/Emergency stop engaged for Advanced reports/)).toBeTruthy();
  });

  it("businesses dialog lists overrides; turning a business on needs a reason", async () => {
    wrap();
    fireEvent.click((await screen.findAllByRole("button", { name: "Businesses" }))[0]!);
    expect(await screen.findByText("Turned on")).toBeTruthy();
    expect(screen.getByText("pilot")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Pick Pilot Foods" }).at(-1)!);
    // Allow without a reason is gated (backend refuses it too).
    const save = screen.getByRole("button", { name: "Save business setting" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect(screen.getByLabelText(/Reason \(required — turning this business on\)/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Reason \(required/), {
      target: { value: "Pilot shop" },
    });
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() =>
      expect(state.setOverride).toHaveBeenCalledWith(
        "test.sample_feature",
        "22222222-2222-2222-2222-222222222222",
        0,
        "Pilot shop",
      ),
    );
  });

  it("removing a turn-off (Block) needs a reason; removing a turn-on does not", async () => {
    state.list.mockResolvedValue([
      {
        ...flag,
        lifecycle: 3,
        defaultEnabled: true,
        overrides: [
          { tenantId: "11111111-1111-1111-1111-111111111111", state: 1, reason: "excluded", changedBy: null, changedAtUtc: "2026-12-20T01:00:00Z" },
        ],
      },
    ]);
    state.listOverrides.mockResolvedValue({
      page: 1, pageSize: 25, total: 1,
      items: [{ tenantId: "11111111-1111-1111-1111-111111111111", state: 1, reason: "excluded", changedBy: null, changedAtUtc: "2026-12-20T01:00:00Z" }],
    });
    state.removeOverride.mockResolvedValue(flag);
    wrap();
    fireEvent.click((await screen.findAllByRole("button", { name: "Businesses" }))[0]!);
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    const confirm = await screen.findByRole("button", { name: "Remove setting" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Reason \(required — this business may get the feature back\)/), {
      target: { value: "Exclusion over" },
    });
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(state.removeOverride).toHaveBeenCalledWith(
        "test.sample_feature",
        "11111111-1111-1111-1111-111111111111",
        "Exclusion over",
      ),
    );
  });

  it("history shows the feature name, plain operations, and JSON behind a disclosure", async () => {
    wrap();
    await screen.findAllByText("Advanced reports");
    fireEvent.click(screen.getByRole("button", { name: "Show history" }));
    expect(await screen.findByText("Flag created")).toBeTruthy();
    expect(screen.getByText("pilot release")).toBeTruthy();
    // The row names the feature; the raw key appears only inside the
    // closed technical-details disclosure.
    const summary = screen.getByText("Technical details");
    const details = summary.closest("details");
    expect(details?.open).toBe(false);
    expect(details?.textContent).toContain("test.sample_feature");
    expect(screen.getAllByText("Advanced reports").length).toBeGreaterThan(1);
  });

  it("settings dialog is one who-gets-it choice with details collapsed", async () => {
    wrap();
    await screen.findAllByText("Advanced reports");
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(await screen.findByText("Who gets it?")).toBeTruthy();
    expect(screen.getByRole("radio", { name: /Nobody/ })).toBeTruthy();
    expect((screen.getByRole("radio", { name: /Preview businesses only/ }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole("radio", { name: /Everyone/ })).toBeTruthy();
    // No stage/default/emergency-stop controls, no registry form fields.
    expect(screen.queryByLabelText("Stage")).toBeNull();
    expect(screen.queryByText(/On by default when Released/)).toBeNull();
    expect(screen.queryByLabelText("Key")).toBeNull();
    expect(screen.queryByText("Feature details")).toBeNull();
    // Plan feature needed is one muted line with the plain name.
    // (Mobile card + desktop row + the dialog's muted line.)
    expect(screen.getAllByText("Plan feature needed: Advanced reports").length).toBeGreaterThan(2);
    // Key/module only behind the closed technical-details disclosure.
    const tech = screen.getByText("Technical details").closest("details");
    expect(tech?.open).toBe(false);
    expect(tech?.textContent).toContain("test.sample_feature");
    expect(tech?.textContent).toContain("Orders");
    // Environments sit behind More settings, closed at first.
    const more = screen.getByText("More settings").closest("details");
    expect(more?.open).toBe(false);
    fireEvent.click(screen.getByText("More settings"));
    expect(screen.getByLabelText(/Production/)).toBeTruthy();
    // Live after-saving summary for the current choice.
    expect(screen.getByText(/After saving: only preview businesses/)).toBeTruthy();
  });

  it("choosing Everyone updates the summary live and requires a reason", async () => {
    wrap();
    await screen.findAllByText("Advanced reports");
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.click(await screen.findByRole("radio", { name: /Everyone/ }));
    expect(screen.getByText(/After saving: every business gets this feature whose plan includes Advanced reports/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText(/Give a reason when turning this on for everyone/)).toBeTruthy();
    expect(state.update).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Reason \(required/), {
      target: { value: "Pilot went well" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1));
    const [key, form] = state.update.mock.calls[0] as [string, Record<string, unknown>];
    expect(key).toBe("test.sample_feature");
    expect(form).toMatchObject({
      audience: "everyone",
      lifecycle: 3, // Released
      defaultEnabled: true,
      killSwitch: false,
      reason: "Pilot went well",
      concurrencyStamp: "stamp-1",
    });
    expect(form).not.toHaveProperty("name");
    expect(form).not.toHaveProperty("owningModule");
    expect(await screen.findByText(/Settings saved for Advanced reports/)).toBeTruthy();
  });

  it("a 409 keeps the dialog open with a plain reload message and refreshes the list", async () => {
    state.update.mockRejectedValue(
      new ApiProblem(409, "feature_flags.concurrency_conflict", "raw backend detail"),
    );
    wrap();
    await screen.findAllByText("Advanced reports");
    const listCalls = state.list.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.click(await screen.findByRole("radio", { name: /Nobody/ }));
    fireEvent.change(screen.getByLabelText(/Reason \(required/), {
      target: { value: "Totals are wrong" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText(/changed by someone else while you were working/)).toBeTruthy();
    expect(screen.getByText(/open it again to see the latest settings/)).toBeTruthy();
    // Dialog stays open; the list behind it was invalidated/refetched.
    expect(screen.getByText("Who gets it?")).toBeTruthy();
    await waitFor(() => expect(state.list.mock.calls.length).toBeGreaterThan(listCalls));
  });

  it("routine Nobody save with an empty effective list is not blocked and omits environments on the wire", async () => {
    // Registry shrink: the stored allowlist is wider than what can
    // evaluate now, and the effective seed is empty. Engaging the
    // stop via Nobody in the settings dialog must still save, and
    // the wire body must omit environments so the stored allowlist
    // is preserved exactly for the later release.
    state.list.mockResolvedValue([
      {
        ...flag,
        environments: ["Production", "Staging"],
        effectiveEnvironments: [],
        supportedEnvironments: ["Production"],
      },
    ]);
    wrap();
    await screen.findAllByText("Advanced reports");
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.click(await screen.findByRole("radio", { name: /Nobody/ }));
    expect(screen.getByText(/After saving: nobody gets this feature — the emergency stop is on/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Reason \(required/), {
      target: { value: "Totals are wrong" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1));
    const [key, form] = state.update.mock.calls[0] as [string, FeatureFlagForm];
    expect(key).toBe("test.sample_feature");
    expect(form).toMatchObject({ audience: "nobody", killSwitch: true, environments: [] });
    expect(updateFlagBody(form)).not.toHaveProperty("environments");
    expect(updateFlagBody(form)).toMatchObject({
      killSwitch: true,
      reason: "Totals are wrong",
      concurrencyStamp: "stamp-1",
    });
    expect(await screen.findByText(/Settings saved for Advanced reports/)).toBeTruthy();
  });

  it("releasing a stop back to everyone requires a reason", async () => {
    state.list.mockResolvedValue([
      { ...flag, lifecycle: 3, defaultEnabled: true, killSwitch: true },
    ]);
    wrap();
    await screen.findAllByText("Advanced reports");
    fireEvent.click(screen.getAllByRole("button", { name: "Release stop" })[0]!);
    const release = await screen.findByRole("button", { name: "Release stop" });
    expect((release as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Reason \(required/), {
      target: { value: "Totals fixed" },
    });
    expect((release as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(release);
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1));
    const [, form, opts] = state.update.mock.calls[0] as [
      string,
      { killSwitch: boolean; reason: string; concurrencyStamp: string },
      { omitEnvironments?: boolean },
    ];
    expect(form.killSwitch).toBe(false);
    expect(form.reason).toBe("Totals fixed");
    expect(form.concurrencyStamp).toBe("stamp-1");
    // P1-4: release also omits environments (stored list preserved).
    expect(opts).toEqual({ omitEnvironments: true });
    expect(await screen.findByText(/Emergency stop released for Advanced reports/)).toBeTruthy();
  });

  it("a non-concurrency 409 shows the server's plain message, not the reload prompt", async () => {
    state.update.mockRejectedValue(
      new ApiProblem(409, "feature_flags.retired_immutable", "This feature is retired and cannot be changed."),
    );
    wrap();
    await screen.findAllByText("Advanced reports");
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.click(await screen.findByRole("radio", { name: /Nobody/ }));
    fireEvent.change(screen.getByLabelText(/Reason \(required/), {
      target: { value: "Totals are wrong" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText("This feature is retired and cannot be changed.")).toBeTruthy();
    expect(screen.queryByText(/changed by someone else/)).toBeNull();
  });

  it("Released with the default off is labelled individual-only, never Preview", async () => {
    state.list.mockResolvedValue([
      { ...flag, lifecycle: 3, defaultEnabled: false, allowOverrideCount: 1, blockOverrideCount: 0 },
    ]);
    wrap();
    await screen.findAllByText("Advanced reports");
    expect(screen.getAllByText("Only businesses you turned on individually").length).toBeGreaterThan(0);
    expect(screen.queryByText("Preview businesses only")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    const radio = await screen.findByRole("radio", { name: /Only businesses you turned on individually/ });
    expect((radio as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText(/not on for internal\/test businesses either/)).toBeTruthy();
    expect(screen.queryByRole("radio", { name: /Preview businesses only/ })).toBeNull();
    // No-op save: reason is optional and not demanded.
    expect(screen.getByLabelText(/Reason for this change/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1));
  });

  it("narrowing Everyone to individual-only demands no reason", async () => {
    state.list.mockResolvedValue([{ ...flag, lifecycle: 3, defaultEnabled: true }]);
    wrap();
    await screen.findAllByText("Advanced reports");
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.click(await screen.findByRole("radio", { name: /Only businesses you turned on individually|Preview businesses only/ }));
    expect(screen.getByLabelText(/Reason for this change/)).toBeTruthy();
    expect(screen.queryByLabelText(/Reason \(required/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1));
    const [, form, opts] = state.update.mock.calls[0] as [
      string,
      Record<string, unknown>,
      { omitEnvironments?: boolean } | undefined,
    ];
    expect(form).toMatchObject({ lifecycle: 3, defaultEnabled: false, killSwitch: false, reason: "" });
    // Routine Preview save keeps the existing contract: the chosen
    // environments ride along (only a Nobody save engaging the stop
    // with the seeded list untouched omits them on the wire).
    expect(form.environments).toEqual(["Production"]);
    expect(opts?.omitEnvironments).not.toBe(true);
  });

  it("releasing a stop back to Preview requires a reason", async () => {
    state.list.mockResolvedValue([{ ...flag, killSwitch: true }]); // Preview underneath
    wrap();
    await screen.findAllByText("Advanced reports");
    fireEvent.click(screen.getAllByRole("button", { name: "Release stop" })[0]!);
    const release = await screen.findByRole("button", { name: "Release stop" }) as HTMLButtonElement;
    expect(release.disabled).toBe(true);
    expect(screen.getByLabelText(/Reason \(required — this turns it back on\)/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Reason \(required/), {
      target: { value: "Pilot resumes" },
    });
    expect(release.disabled).toBe(false);
    fireEvent.click(release);
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1));
  });

  it("a Retired flag disables businesses, stop, environments and save", async () => {
    state.list.mockResolvedValue([
      { ...flag, lifecycle: 6, defaultEnabled: false, environments: ["Production"], effectiveEnvironments: ["Production"], supportedEnvironments: ["Production", "Staging"] },
    ]);
    wrap();
    await screen.findAllByText("Advanced reports");
    for (const b of screen.getAllByRole("button", { name: "Businesses" }))
      expect((b as HTMLButtonElement).disabled).toBe(true);
    for (const b of screen.getAllByRole("button", { name: "Emergency stop" }))
      expect((b as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(await screen.findByText(/has been removed, so who gets it cannot be changed/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save settings" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByText("More settings"));
    expect((screen.getByLabelText(/Production/) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText(/Staging/) as HTMLInputElement).disabled).toBe(true);
  });
});
