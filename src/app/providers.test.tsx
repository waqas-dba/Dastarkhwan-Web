import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { AppProviders } from "./providers";
import { probePlatformSession, probeTenantSession, refreshSession } from "@/lib/api/client";
import { setPendingLogout, setPlatformToken, setTenantSession } from "@/lib/auth/session";

/** Boot gating (AUTH-FE-01/03) + proactive refresh (AUTH-FE-05):
 *  anonymous public pages never probe auth; platform probe is gated
 *  to /platform*; proactive timers floor at 15s and back off on
 *  transient failure. */
vi.mock("@/lib/api/client", () => ({
  probeTenantSession: vi.fn(async () => "rejected"),
  probePlatformSession: vi.fn(async () => "rejected"),
  refreshSession: vi.fn(async () => "ok"),
}));

const mockedProbeTenant = vi.mocked(probeTenantSession);
const mockedProbePlatform = vi.mocked(probePlatformSession);
const mockedRefresh = vi.mocked(refreshSession);

beforeEach(() => {
  vi.clearAllMocks();
  mockedProbeTenant.mockResolvedValue("rejected");
  mockedProbePlatform.mockResolvedValue("rejected");
  mockedRefresh.mockResolvedValue("ok");
  setTenantSession(null);
  setPlatformToken(null);
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  setTenantSession(null);
  setPlatformToken(null);
  window.history.pushState(null, "", "/");
});

async function renderAt(path: string) {
  window.history.pushState(null, "", path);
  render(
    <AppProviders>
      <div>app body</div>
    </AppProviders>,
  );
  expect(await screen.findByText("app body")).toBeInTheDocument();
}

describe("boot probe gating", () => {
  it("anonymous public page probes neither session", async () => {
    await renderAt("/");
    expect(mockedProbeTenant).not.toHaveBeenCalled();
    expect(mockedProbePlatform).not.toHaveBeenCalled();
  });

  it("anonymous storefront page probes neither session", async () => {
    await renderAt("/s/shop");
    expect(mockedProbeTenant).not.toHaveBeenCalled();
    expect(mockedProbePlatform).not.toHaveBeenCalled();
  });

  it("/app probes tenant only (hint may be missing, cookie may exist)", async () => {
    await renderAt("/app/orders");
    expect(mockedProbeTenant).toHaveBeenCalledTimes(1);
    expect(mockedProbePlatform).not.toHaveBeenCalled();
  });

  it("/platform probes platform only", async () => {
    await renderAt("/platform/tenants");
    expect(mockedProbePlatform).toHaveBeenCalledTimes(1);
    expect(mockedProbeTenant).not.toHaveBeenCalled();
  });

  it("/platform/login probes platform (remembered login survives)", async () => {
    await renderAt("/platform/login");
    expect(mockedProbePlatform).toHaveBeenCalledTimes(1);
    expect(mockedProbeTenant).not.toHaveBeenCalled();
  });

  it("tenant hint on a public page probes tenant (not anonymous)", async () => {
    localStorage.setItem("dk_signed_in", "1");
    await renderAt("/");
    expect(mockedProbeTenant).toHaveBeenCalledTimes(1);
    expect(mockedProbePlatform).not.toHaveBeenCalled();
  });

  it("platform pending logout retries at boot on ANY path (REV-B-07)", async () => {
    setPendingLogout("platform", true);
    await renderAt("/");
    expect(mockedProbePlatform).toHaveBeenCalledTimes(1);
    expect(mockedProbeTenant).not.toHaveBeenCalled();
  });

  it("platform hint alone never probes on a public page", async () => {
    localStorage.setItem("dk_platform_signed_in", "1");
    await renderAt("/");
    expect(mockedProbeTenant).not.toHaveBeenCalled();
    expect(mockedProbePlatform).not.toHaveBeenCalled();
  });
});

describe("proactive refresh timers", () => {
  it("floors at 15s and re-arms with backoff on transient failure", async () => {
    vi.useFakeTimers();
    mockedRefresh.mockResolvedValueOnce("transient").mockResolvedValue("ok");
    setTenantSession({
      accessToken: "tok",
      // Inside the 60s lead window: raw delay would be <= 0.
      accessTokenExpiresAt: new Date(Date.now() + 30_000).toISOString(),
      user: { id: "u1", email: "a@b.c" },
    });
    window.history.pushState(null, "", "/app");
    render(
      <AppProviders>
        <div>app body</div>
      </AppProviders>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(14_999);
    });
    expect(mockedRefresh).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(mockedRefresh).toHaveBeenCalledTimes(1);
    expect(mockedRefresh).toHaveBeenCalledWith("tenant");
    // Transient failure re-arms (15s first backoff), not silence.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(mockedRefresh).toHaveBeenCalledTimes(2);
  });

  it("platform session gets its own proactive timer", async () => {
    vi.useFakeTimers();
    setPlatformToken("ptok", {
      accessTokenExpiresAt: new Date(Date.now() + 30_000).toISOString(),
    });
    window.history.pushState(null, "", "/platform");
    render(
      <AppProviders>
        <div>app body</div>
      </AppProviders>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(mockedRefresh).toHaveBeenCalledWith("platform");
  });
});
