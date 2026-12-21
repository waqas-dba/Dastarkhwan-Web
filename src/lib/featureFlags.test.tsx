import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { isFlagEnabled, useEvaluatedFeatureFlags, useFeatureFlag } from "./featureFlags";

const state = vi.hoisted(() => ({
  hasScope: true,
  api: vi.fn(),
}));

vi.mock("./api/client", () => ({
  apiRequest: (...args: unknown[]) => state.api(...args),
}));
vi.mock("./auth/useSession", () => ({
  useHasTenantScope: () => state.hasScope,
}));

function Probe() {
  const { loaded, isError, isEnabled } = useEvaluatedFeatureFlags();
  const deals = useFeatureFlag("catalog.deals");
  return (
    <p>
      loaded:{String(loaded)} error:{String(isError)} sample:
      {String(isEnabled("test.sample_feature"))} deals:{String(deals)} unknown:
      {String(isEnabled("nope.nope"))}
    </p>
  );
}

function wrap() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <Probe />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  state.hasScope = true;
  state.api.mockReset();
});

describe("evaluated feature flags (presentation only, fail closed)", () => {
  it("pure verdict: only explicit true is on; absence is off", () => {
    expect(isFlagEnabled({ "a.b": true }, "a.b")).toBe(true);
    expect(isFlagEnabled({ "a.b": false }, "a.b")).toBe(false);
    expect(isFlagEnabled({}, "a.b")).toBe(false);
    expect(isFlagEnabled(undefined, "a.b")).toBe(false);
    expect(isFlagEnabled(null, "a.b")).toBe(false);
  });

  it("fetches the caller's evaluated set once scoped; unknown keys stay off", async () => {
    state.api.mockResolvedValue({
      tenantId: "11111111-1111-1111-1111-111111111111",
      environment: "Production",
      generation: 4,
      flags: { "test.sample_feature": true, "catalog.deals": false },
    });
    wrap();
    // Before the answer lands everything is off (fail closed).
    expect(screen.getByText(/loaded:false error:false sample:false deals:false unknown:false/)).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByText(/loaded:true error:false sample:true deals:false unknown:false/)).toBeTruthy(),
    );
    expect(state.api).toHaveBeenCalledWith("/feature-flags/evaluated");
  });

  it("a failed read keeps every flag off, and says error (not 'turned off')", async () => {
    state.api.mockRejectedValue(new Error("down"));
    wrap();
    // isError lets a consumer word this as "could not be checked"
    // while the verdicts themselves stay fail-closed off.
    await waitFor(() =>
      expect(screen.getByText(/loaded:false error:true sample:false deals:false unknown:false/)).toBeTruthy(),
    );
  });

  it("no tenant scope yet: no request fires", () => {
    state.hasScope = false;
    wrap();
    expect(state.api).not.toHaveBeenCalled();
    expect(screen.getByText(/sample:false/)).toBeTruthy();
  });
});
