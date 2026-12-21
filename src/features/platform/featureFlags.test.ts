import { beforeEach, describe, expect, it, vi } from "vitest";

const apiRequestMock = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiRequest: (...args: unknown[]) => apiRequestMock(...args),
}));

import { ApiProblem } from "@/lib/api/problem";
import {
  FLAG_CONFLICT_MESSAGE,
  LIFECYCLE,
  afterSavingSummary,
  applyAudience,
  audienceOf,
  auditOperationLabel,
  engagesStop,
  environmentLabel,
  environmentOptions,
  flagFormFromDto,
  isEveryoneOn,
  isFlagConflict,
  isIndividualOnly,
  lifecycleLabel,
  lifecycleOption,
  listFeatureFlagAudit,
  listFeatureFlags,
  listPlatformModules,
  planFeatureNeededLabel,
  reasonRequired,
  turnsOnForAnyone,
  removeTenantOverride,
  setTenantOverride,
  updateFeatureFlag,
  updateFlagBody,
  validateFeatureFlagForm,
  type FeatureFlagDto,
} from "./featureFlags";

const flag: FeatureFlagDto = {
  key: "test.sample_feature",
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
  concurrencyStamp: "stamp-1",
  createdAtUtc: "2026-12-20T00:00:00Z",
  updatedAtUtc: null,
  overrides: [],
};

beforeEach(() => {
  apiRequestMock.mockReset();
});

describe("feature flag contract helpers", () => {
  it("plain stage words for every backend lifecycle value", () => {
    expect([0, 1, 2, 3, 4, 5, 6].map(lifecycleLabel)).toEqual([
      "Planned", "Being built", "Preview", "Released",
      "Turned off", "Being removed", "Retired",
    ]);
  });

  it("Planned/Being built cannot be enabled by a business override", () => {
    for (const stage of [LIFECYCLE.Proposed, LIFECYCLE.InDevelopment]) {
      expect(lifecycleOption(stage).help).toMatch(/off for every business/i);
      expect(lifecycleOption(stage).help).toMatch(/Preview or Everyone/);
    }
    // Turned off / Retired really do beat Allow.
    expect(lifecycleOption(LIFECYCLE.Disabled).help).toMatch(/whatever the other settings say/);
  });

  it("derives the plain who-gets-it choice from saved settings", () => {
    const at = (lifecycle: number, defaultEnabled = false, killSwitch = false) =>
      audienceOf({ lifecycle, defaultEnabled, killSwitch });
    expect(at(LIFECYCLE.Proposed)).toBe("nobody");
    expect(at(LIFECYCLE.InDevelopment)).toBe("nobody");
    expect(at(LIFECYCLE.Disabled)).toBe("nobody");
    expect(at(LIFECYCLE.Retired)).toBe("nobody");
    expect(at(LIFECYCLE.Released, true, true)).toBe("nobody"); // emergency stop
    expect(at(LIFECYCLE.Preview)).toBe("preview");
    expect(at(LIFECYCLE.Released, false)).toBe("preview"); // default off
    expect(at(LIFECYCLE.Deprecated, false)).toBe("preview");
    expect(at(LIFECYCLE.Released, true)).toBe("everyone");
    expect(at(LIFECYCLE.Deprecated, true)).toBe("everyone");
  });

  it("maps each who-gets-it choice onto lifecycle + default + emergency stop", () => {
    const preview = flagFormFromDto(flag);
    // Everyone from Preview: Released, default on, stop off.
    expect(applyAudience(preview, "everyone")).toMatchObject({
      audience: "everyone", lifecycle: LIFECYCLE.Released, defaultEnabled: true, killSwitch: false,
    });
    // Nobody engages the emergency stop and keeps stage + default, so
    // releasing it restores the previous audience.
    const released = flagFormFromDto({ ...flag, lifecycle: LIFECYCLE.Released, defaultEnabled: true });
    expect(applyAudience(released, "nobody"))
      .toMatchObject({ lifecycle: LIFECYCLE.Released, defaultEnabled: true, killSwitch: true });
    // Preview from Released cannot move the stage back: stage kept,
    // default off, stop off — individual-only, not true Preview.
    const narrowed = applyAudience(released, "preview");
    expect(narrowed)
      .toMatchObject({ lifecycle: LIFECYCLE.Released, defaultEnabled: false, killSwitch: false });
    expect(isIndividualOnly(narrowed)).toBe(true);
    expect(isIndividualOnly(preview)).toBe(false);
    expect(isIndividualOnly({ ...flag, lifecycle: LIFECYCLE.Deprecated, defaultEnabled: false })).toBe(true);
    expect(isIndividualOnly({ ...flag, lifecycle: LIFECYCLE.Deprecated, defaultEnabled: true })).toBe(false);
    // Everyone from Being removed keeps that stage (works like Released).
    const deprecated = flagFormFromDto({ ...flag, lifecycle: LIFECYCLE.Deprecated, defaultEnabled: false });
    expect(applyAudience(deprecated, "everyone"))
      .toMatchObject({ lifecycle: LIFECYCLE.Deprecated, defaultEnabled: true, killSwitch: false });
    // Preview from Planned targets the Preview stage directly (the
    // backend allows the forward jump in one update).
    const planned = flagFormFromDto({ ...flag, lifecycle: LIFECYCLE.Proposed });
    expect(applyAudience(planned, "preview"))
      .toMatchObject({ lifecycle: LIFECYCLE.Preview, defaultEnabled: false, killSwitch: false });
  });

  it("reason mirrors the backend turn-on transition rules (before-state)", () => {
    const preview = flagFormFromDto(flag); // Preview, Production+CustomEnv
    // No-op save of an on flag demands nothing.
    expect(reasonRequired(preview)).toBe(false);
    expect(validateFeatureFlagForm(preview)).toEqual({});
    const everyoneForm = flagFormFromDto({ ...flag, lifecycle: LIFECYCLE.Released, defaultEnabled: true });
    expect(reasonRequired(everyoneForm)).toBe(false);
    expect(validateFeatureFlagForm(everyoneForm)).toEqual({});
    // Narrowing everyone -> individual-only demands nothing.
    const narrowed = applyAudience(everyoneForm, "preview");
    expect(turnsOnForAnyone(narrowed.before, narrowed)).toBe(false);
    expect(reasonRequired(narrowed)).toBe(false);
    expect(validateFeatureFlagForm(narrowed)).toEqual({});

    // Engaging the stop needs a reason; staying stopped does not.
    const engaging = applyAudience(preview, "nobody");
    expect(engagesStop(engaging)).toBe(true);
    expect(validateFeatureFlagForm({ ...engaging, reason: " " }).reason)
      .toMatch(/reason when engaging/);
    expect(validateFeatureFlagForm({ ...engaging, reason: "Broken totals" })).toEqual({});
    const stopped = flagFormFromDto({ ...flag, killSwitch: true });
    expect(engagesStop(stopped)).toBe(false);
    expect(reasonRequired(stopped)).toBe(false);

    // Moving to Preview turns internal/test businesses on: reason.
    const planned = flagFormFromDto({ ...flag, lifecycle: LIFECYCLE.Proposed, environments: ["Production"] });
    const toPreview = applyAudience(planned, "preview");
    expect(reasonRequired(toPreview)).toBe(true);
    expect(validateFeatureFlagForm(toPreview).reason).toMatch(/turning this feature on/);
    expect(validateFeatureFlagForm({ ...toPreview, reason: "Pilot starts" })).toEqual({});

    // Everyone-on needs a reason, named as such.
    const toEveryone = applyAudience(preview, "everyone");
    expect(isEveryoneOn(toEveryone)).toBe(true);
    expect(reasonRequired(toEveryone)).toBe(true);
    expect(validateFeatureFlagForm(toEveryone).reason).toMatch(/on for everyone/);

    // Releasing the stop to ANY on-audience needs a reason: Preview
    // (internal/test), everyone, and individual-only when a business
    // is actually turned on individually.
    const stoppedPreview = flagFormFromDto({ ...flag, killSwitch: true });
    expect(reasonRequired({ ...stoppedPreview, killSwitch: false })).toBe(true);
    const stoppedEveryone = flagFormFromDto({
      ...flag, lifecycle: LIFECYCLE.Released, defaultEnabled: true, killSwitch: true,
    });
    expect(reasonRequired({ ...stoppedEveryone, killSwitch: false })).toBe(true);
    const stoppedIndividual = flagFormFromDto({
      ...flag, lifecycle: LIFECYCLE.Released, defaultEnabled: false, killSwitch: true,
      allowOverrideCount: 1,
    });
    expect(stoppedIndividual.before.hasAllowOverride).toBe(true);
    expect(reasonRequired({ ...stoppedIndividual, killSwitch: false })).toBe(true);
    // ...but releasing to nobody-on (default off, no individual
    // business) turns nobody on and demands nothing.
    const stoppedNobody = flagFormFromDto({
      ...flag, lifecycle: LIFECYCLE.Released, defaultEnabled: false, killSwitch: true,
      allowOverrideCount: 0, overrides: [],
    });
    expect(reasonRequired({ ...stoppedNobody, killSwitch: false })).toBe(false);

    // Adding an environment to an ON flag turns that environment on;
    // adding one to an off flag, or removing one, does not.
    const previewProd = flagFormFromDto({ ...flag, environments: ["Production"] });
    expect(reasonRequired({ ...previewProd, environments: ["Production", "Staging"] })).toBe(true);
    expect(reasonRequired({ ...previewProd, environments: ["Staging"] })).toBe(true);
    const plannedProd = flagFormFromDto({
      ...flag, lifecycle: LIFECYCLE.Proposed, environments: ["Production"],
    });
    expect(reasonRequired({ ...plannedProd, environments: ["Production", "Staging"] })).toBe(false);
    expect(reasonRequired({ ...preview, environments: ["Production"] })).toBe(false);

    // Environments still required.
    expect(validateFeatureFlagForm({ ...preview, environments: [] }).environments)
      .toMatch(/at least one environment/);
  });

  it("form seeds environments from effectiveEnvironments when present", () => {
    const legacy = flagFormFromDto({
      ...flag,
      environments: ["*"],
      effectiveEnvironments: ["Production", "Staging"],
    });
    expect(legacy.environments).toEqual(["Production", "Staging"]);
    expect(legacy.before.environments).toEqual(["Production", "Staging"]);
    // Absent effective list: stored list stands.
    expect(flagFormFromDto(flag).environments).toEqual(["Production", "CustomEnv"]);
    // Present but empty (nothing evaluates on): seeded empty, not the
    // stored names resurrected.
    expect(flagFormFromDto({ ...flag, effectiveEnvironments: [] }).environments).toEqual([]);
  });

  it("form and payload carry no registry identity, but do carry the stamp", () => {
    const form = { ...flagFormFromDto(flag), reason: "  pilot  " };
    expect(form).not.toHaveProperty("key");
    expect(form).not.toHaveProperty("name");
    expect(form).not.toHaveProperty("owningModule");
    expect(form).not.toHaveProperty("entitlementKeyDependency");
    expect(form.concurrencyStamp).toBe("stamp-1");
    const update = updateFlagBody(form);
    expect(update).toEqual({
      lifecycle: LIFECYCLE.Preview,
      defaultEnabled: false,
      environments: ["Production", "CustomEnv"],
      killSwitch: false,
      reason: "pilot",
      concurrencyStamp: "stamp-1",
    });
  });

  it("emergency-stop body omits environments entirely (P1-4 preserve stored allowlist)", () => {
    // Effective list shrunk to empty by a registry change: the kill
    // engage must still be sendable, and must not rewrite the stored
    // allowlist to the effective subset.
    const form = {
      ...flagFormFromDto({ ...flag, environments: ["Production"], effectiveEnvironments: [] }),
      killSwitch: true,
      reason: "Printing is broken",
    };
    const body = updateFlagBody(form, { omitEnvironments: true });
    expect(body).not.toHaveProperty("environments");
    expect(body).toEqual({
      lifecycle: LIFECYCLE.Preview,
      defaultEnabled: false,
      killSwitch: true,
      reason: "Printing is broken",
      concurrencyStamp: "stamp-1",
    });
    // A routine Nobody save engaging the stop with the seeded list
    // untouched omits it too, without needing the explicit option.
    expect(updateFlagBody(form)).not.toHaveProperty("environments");
  });

  it("after-saving summary says plainly who gets it", () => {
    const form = flagFormFromDto(flag);
    expect(afterSavingSummary(form)).toMatch(/only preview businesses/);
    expect(afterSavingSummary(applyAudience(form, "everyone"), {
      entitlementKeyDependency: "reports.advanced",
      blockOverrideCount: 1,
    })).toBe(
      "After saving: every business gets this feature whose plan includes Advanced reports, " +
      "except 1 business you turned off individually.",
    );
    expect(afterSavingSummary({ ...form, killSwitch: true }))
      .toMatch(/nobody gets this feature — the emergency stop is on/);
    // Empty effective list under the stop: the stop is the reason,
    // with no dangling environment clause.
    expect(afterSavingSummary({ ...form, killSwitch: true, environments: [] }))
      .toBe("After saving: nobody gets this feature — the emergency stop is on.");
    const stoppedEveryone = { ...applyAudience(form, "everyone"), killSwitch: true };
    expect(afterSavingSummary(stoppedEveryone))
      .toMatch(/Releasing the stop later turns it back on for everyone/);
    // Released with the default off: only individually turned-on businesses.
    expect(afterSavingSummary({ ...form, lifecycle: LIFECYCLE.Released, defaultEnabled: false }))
      .toMatch(/only businesses you turn on individually/);
    // No Production chosen is called out; no environment at all fails closed.
    expect(afterSavingSummary({ ...form, environments: ["Staging"] }))
      .toMatch(/will not be on in Production — only in Staging/);
    expect(afterSavingSummary({ ...form, environments: [] }))
      .toMatch(/nobody gets this feature — no environment is chosen/);
  });

  it("plan feature needed uses the plain catalogue name", () => {
    expect(planFeatureNeededLabel("reports.advanced")).toBe("Plan feature needed: Advanced reports");
    expect(planFeatureNeededLabel("catalog.deals")).toBe("Plan feature needed: Deals");
    // Unknown dependency still shows, never hidden.
    expect(planFeatureNeededLabel("future.thing")).toBe("Plan feature needed: future.thing");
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

  it("only the concurrency 409 is someone-else-changed-it", () => {
    expect(isFlagConflict(new ApiProblem(409, "feature_flags.concurrency_conflict", "raw"))).toBe(true);
    // Any other 409 keeps the server's own plain message.
    expect(isFlagConflict(new ApiProblem(409, "feature_flags.retired_immutable", "This feature is retired and cannot be changed."))).toBe(false);
    expect(isFlagConflict(new ApiProblem(409, "http.409", "raw"))).toBe(false);
    expect(isFlagConflict(new ApiProblem(400, "feature_flags.concurrency_conflict", "raw"))).toBe(false);
    expect(isFlagConflict(new Error("down"))).toBe(false);
    expect(FLAG_CONFLICT_MESSAGE).toMatch(/changed by someone else/);
    expect(FLAG_CONFLICT_MESSAGE).toMatch(/open it again/);
  });
});

describe("feature flag API paths (platform auth)", () => {
  it("list/update/override/audit/modules hit the contract routes", async () => {
    apiRequestMock.mockResolvedValue([]);
    await listFeatureFlags();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/platform/feature-flags", { auth: "platform" });

    apiRequestMock.mockResolvedValue({ ...flag, concurrencyStamp: "stamp-2" });
    const form = flagFormFromDto(flag);
    await updateFeatureFlag("test.sample_feature", form);
    expect(apiRequestMock).toHaveBeenLastCalledWith("/platform/feature-flags/test.sample_feature", {
      auth: "platform",
      method: "PUT",
      body: expect.objectContaining({ killSwitch: false, concurrencyStamp: "stamp-1" }),
    });

    apiRequestMock.mockResolvedValue([]);
    await setTenantOverride("test.sample_feature", "11111111-1111-1111-1111-111111111111", 0, "pilot");
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/platform/feature-flags/test.sample_feature/tenants/11111111-1111-1111-1111-111111111111",
      { auth: "platform", method: "PUT", body: { state: 0, reason: "pilot" } },
    );

    await removeTenantOverride("test.sample_feature", "11111111-1111-1111-1111-111111111111", "done pilot");
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/platform/feature-flags/test.sample_feature/tenants/11111111-1111-1111-1111-111111111111?reason=done%20pilot",
      { auth: "platform", method: "DELETE" },
    );

    await listFeatureFlagAudit("test.sample_feature", 2, 50);
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/platform/feature-flags/audit?page=2&pageSize=50&key=test.sample_feature",
      { auth: "platform" },
    );

    await listPlatformModules();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/platform/modules", { auth: "platform" });
  });

  it("a forward audience jump is a single PUT with the read stamp", async () => {
    apiRequestMock.mockResolvedValue({
      ...flag, lifecycle: LIFECYCLE.Released, defaultEnabled: true, concurrencyStamp: "stamp-2",
    });
    const planned = flagFormFromDto({ ...flag, lifecycle: LIFECYCLE.Proposed, environments: ["Production"] });
    const form = { ...applyAudience(planned, "everyone"), reason: "Ready for everyone" };
    const saved = await updateFeatureFlag("test.sample_feature", form);
    expect(saved.concurrencyStamp).toBe("stamp-2");
    // Exactly one request: Planned -> Released directly, no walking.
    expect(apiRequestMock).toHaveBeenCalledTimes(1);
    expect(apiRequestMock).toHaveBeenCalledWith("/platform/feature-flags/test.sample_feature", {
      auth: "platform",
      method: "PUT",
      body: {
        lifecycle: LIFECYCLE.Released,
        defaultEnabled: true,
        environments: ["Production"],
        killSwitch: false,
        reason: "Ready for everyone",
        concurrencyStamp: "stamp-1",
      },
    });
  });

  it("kill engage/release PUT omits environments, keeps reason and stamp (P1-4)", async () => {
    apiRequestMock.mockResolvedValue({ ...flag, killSwitch: true, concurrencyStamp: "stamp-2" });
    const engage = {
      ...applyAudience(flagFormFromDto(flag), "nobody"),
      reason: "Stop it now",
    };
    await updateFeatureFlag("test.sample_feature", engage, { omitEnvironments: true });
    const engageCall = apiRequestMock.mock.calls.at(-1) as [string, { body: Record<string, unknown> }];
    expect(engageCall[0]).toBe("/platform/feature-flags/test.sample_feature");
    expect(engageCall[1].body).not.toHaveProperty("environments");
    expect(engageCall[1].body).toMatchObject({
      killSwitch: true,
      reason: "Stop it now",
      concurrencyStamp: "stamp-1",
    });

    const release = {
      ...flagFormFromDto({ ...flag, killSwitch: true }),
      killSwitch: false,
      reason: "Fixed",
    };
    await updateFeatureFlag("test.sample_feature", release, { omitEnvironments: true });
    const releaseCall = apiRequestMock.mock.calls.at(-1) as [string, { body: Record<string, unknown> }];
    expect(releaseCall[1].body).not.toHaveProperty("environments");
    expect(releaseCall[1].body).toMatchObject({
      killSwitch: false,
      reason: "Fixed",
      concurrencyStamp: "stamp-1",
    });
  });

  it("routine Nobody save omits untouched environments on the wire; changed Preview/Everyone lists still send", async () => {
    apiRequestMock.mockResolvedValue({ ...flag, killSwitch: true, concurrencyStamp: "stamp-2" });
    const lastBody = () =>
      (apiRequestMock.mock.calls.at(-1) as [string, { body: Record<string, unknown> }])[1].body;

    // Registry shrink: stored list is wider than the effective seed.
    // Choosing Nobody in the routine settings save (no explicit
    // omit option) must not round-trip the effective subset and
    // silently narrow the stored allowlist.
    const shrunk = flagFormFromDto({
      ...flag,
      environments: ["Production", "Staging"],
      effectiveEnvironments: ["Production"],
    });
    const nobody = { ...applyAudience(shrunk, "nobody"), reason: "Stop it" };
    await updateFeatureFlag("test.sample_feature", nobody);
    expect(lastBody()).not.toHaveProperty("environments");
    expect(lastBody()).toEqual({
      lifecycle: LIFECYCLE.Preview,
      defaultEnabled: false,
      killSwitch: true,
      reason: "Stop it",
      concurrencyStamp: "stamp-1",
    });

    // Empty effective list: validation does not block the Nobody
    // save, and the wire body still omits environments entirely.
    const emptyNobody = {
      ...applyAudience(
        flagFormFromDto({ ...flag, environments: ["Production"], effectiveEnvironments: [] }),
        "nobody",
      ),
      reason: "Stop it",
    };
    expect(validateFeatureFlagForm(emptyNobody)).toEqual({});
    await updateFeatureFlag("test.sample_feature", emptyNobody);
    expect(lastBody()).not.toHaveProperty("environments");
    expect(lastBody()).toMatchObject({ killSwitch: true, reason: "Stop it" });

    // Already stopped, seeded list untouched: a routine Nobody save
    // likewise preserves the stored allowlist instead of narrowing it.
    const alreadyStopped = flagFormFromDto({
      ...flag,
      killSwitch: true,
      environments: ["Production", "Staging"],
      effectiveEnvironments: ["Production"],
    });
    await updateFeatureFlag("test.sample_feature", alreadyStopped);
    expect(lastBody()).not.toHaveProperty("environments");
    expect(lastBody()).toMatchObject({ killSwitch: true });

    // An intentional environment edit in the same Nobody save is
    // preserved: a list differing from the seed still sends.
    await updateFeatureFlag("test.sample_feature", {
      ...nobody,
      environments: ["Production", "Staging"],
    });
    expect(lastBody()).toHaveProperty("environments", ["Production", "Staging"]);
    expect(lastBody()).toMatchObject({ killSwitch: true });

    // Routine Preview with a changed list still sends it.
    const preview = { ...flagFormFromDto(flag), environments: ["Production"] };
    await updateFeatureFlag("test.sample_feature", preview);
    expect(lastBody()).toHaveProperty("environments", ["Production"]);
    expect(lastBody()).toMatchObject({ killSwitch: false });

    // Routine Everyone with a changed list still sends it.
    const everyone = {
      ...applyAudience(flagFormFromDto(flag), "everyone"),
      environments: ["Production", "Staging"],
      reason: "Ready for everyone",
    };
    await updateFeatureFlag("test.sample_feature", everyone);
    expect(lastBody()).toHaveProperty("environments", ["Production", "Staging"]);
    expect(lastBody()).toMatchObject({
      lifecycle: LIFECYCLE.Released,
      defaultEnabled: true,
      killSwitch: false,
      reason: "Ready for everyone",
    });
  });
});
