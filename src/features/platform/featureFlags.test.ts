import { describe, expect, it, vi } from "vitest";

const apiRequestMock = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiRequest: (...args: unknown[]) => apiRequestMock(...args),
}));

import {
  LIFECYCLE,
  auditOperationLabel,
  environmentLabel,
  environmentOptions,
  flagFormFromDto,
  lifecycleLabel,
  lifecycleOption,
  lifecycleChoices,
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
  it("offers only valid next lifecycle steps and the current value", () => {
    expect(lifecycleChoices(LIFECYCLE.Proposed).map((x) => x.value)).toEqual([LIFECYCLE.Proposed, LIFECYCLE.InDevelopment, LIFECYCLE.Disabled]);
    expect(lifecycleChoices(LIFECYCLE.Released).map((x) => x.value)).toEqual([LIFECYCLE.Released, LIFECYCLE.Disabled, LIFECYCLE.Deprecated]);
    expect(lifecycleChoices(LIFECYCLE.Retired).map((x) => x.value)).toEqual([LIFECYCLE.Retired]);
  });
  it("plain stage words for every backend lifecycle value", () => {
    expect([0, 1, 2, 3, 4, 5, 6].map(lifecycleLabel)).toEqual([
      "Planned", "Being built", "Preview", "Released",
      "Turned off", "Being removed", "Retired",
    ]);
  });

  it("Planned/Being built cannot be enabled by a business override", () => {
    for (const stage of [LIFECYCLE.Proposed, LIFECYCLE.InDevelopment]) {
      expect(lifecycleOption(stage).help).toMatch(/off for every business/i);
      expect(lifecycleOption(stage).help).toMatch(/Preview before release/);
    }
    // Turned off / Retired really do beat Allow.
    expect(lifecycleOption(LIFECYCLE.Disabled).help).toMatch(/whatever the other settings say/);
  });

  it("validates operational settings and the emergency-stop reason", () => {
    const form = { ...flagFormFromDto(flag), reason: "" };
    expect(validateFeatureFlagForm(form)).toEqual({});
    expect(validateFeatureFlagForm({ ...form, environments: [] }).environments)
      .toMatch(/at least one environment/);
    // Emergency stop without a reason is refused before any request.
    expect(validateFeatureFlagForm({ ...form, killSwitch: true, reason: " " }).reason)
      .toMatch(/reason when engaging/);
    expect(validateFeatureFlagForm({ ...form, killSwitch: true, reason: "Broken totals" }))
      .toEqual({});
  });

  it("update body keeps registry identity out of operational settings", () => {
    const form = { ...flagFormFromDto(flag), reason: "  pilot  " };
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
  it("list/update/override/audit/modules hit the contract routes", async () => {
    apiRequestMock.mockResolvedValue([]);
    await listFeatureFlags();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/platform/feature-flags", { auth: "platform" });

    const form = flagFormFromDto(flag);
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
