import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useQuery } from "@tanstack/react-query";
import { AppProviders } from "./providers";
import { isServerDown, probePlatformSession, probeTenantSession, refreshSession, serverDownRetryAt } from "@/lib/api/client";
import { setPendingLogout, setPlatformToken, setTenantSession } from "@/lib/auth/session";

/** Boot gating (AUTH-FE-01/03) + proactive refresh (AUTH-FE-05):
 *  anonymous public pages never probe auth; platform probe is gated
 *  to /platform*; proactive timers floor at 15s and back off on
 *  transient failure. */
vi.mock("@/lib/api/client", () => ({
  probeTenantSession: vi.fn(async () => "rejected"),
  probePlatformSession: vi.fn(async () => "rejected"),
  refreshSession: vi.fn(async () => "ok"),
  isServerDown: vi.fn(() => false),
  serverDownRetryAt: vi.fn(() => 0),
  subscribeServerDown: vi.fn(() => () => undefined),
  resetServerDownCircuit: vi.fn(),
  // VER-04 version banner: unstamped build, never banners in these tests.
  apiRequest: vi.fn(async () => ({ commit: "unknown" })),
}));

const mockedProbeTenant = vi.mocked(probeTenantSession);
const mockedProbePlatform = vi.mocked(probePlatformSession);
const mockedRefresh = vi.mocked(refreshSession);
const mockedIsServerDown = vi.mocked(isServerDown);
const mockedRetryAt = vi.mocked(serverDownRetryAt);

beforeEach(() => {
  vi.clearAllMocks();
  mockedProbeTenant.mockResolvedValue("rejected");
  mockedProbePlatform.mockResolvedValue("rejected");
  mockedRefresh.mockResolvedValue("ok");
  mockedIsServerDown.mockReturnValue(false);
  mockedRetryAt.mockReturnValue(0);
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

  it("P2-1: anonymous /platform/login (no hint) probes neither session", async () => {
    await renderAt("/platform/login");
    expect(mockedProbePlatform).not.toHaveBeenCalled();
    expect(mockedProbeTenant).not.toHaveBeenCalled();
  });

  it("P2-1: platform hint on /platform/login still probes platform (remembered login survives)", async () => {
    localStorage.setItem("dk_platform_signed_in", "1");
    await renderAt("/platform/login");
    expect(mockedProbePlatform).toHaveBeenCalledTimes(1);
    expect(mockedProbeTenant).not.toHaveBeenCalled();
  });

  it("P2-1: session-only platform hint on /platform/login still probes platform", async () => {
    sessionStorage.setItem("dk_platform_signed_in", "1");
    await renderAt("/platform/login");
    expect(mockedProbePlatform).toHaveBeenCalledTimes(1);
  });

  it.each(["/login", "/register", "/forgot-password", "/reset-password", "/verify-email"])(
    "P2-1: anonymous %s (no hint) probes neither session",
    async (path) => {
      await renderAt(path);
      expect(mockedProbeTenant).not.toHaveBeenCalled();
      expect(mockedProbePlatform).not.toHaveBeenCalled();
    },
  );

  it("P2-1: tenant hint alone on /platform/login probes neither session", async () => {
    localStorage.setItem("dk_signed_in", "1");
    await renderAt("/platform/login");
    expect(mockedProbeTenant).not.toHaveBeenCalled();
    expect(mockedProbePlatform).not.toHaveBeenCalled();
  });

  it("D-03: tenant hint on a public page does NOT probe tenant", async () => {
    localStorage.setItem("dk_signed_in", "1");
    await renderAt("/");
    expect(mockedProbeTenant).not.toHaveBeenCalled();
    expect(mockedProbePlatform).not.toHaveBeenCalled();
  });

  it.each(["/s/shop", "/s/shop/checkout", "/t", "/t/abc123", "/pricing", "/features"])(
    "D-03: tenant hint on public path %s does NOT probe tenant",
    async (path) => {
      localStorage.setItem("dk_signed_in", "1");
      await renderAt(path);
      expect(mockedProbeTenant).not.toHaveBeenCalled();
    },
  );

  it("tenant hint on the login page still probes tenant", async () => {
    localStorage.setItem("dk_signed_in", "1");
    await renderAt("/login");
    expect(mockedProbeTenant).toHaveBeenCalledTimes(1);
    expect(mockedProbePlatform).not.toHaveBeenCalled();
  });

  it("D-03: tenant pending logout retries at boot on a public path", async () => {
    setPendingLogout("tenant", true);
    await renderAt("/s/shop");
    expect(mockedProbeTenant).toHaveBeenCalledTimes(1);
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

describe("H1: boot probe never gates rendering", () => {
  it.each(["/s/shop", "/login", "/", "/app/orders", "/platform"])(
    "renders the router at once at %s while the probe hangs",
    async (path) => {
      // A probe that never settles (down/hung server): previously
      // the whole app sat on the boot logo for ~32s.
      mockedProbeTenant.mockImplementation(() => new Promise(() => undefined));
      mockedProbePlatform.mockImplementation(() => new Promise(() => undefined));
      localStorage.setItem("dk_signed_in", "1");
      window.history.pushState(null, "", path);
      render(
        <AppProviders>
          <div>app body</div>
        </AppProviders>,
      );
      // Synchronous: no waiting for the probe.
      expect(screen.getByText("app body")).toBeInTheDocument();
    },
  );

  it("server-down banner copy is customer-safe (no 'backend')", async () => {
    mockedIsServerDown.mockReturnValue(true);
    mockedRetryAt.mockReturnValue(Date.now() + 30_000);
    window.history.pushState(null, "", "/s/shop");
    render(
      <AppProviders>
        <div>shop body</div>
      </AppProviders>,
    );
    const banner = await screen.findByRole("alert");
    expect(banner.textContent).toMatch(/cannot reach the server/i);
    expect(banner.textContent).not.toMatch(/backend/i);
    expect(screen.getByText("shop body")).toBeInTheDocument();
  });

  it("banner Try again now refetches the active errored queries behind it", async () => {
    // Local "Try again" buttons are suppressed while the banner
    // shows, so the banner click must retry the page itself —
    // not only re-probe the session.
    mockedIsServerDown.mockReturnValue(true);
    mockedRetryAt.mockReturnValue(Date.now() + 30_000);
    const queryFn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValue("recovered");
    function FailingQuery() {
      const q = useQuery({ queryKey: ["banner-retry"], queryFn });
      if (q.isError) return <div>query failed</div>;
      return <div>{q.data ?? "loading"}</div>;
    }
    window.history.pushState(null, "", "/s/shop");
    render(
      <AppProviders>
        <FailingQuery />
      </AppProviders>,
    );
    expect(await screen.findByText("query failed")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again now" }));
    expect(await screen.findByText("recovered")).toBeInTheDocument();
    expect(queryFn).toHaveBeenCalledTimes(2);
  });
});

describe("D-01: server-down banner retry probe gating", () => {
  async function renderBannerAt(path: string) {
    mockedIsServerDown.mockReturnValue(true);
    mockedRetryAt.mockReturnValue(Date.now() + 30_000);
    window.history.pushState(null, "", path);
    render(
      <AppProviders>
        <div>page body</div>
      </AppProviders>,
    );
    expect(await screen.findByText("page body")).toBeInTheDocument();
    // Boot probe (if any) is not the banner retry under test.
    mockedProbeTenant.mockClear();
    mockedProbePlatform.mockClear();
  }

  it("anonymous storefront: Try again now fires no tenant refresh", async () => {
    await renderBannerAt("/s/shop");
    fireEvent.click(screen.getByRole("button", { name: "Try again now" }));
    expect(mockedProbeTenant).not.toHaveBeenCalled();
    expect(mockedProbePlatform).not.toHaveBeenCalled();
  });

  it("hint on storefront: Try again now still fires no tenant refresh", async () => {
    localStorage.setItem("dk_signed_in", "1");
    await renderBannerAt("/s/shop");
    fireEvent.click(screen.getByRole("button", { name: "Try again now" }));
    expect(mockedProbeTenant).not.toHaveBeenCalled();
  });

  it("hint on a session path: Try again now re-probes tenant", async () => {
    localStorage.setItem("dk_signed_in", "1");
    await renderBannerAt("/app/orders");
    fireEvent.click(screen.getByRole("button", { name: "Try again now" }));
    expect(mockedProbeTenant).toHaveBeenCalledTimes(1);
    expect(mockedProbeTenant).toHaveBeenCalledWith({ backoff: false });
  });

  it("pending tenant logout on storefront: Try again now retries it", async () => {
    setPendingLogout("tenant", true);
    await renderBannerAt("/s/shop");
    fireEvent.click(screen.getByRole("button", { name: "Try again now" }));
    expect(mockedProbeTenant).toHaveBeenCalledTimes(1);
  });

  it("platform path: Try again now probes platform, not tenant", async () => {
    localStorage.setItem("dk_signed_in", "1");
    await renderBannerAt("/platform/tenants");
    fireEvent.click(screen.getByRole("button", { name: "Try again now" }));
    expect(mockedProbePlatform).toHaveBeenCalledTimes(1);
    expect(mockedProbeTenant).not.toHaveBeenCalled();
  });

  it("P2-1: anonymous /platform/login: Try again now fires no refresh", async () => {
    await renderBannerAt("/platform/login");
    fireEvent.click(screen.getByRole("button", { name: "Try again now" }));
    expect(mockedProbePlatform).not.toHaveBeenCalled();
    expect(mockedProbeTenant).not.toHaveBeenCalled();
  });

  it("P2-1: platform hint on /platform/login: Try again now re-probes platform", async () => {
    localStorage.setItem("dk_platform_signed_in", "1");
    await renderBannerAt("/platform/login");
    fireEvent.click(screen.getByRole("button", { name: "Try again now" }));
    expect(mockedProbePlatform).toHaveBeenCalledTimes(1);
    expect(mockedProbeTenant).not.toHaveBeenCalled();
  });
});
