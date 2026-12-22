import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  endPlatformSession,
  endTenantSession,
  getPlatformToken,
  getTenantSession,
  wasSessionExplicitlyEnded,
  hasPlatformSessionHint,
  hasSessionHint,
  isPublicPath,
  msUntilProactiveRefresh,
  pathNeedsPlatformSession,
  pathNeedsSession,
  safePlatformReturnTo,
  safeTenantReturnTo,
  setPlatformToken,
  setTenantSession,
} from "./session";
import { apiRequest, refreshPlatformSession, refreshTenantSession } from "../api/client";

/** Cookie-session contract (Option A): the refresh token lives ONLY in the
 *  HttpOnly dk_refresh cookie. The client must never store it anywhere —
 *  these tests pin that down so the old sessionStorage interim cannot return. */
describe("cookie session", () => {
  beforeEach(() => {
    setTenantSession(null);
    sessionStorage.clear();
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setTenantSession(null);
    setPlatformToken(null);
  });

  it("never writes a refresh token to web storage", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    setTenantSession({ accessToken: "tok", user: { id: "u1", email: "a@b.c" } });
    setTenantSession(null);
    expect(sessionStorage.getItem("dk.refresh")).toBeNull();
    expect(localStorage.getItem("dk.refresh")).toBeNull();
    expect(setItem.mock.calls.filter(([k]) => String(k).includes("refresh"))).toHaveLength(0);
    setItem.mockRestore();
  });

  it("refresh sends NO body token, includes credentials and the CSRF header", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        accessToken: "fresh-token",
        user: { id: "u1", email: "a@b.c" },
      }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(refreshTenantSession()).resolves.toBe(true);
    expect(getTenantSession()?.accessToken).toBe("fresh-token");

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/identity/auth/refresh");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    expect(init.body).toBeUndefined();
    const headers = init.headers as Record<string, string>;
    expect(headers["X-Requested-With"]).toBe("XMLHttpRequest");
  });

  it("a rejected refresh clears the in-memory session", async () => {
    setTenantSession({ accessToken: "stale", user: { id: "u1", email: "a@b.c" } });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) })),
    );
    await expect(refreshTenantSession()).resolves.toBe(false);
    expect(getTenantSession()).toBeNull();
  });

  it("platform refresh sends NO body token, includes credentials and the CSRF header", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ accessToken: "platform-fresh" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(refreshPlatformSession()).resolves.toBe(true);
    expect(getPlatformToken()).toBe("platform-fresh");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/platform/auth/refresh");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    expect(init.body).toBeUndefined();
    expect((init.headers as Record<string, string>)["X-Requested-With"]).toBe(
      "XMLHttpRequest",
    );
  });

  it("a rejected platform refresh clears the in-memory platform token", async () => {
    setPlatformToken("stale-platform");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) })),
    );
    await expect(refreshPlatformSession()).resolves.toBe(false);
    expect(getPlatformToken()).toBeNull();
  });

  it("a platform 401 renews through the cookie and retries once", async () => {
    setPlatformToken("expired-platform");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        headers: new Headers(),
        text: async () => "{}",
        json: async () => ({}),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ accessToken: "renewed-platform" }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        text: async () => JSON.stringify({ ok: true }),
      });
    vi.stubGlobal("fetch", fetchMock);

    await expect(apiRequest("/platform/access/me", { auth: "platform" })).resolves.toEqual({
      ok: true,
    });
    expect(getPlatformToken()).toBe("renewed-platform");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain("/platform/auth/refresh");
    const retryInit = fetchMock.mock.calls[2]?.[1] as RequestInit;
    expect((retryInit.headers as Headers).get("Authorization")).toBe(
      "Bearer renewed-platform",
    );
  });
});

describe("boot probe gating + returnTo boundaries (AUTH-FE-01/03/09)", () => {
  it("tenant session paths are exact-prefix only", () => {
    expect(pathNeedsSession("/app")).toBe(true);
    expect(pathNeedsSession("/app/orders")).toBe(true);
    expect(pathNeedsSession("/onboarding")).toBe(true);
    expect(pathNeedsSession("/change-password")).toBe(true);
    expect(pathNeedsSession("/apple")).toBe(false);
    expect(pathNeedsSession("/")).toBe(false);
    expect(pathNeedsSession("/s/shop")).toBe(false);
    expect(pathNeedsSession("/login")).toBe(false);
  });

  it("D-01/D-03: public paths are storefront, table QR and marketing only", () => {
    for (const path of ["/", "/features", "/pricing", "/faq", "/contact", "/privacy", "/terms", "/s/shop", "/s/shop/checkout", "/t", "/t/abc123"])
      expect(isPublicPath(path), path).toBe(true);
    for (const path of ["/login", "/register", "/app", "/app/orders", "/onboarding", "/change-password", "/platform", "/google/return", "/shop", "/table"])
      expect(isPublicPath(path), path).toBe(false);
  });

  it("D-03: definitive refresh 401 on a public path keeps cart/table scratch, no broadcast", async () => {
    window.history.pushState(null, "", "/s/shop");
    try {
      setTenantSession(
        { accessToken: "stale", user: { id: "u1", email: "a@b.c" } },
        { rememberMe: true },
      );
      sessionStorage.setItem("dk.cart.shop", "{\"items\":[]}");
      sessionStorage.setItem("dk.table.token", "table-token");
      localStorage.removeItem("dk_session_ended");
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) })),
      );
      await expect(refreshTenantSession()).resolves.toBe(false);
      // Token + hint cleared, customer scratch and other tabs untouched.
      expect(getTenantSession()).toBeNull();
      expect(hasSessionHint()).toBe(false);
      expect(sessionStorage.getItem("dk.cart.shop")).not.toBeNull();
      expect(sessionStorage.getItem("dk.table.token")).toBe("table-token");
      expect(localStorage.getItem("dk_session_ended")).toBeNull();
    } finally {
      window.history.pushState(null, "", "/");
    }
  });

  it("definitive refresh 401 on a session path still clears scratch + broadcasts", async () => {
    window.history.pushState(null, "", "/app/orders");
    try {
      setTenantSession(
        { accessToken: "stale", user: { id: "u1", email: "a@b.c" } },
        { rememberMe: true },
      );
      sessionStorage.setItem("dk.cart.shop", "{\"items\":[]}");
      localStorage.removeItem("dk_session_ended");
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) })),
      );
      await expect(refreshTenantSession()).resolves.toBe(false);
      expect(getTenantSession()).toBeNull();
      expect(sessionStorage.getItem("dk.cart.shop")).toBeNull();
      expect(localStorage.getItem("dk_session_ended")).toBeTruthy();
    } finally {
      window.history.pushState(null, "", "/");
    }
  });

  it("platform probe is gated to /platform* paths", () => {
    expect(pathNeedsPlatformSession("/platform")).toBe(true);
    expect(pathNeedsPlatformSession("/platform/tenants")).toBe(true);
    expect(pathNeedsPlatformSession("/platform/login")).toBe(true);
    expect(pathNeedsPlatformSession("/platformx")).toBe(false);
    expect(pathNeedsPlatformSession("/")).toBe(false);
    expect(pathNeedsPlatformSession("/app")).toBe(false);
  });

  it("returnTo accepts only exact-boundary app paths", () => {
    expect(safeTenantReturnTo("/app/orders")).toBe("/app/orders");
    expect(safeTenantReturnTo("/app")).toBe("/app");
    expect(safeTenantReturnTo("/onboarding?step=2")).toBe("/onboarding?step=2");
    expect(safeTenantReturnTo("/change-password")).toBe("/change-password");
    expect(safeTenantReturnTo("/apple")).toBe("/app");
    expect(safeTenantReturnTo("/app-evil")).toBe("/app");
    expect(safeTenantReturnTo("//evil.example/app")).toBe("/app");
    expect(safeTenantReturnTo("https://evil.example/app")).toBe("/app");
    expect(safeTenantReturnTo(null)).toBe("/app");
    expect(safePlatformReturnTo("/platform/tenants")).toBe("/platform/tenants");
    expect(safePlatformReturnTo("/platformx")).toBe("/platform");
    expect(safePlatformReturnTo("/platform/login")).toBe("/platform");
    expect(safePlatformReturnTo("/platform/login?returnTo=/platform")).toBe("/platform");
    expect(safePlatformReturnTo("/app")).toBe("/platform");
  });
});

describe("proactive refresh timing (AUTH-FE-05)", () => {
  const b64url = (o: unknown) =>
    btoa(JSON.stringify(o)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const jwt = (claims: Record<string, unknown>) => `${b64url({ alg: "none" })}.${b64url(claims)}.sig`;

  afterEach(() => {
    setTenantSession(null);
    setPlatformToken(null);
  });

  it("floors the timer at 15s inside the lead window", () => {
    const now = Date.now();
    setTenantSession({
      accessToken: "tok",
      accessTokenExpiresAt: new Date(now + 30_000).toISOString(),
      user: { id: "u1", email: "a@b.c" },
    });
    expect(msUntilProactiveRefresh("tenant", now)).toBe(15_000);
  });

  it("derives expiry from the JWT exp claim when expiresAt is absent", () => {
    const now = Date.now();
    const exp = Math.floor(now / 1000) + 900;
    setTenantSession({ accessToken: jwt({ sub: "u1", exp }), user: { id: "u1", email: "a@b.c" } });
    const ms = msUntilProactiveRefresh("tenant", now);
    expect(ms).not.toBeNull();
    // 900s life - 60s lead = ~840s (whole-second exp truncation aside).
    expect(ms!).toBeGreaterThan(830_000);
    expect(ms!).toBeLessThanOrEqual(840_000);
  });

  it("platform timing works the same way", () => {
    const now = Date.now();
    setPlatformToken(jwt({ sub: "admin", exp: Math.floor(now / 1000) + 600 }));
    const ms = msUntilProactiveRefresh("platform", now);
    expect(ms!).toBeGreaterThan(530_000);
    expect(ms!).toBeLessThanOrEqual(540_000);
    expect(getPlatformToken()).not.toBeNull();
  });

  it("unknown expiry means no proactive timer", () => {
    setTenantSession({ accessToken: "not-a-jwt", user: { id: "u1", email: "a@b.c" } });
    expect(msUntilProactiveRefresh("tenant")).toBeNull();
  });
});

describe("remember-me hint storage", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  afterEach(() => {
    setTenantSession(null);
    setPlatformToken(null);
  });

  it("session-only tenant hint lives in sessionStorage only and is not promoted by refresh adoption", () => {
    setTenantSession(
      { accessToken: "tok", user: { id: "u1", email: "a@b.c" } },
      { rememberMe: false },
    );
    expect(localStorage.getItem("dk_signed_in")).toBeNull();
    expect(sessionStorage.getItem("dk_signed_in")).toBe("1");
    expect(hasSessionHint()).toBe(true);
    // Refresh adoption (no remember-me choice) must not promote it.
    setTenantSession({ accessToken: "tok2", user: { id: "u1", email: "a@b.c" } });
    expect(localStorage.getItem("dk_signed_in")).toBeNull();
    expect(sessionStorage.getItem("dk_signed_in")).toBe("1");
  });

  it("remembered platform hint is persistent; session-only is not", () => {
    setPlatformToken("ptok", { rememberMe: true });
    expect(localStorage.getItem("dk_platform_signed_in")).toBe("1");
    expect(hasPlatformSessionHint()).toBe(true);
    setPlatformToken("ptok2", { rememberMe: false });
    expect(localStorage.getItem("dk_platform_signed_in")).toBeNull();
    expect(sessionStorage.getItem("dk_platform_signed_in")).toBe("1");
    setPlatformToken(null);
    expect(hasPlatformSessionHint()).toBe(false);
  });
});

describe("cycle-2: returnTo dot segments (REV-B-06)", () => {
  it("rejects raw and encoded dot segments in both kinds", () => {
    for (const bad of [
      "/app/../platform",
      "/app/./orders",
      "/app/%2e%2e/platform",
      "/app/%2E/orders",
      "/app/.%2e/platform",
      "/app/%2e./platform",
      "/app/%252e%252e/platform",
      "/app/..%2fplatform",
      "/app/%2e%2e%2fplatform",
      "/onboarding/../app",
    ]) {
      expect(safeTenantReturnTo(bad), bad).toBe("/app");
    }
    for (const bad of ["/platform/../app", "/platform/%2e%2e/app", "/platform/./tenants"]) {
      expect(safePlatformReturnTo(bad), bad).toBe("/platform");
    }
    // Legitimate dotted names are not dot segments.
    expect(safeTenantReturnTo("/app/orders/1.5")).toBe("/app/orders/1.5");
    expect(safeTenantReturnTo("/app/menu/items/...special")).toBe("/app/menu/items/...special");
  });
});

describe("cycle-2: storage fallback + hint appearance (REV-B-04/07)", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  afterEach(() => {
    setTenantSession(null);
    setPlatformToken(null);
  });

  it("hint removal does NOT end the session; dedicated ended key does", () => {
    setTenantSession({ accessToken: "tok", user: { id: "u1", email: "a@b.c" } }, { rememberMe: true });
    window.dispatchEvent(
      new StorageEvent("storage", { key: "dk_signed_in", oldValue: "1", newValue: null }),
    );
    expect(getTenantSession()?.accessToken).toBe("tok");
    window.dispatchEvent(
      new StorageEvent("storage", { key: "dk_session_ended", oldValue: null, newValue: "123-abc" }),
    );
    expect(getTenantSession()).toBeNull();
    expect(hasSessionHint()).toBe(false);
  });

  it("ended key is written only on session end, with a fresh nonce each time", () => {
    setTenantSession({ accessToken: "tok", user: { id: "u1", email: "a@b.c" } }, { rememberMe: false });
    expect(localStorage.getItem("dk_session_ended")).toBeNull();
    setTenantSession(null);
    expect(localStorage.getItem("dk_session_ended")).toBeNull();
    endTenantSession();
    const first = localStorage.getItem("dk_session_ended");
    expect(first).toBeTruthy();
    endTenantSession();
    const second = localStorage.getItem("dk_session_ended");
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
    endPlatformSession();
    expect(localStorage.getItem("dk_platform_session_ended")).toBeTruthy();
  });

  it("persistent hint appearance resets the explicitly-ended gate", () => {
    endTenantSession();
    expect(wasSessionExplicitlyEnded("tenant")).toBe(true);
    window.dispatchEvent(
      new StorageEvent("storage", { key: "dk_signed_in", oldValue: null, newValue: "1" }),
    );
    expect(wasSessionExplicitlyEnded("tenant")).toBe(false);
  });

  it("unknown remember-me creates no hint where none exists (REV-B-05)", () => {
    setTenantSession({ accessToken: "tok", user: { id: "u1", email: "a@b.c" } });
    expect(localStorage.getItem("dk_signed_in")).toBeNull();
    expect(sessionStorage.getItem("dk_signed_in")).toBeNull();
    setPlatformToken("ptok");
    expect(localStorage.getItem("dk_platform_signed_in")).toBeNull();
    expect(sessionStorage.getItem("dk_platform_signed_in")).toBeNull();
  });
});
