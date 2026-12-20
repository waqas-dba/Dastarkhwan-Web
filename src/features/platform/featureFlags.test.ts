import { describe, expect, it, vi } from "vitest";

const apiRequestMock = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiRequest: (...args: unknown[]) => apiRequestMock(...args),
}));

import {
  LIFECYCLE,
  auditOperationLabel,
  createFeatureFlag,
  createFlagBody,
  emptyFlagForm,
  environmentLabel,
  environmentOptions,
  flagFormFromDto,
  flagKeyError,
  lifecycleLabel,
  lifecycleOption,
  listFeatureFlagAudit,
  listFeatureFlags,
  listPlatformModules,
  removeTenantOverride,
  setTenantOverride,
  updateFeatureFlag,
  updateFlagBody,
  validateFeatureFlagForm,
  type FeatureFlagDto,
} from "./featureFlags";

const flag: FeatureFlagDto = {
  key: "reports.advanced",
  name: "Advanced reports",
  description: null,
  owningModule: "Orders",
  lifecycle: LIFECYCLE.Preview,
  defaultEnabled: false,
  environments: ["Production", "CustomEnv"],
  killSwitch: false,
  entitlementKeyDependency: "reports.advanced",
  introducedInRelease: "2026.12.20",
  configRevision: 3,
  createdAtUtc: "2026-12-20T00:00:00Z",
  updatedAtUtc: null,
  overrides: [],
};

describe("feature flag contract helpers", () => {
  it("plain stage words for every backend lifecycle value", () => {
    expect([0, 1, 2, 3, 4, 5, 6].map(lifecycleLabel)).toEqual([
      "Planned", "Being built", "Preview", "Released",
      "Turned off", "Being removed", "Retired",
    ]);
  });

  it("Planned/Being built help admits the Allow override still works", () => {
    // Backend precedence: tenant Allow beats the lifecycle default,
    // so "off for every business" alone would be a lie at these stages.
    for (const stage of [LIFECYCLE.Proposed, LIFECYCLE.InDevelopment]) {
      expect(lifecycleOption(stage).help).toMatch(/unless you turn one on individually/);
      expect(lifecycleOption(stage).help).toMatch(/Allow/);
    }
    // Turned off / Retired really do beat Allow.
    expect(lifecycleOption(LIFECYCLE.Disabled).help).toMatch(/whatever the other settings say/);
  });

  it("key rule mirrors the backend dotted-lowercase validator", () => {
    expect(flagKeyError("reports.advanced")).toBeNull();
    expect(flagKeyError("reports")).toMatch(/dotted lowercase/);
    expect(flagKeyError("Reports.Advanced")).toMatch(/dotted lowercase/);
    expect(flagKeyError("")).toMatch(/Write a key/);
    expect(flagKeyError(`a.${"b".repeat(41)}`)).toMatch(/dotted lowercase/);
  });

  it("new flags start dark: Planned, off, Production only", () => {
    const form = emptyFlagForm();
    expect(form.lifecycle).toBe(LIFECYCLE.Proposed);
    expect(form.defaultEnabled).toBe(false);
    expect(form.environments).toEqual(["Production"]);
    expect(form.killSwitch).toBe(false);
  });

  it("validation mirrors backend caps and the kill-switch reason rule", () => {
    const form = { ...emptyFlagForm(), key: "reports.advanced", name: "Advanced reports" };
    expect(validateFeatureFlagForm(form, true)).toEqual({});
    expect(validateFeatureFlagForm({ ...form, environments: [] }, true).environments)
      .toMatch(/at least one environment/);
    expect(validateFeatureFlagForm({ ...form, name: " " }, true).name).toMatch(/plain name/);
    expect(validateFeatureFlagForm({ ...form, owningModule: "Identity" }, true).owningModule)
      .toMatch(/part of the system/);
    // Editing: key/module are identity, not re-validated as choices.
    expect(validateFeatureFlagForm({ ...form, key: "", owningModule: "Identity" }, false))
      .toEqual({});
    // Emergency stop without a reason is refused before any request.
    expect(validateFeatureFlagForm({ ...form, killSwitch: true, reason: " " }, false).reason)
      .toMatch(/reason when engaging/);
    expect(validateFeatureFlagForm({ ...form, killSwitch: true, reason: "Broken totals" }, false))
      .toEqual({});
  });

  it("create body carries identity; update body never sends key/module", () => {
    const form = { ...flagFormFromDto(flag), reason: "  pilot  " };
    expect(createFlagBody(form)).toMatchObject({
      key: "reports.advanced",
      owningModule: "Orders",
      lifecycle: LIFECYCLE.Preview,
      reason: "pilot",
    });
    expect(createFlagBody(form)).not.toHaveProperty("killSwitch");
    const update = updateFlagBody(form);
    expect(update).not.toHaveProperty("key");
    expect(update).not.toHaveProperty("owningModule");
    expect(update).toMatchObject({ killSwitch: false, reason: "pilot" });
  });

  it("environment choices keep unknown saved values; * reads plainly", () => {
    expect(environmentLabel("*")).toBe("Every environment");
    expect(environmentOptions(["CustomEnv", "production"])).toEqual([
      "Production", "Staging", "Development", "*", "CustomEnv",
    ]);
  });

  it("audit operations read plainly; unknown operations show as-is", () => {
    expect(auditOperationLabel("feature_flag.kill_switch_engaged")).toMatch(/Emergency stop/);
    expect(auditOperationLabel("feature_flag.tenant_override_set")).toMatch(/individually/);
    expect(auditOperationLabel("feature_flag.future")).toBe("feature_flag.future");
  });
});

describe("feature flag API paths (platform auth)", () => {
  it("list/create/update/override/audit/modules hit the contract routes", async () => {
    apiRequestMock.mockResolvedValue([]);
    await listFeatureFlags();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/platform/feature-flags", { auth: "platform" });

    const form = { ...emptyFlagForm(), key: "Reports.Advanced", name: "Advanced reports" };
    await createFeatureFlag(form);
    expect(apiRequestMock).toHaveBeenLastCalledWith("/platform/feature-flags", {
      auth: "platform",
      body: expect.objectContaining({ key: "reports.advanced" }),
    });

    await updateFeatureFlag("reports.advanced", form);
    expect(apiRequestMock).toHaveBeenLastCalledWith("/platform/feature-flags/reports.advanced", {
      auth: "platform",
      method: "PUT",
      body: expect.objectContaining({ killSwitch: false }),
    });

    await setTenantOverride("reports.advanced", "11111111-1111-1111-1111-111111111111", 0, "pilot");
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/platform/feature-flags/reports.advanced/tenants/11111111-1111-1111-1111-111111111111",
      { auth: "platform", method: "PUT", body: { state: 0, reason: "pilot" } },
    );

    await removeTenantOverride("reports.advanced", "11111111-1111-1111-1111-111111111111", "done pilot");
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/platform/feature-flags/reports.advanced/tenants/11111111-1111-1111-1111-111111111111?reason=done%20pilot",
      { auth: "platform", method: "DELETE" },
    );

    await listFeatureFlagAudit("reports.advanced", 2, 50);
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/platform/feature-flags/audit?page=2&pageSize=50&key=reports.advanced",
      { auth: "platform" },
    );

    await listPlatformModules();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/platform/modules", { auth: "platform" });
  });
});
