import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Auth client contract (AUTH-FE-01..07, AUTH-BE-01 FE half): 401 ->
 * refresh -> retry once for tenant AND platform, single-flight,
 * 409-concurrent retry, transient retention, probe gating/backoff,
 * logout generation + pending-logout, Web Locks, BroadcastChannel,
 * and downloads through the same path. Fixture codes are the real
 * backend vocabulary: a resource 401 is auth.not_authenticated, a
 * refresh refusal is auth.invalid_refresh_token (the client branches
 * on status, never on these strings). Each test gets fresh modules
 * so once-per-load probe/generation state cannot leak between tests.
 */

type Client = typeof import("./client");
type Session = typeof import("../auth/session");
type Branch = typeof import("../branch/branchState");

let client: Client;
let session: Session;
let branch: Branch;

const user = { id: "u1", email: "owner@example.com" };

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
function problem(status: number, code: string): Response {
  return jsonResponse(status, { status, code, title: code, detail: code });
}
function refreshOk(token = "fresh-token", extra: Record<string, unknown> = {}): Response {
  return jsonResponse(200, {
    accessToken: token,
    accessTokenExpiresAt: new Date(Date.now() + 900_000).toISOString(),
    user,
    ...extra,
  });
}

type FetchHandler = (url: string, init: RequestInit) => Promise<Response> | Response;
let fetchMock: ReturnType<typeof vi.fn>;

function stubFetch(handler: FetchHandler): void {
  fetchMock = vi.fn(async (input: unknown, init: RequestInit = {}) =>
    handler(String(input), init),
  );
  vi.stubGlobal("fetch", fetchMock);
}
async function blobText(blob: Blob): Promise<string> {
  // Cross-realm: in tests the download Blob comes from Node's fetch
  // Response (undici realm), while FileReader is jsdom's and rejects a
  // Blob it did not create ("parameter 1 is not of type 'Blob'"). In a
  // real browser both are same-realm. Blob.text() is the standard
  // same-object read and works in both realms; the FileReader fallback
  // re-wraps the bytes in this realm's Blob first.
  if (typeof blob.text === "function") return blob.text();
  // jsdom's Blob has neither text() nor arrayBuffer(), but it is the
  // same realm FileReader expects, so it can be read directly.
  const foreign = blob as unknown as {
    arrayBuffer: () => Promise<ArrayBuffer>;
    type: string;
  };
  const sameRealm =
    blob instanceof Blob
      ? blob
      : new Blob([await foreign.arrayBuffer()], { type: foreign.type });
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(sameRealm);
  });
}
function callsTo(path: string): [string, RequestInit][] {
  return (fetchMock.mock.calls as [string, RequestInit][]).filter(([url]) =>
    url.includes(path),
  );
}

beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  sessionStorage.clear();
  client = await import("./client");
  session = await import("../auth/session");
  branch = await import("../branch/branchState");
  branch.setSelectedBranchId(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("401 -> refresh -> retry once", () => {
  it("tenant: refreshes and retries with the fresh token", async () => {
    session.setTenantSession({ accessToken: "stale", user });
    let apiCalls = 0;
    stubFetch((url) => {
      if (url.includes("/identity/auth/refresh")) return refreshOk();
      apiCalls += 1;
      return apiCalls === 1 ? problem(401, "auth.not_authenticated") : jsonResponse(200, { ok: true });
    });
    await expect(client.apiRequest("/orders")).resolves.toEqual({ ok: true });
    expect(callsTo("/identity/auth/refresh")).toHaveLength(1);
    const retryInit = callsTo("/orders")[1]?.[1];
    expect(new Headers(retryInit?.headers).get("Authorization")).toBe("Bearer fresh-token");
    expect(session.getTenantSession()?.accessToken).toBe("fresh-token");
    // X-App-Release rides every call, refresh included.
    const { APP_RELEASE } = await import("../buildInfo");
    expect(new Headers(retryInit?.headers).get("X-App-Release")).toBe(APP_RELEASE);
    const refreshInit = callsTo("/identity/auth/refresh")[0]?.[1];
    expect(
      (refreshInit?.headers as Record<string, string>)["X-App-Release"],
    ).toBe(APP_RELEASE);
  });

  it("retries only once: a second 401 surfaces", async () => {
    session.setTenantSession({ accessToken: "stale", user });
    stubFetch((url) =>
      url.includes("/identity/auth/refresh") ? refreshOk() : problem(401, "auth.not_authenticated"),
    );
    await expect(client.apiRequest("/orders")).rejects.toMatchObject({ status: 401 });
    expect(callsTo("/orders")).toHaveLength(2);
    expect(callsTo("/identity/auth/refresh")).toHaveLength(1);
  });

  it("403 never triggers refresh", async () => {
    session.setTenantSession({ accessToken: "tok", user });
    stubFetch(() => problem(403, "forbidden"));
    await expect(client.apiRequest("/orders")).rejects.toMatchObject({ status: 403 });
    expect(callsTo("/identity/auth/refresh")).toHaveLength(0);
    expect(session.getTenantSession()?.accessToken).toBe("tok");
  });

  it("platform: 401 refreshes via POST /platform/auth/refresh (cookie-only) and retries", async () => {
    session.setPlatformToken("stale-platform", { rememberMe: true });
    let apiCalls = 0;
    stubFetch((url) => {
      if (url.includes("/platform/auth/refresh"))
        return jsonResponse(200, {
          accessToken: "fresh-platform",
          expiresAt: new Date(Date.now() + 900_000).toISOString(),
        });
      apiCalls += 1;
      return apiCalls === 1 ? problem(401, "auth.not_authenticated") : jsonResponse(200, { ok: true });
    });
    await expect(
      client.apiRequest("/platform/tenants", { auth: "platform" }),
    ).resolves.toEqual({ ok: true });
    const refreshInit = callsTo("/platform/auth/refresh")[0]?.[1];
    expect(refreshInit?.method).toBe("POST");
    expect(refreshInit?.credentials).toBe("include");
    expect(refreshInit?.body).toBeUndefined();
    expect((refreshInit?.headers as Record<string, string>)["X-Requested-With"]).toBe(
      "XMLHttpRequest",
    );
    const retryInit = callsTo("/platform/tenants")[1]?.[1];
    expect(new Headers(retryInit?.headers).get("Authorization")).toBe("Bearer fresh-platform");
    expect(session.getPlatformToken()).toBe("fresh-platform");
    // Remembered hint survives the refresh adoption.
    expect(localStorage.getItem("dk_platform_signed_in")).toBe("1");
  });

  it("platform refresh refusal ends the session and clears the hint", async () => {
    session.setPlatformToken("stale-platform", { rememberMe: true });
    stubFetch((url) =>
      url.includes("/platform/auth/refresh")
        ? problem(401, "auth.invalid_refresh_token")
        : problem(401, "auth.not_authenticated"),
    );
    await expect(
      client.apiRequest("/platform/tenants", { auth: "platform" }),
    ).rejects.toMatchObject({ status: 401 });
    expect(session.getPlatformToken()).toBeNull();
    expect(session.hasPlatformSessionHint()).toBe(false);
  });

  it("credential endpoints never refresh-retry (bad password is the answer)", async () => {
    stubFetch(() => problem(401, "auth.invalid_credentials"));
    await expect(
      client.apiRequest("/platform/auth/login", {
        auth: "platform",
        body: { email: "a@b.c", password: "wrong-password", rememberMe: true },
      }),
    ).rejects.toMatchObject({ status: 401 });
    expect(callsTo("/platform/auth/refresh")).toHaveLength(0);
    expect(callsTo("/platform/auth/login")).toHaveLength(1);
  });

  it("concurrent 401s share one refresh (single-flight)", async () => {
    session.setTenantSession({ accessToken: "stale", user });
    let releaseRefresh!: () => void;
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    const seenAuth: string[] = [];
    stubFetch(async (url, init) => {
      if (url.includes("/identity/auth/refresh")) {
        await refreshGate;
        return refreshOk();
      }
      const auth = new Headers(init.headers).get("Authorization") ?? "";
      seenAuth.push(auth);
      return auth === "Bearer fresh-token"
        ? jsonResponse(200, { ok: true })
        : problem(401, "auth.not_authenticated");
    });
    const a = client.apiRequest("/orders");
    const b = client.apiRequest("/catalog/products");
    // Let both 401s land and join the single refresh.
    await vi.waitFor(() => expect(callsTo("/identity/auth/refresh")).toHaveLength(1));
    releaseRefresh();
    await expect(a).resolves.toEqual({ ok: true });
    await expect(b).resolves.toEqual({ ok: true });
    expect(callsTo("/identity/auth/refresh")).toHaveLength(1);
  });
});

describe("409 concurrent rotation + transient retention", () => {
  it("409 auth.refresh_concurrent waits, retries refresh once, keeps the session", async () => {
    session.setTenantSession({ accessToken: "stale", user }, { rememberMe: true });
    let refreshCalls = 0;
    stubFetch((url) => {
      if (url.includes("/identity/auth/refresh")) {
        refreshCalls += 1;
        return refreshCalls === 1
          ? problem(409, "auth.refresh_concurrent")
          : refreshOk("rotated-token");
      }
      return problem(401, "auth.not_authenticated");
    });
    await expect(client.refreshSession("tenant")).resolves.toBe("ok");
    expect(refreshCalls).toBe(2);
    expect(session.getTenantSession()?.accessToken).toBe("rotated-token");
    expect(session.hasSessionHint()).toBe(true);
  });

  it("a second 409 is transient: session and hint retained, never cleared", async () => {
    session.setTenantSession({ accessToken: "stale", user }, { rememberMe: true });
    stubFetch(() => problem(409, "auth.refresh_concurrent"));
    await expect(client.refreshSession("tenant")).resolves.toBe("transient");
    expect(callsTo("/identity/auth/refresh")).toHaveLength(2);
    expect(session.getTenantSession()?.accessToken).toBe("stale");
    expect(session.hasSessionHint()).toBe(true);
  });

  it.each([429, 500, 503])("refresh %s retains session and hint", async (status) => {
    session.setTenantSession({ accessToken: "stale", user }, { rememberMe: true });
    stubFetch(() => problem(status, "server.busy"));
    await expect(client.refreshSession("tenant")).resolves.toBe("transient");
    expect(session.getTenantSession()?.accessToken).toBe("stale");
    expect(session.hasSessionHint()).toBe(true);
  });

  it("network failure on refresh retains the session", async () => {
    session.setTenantSession({ accessToken: "stale", user });
    stubFetch(() => {
      throw new TypeError("fetch failed");
    });
    await expect(client.refreshSession("tenant")).resolves.toBe("transient");
    expect(session.getTenantSession()?.accessToken).toBe("stale");
  });

  it("refresh without a user preserves mustChangePassword", async () => {
    session.setTenantSession({
      accessToken: "stale",
      user: { ...user, mustChangePassword: true },
    });
    stubFetch(() =>
      jsonResponse(200, {
        accessToken: "fresh-token",
        accessTokenExpiresAt: new Date(Date.now() + 900_000).toISOString(),
      }),
    );
    await expect(client.refreshSession("tenant")).resolves.toBe("ok");
    expect(session.getTenantSession()?.user.mustChangePassword).toBe(true);
  });

  it("boot refresh without a user reads /me instead of fabricating identity", async () => {
    stubFetch((url) => {
      if (url.includes("/identity/auth/refresh"))
        return jsonResponse(200, { accessToken: "fresh-token" });
      if (url.includes("/identity/auth/me")) return jsonResponse(200, user);
      return problem(404, "not_found");
    });
    await expect(client.refreshSession("tenant")).resolves.toBe("ok");
    expect(session.getTenantSession()?.user).toEqual(user);
  });
});

describe("probe (boot / login mount / guard miss)", () => {
  it("probes once per load after a definitive refusal", async () => {
    stubFetch(() => problem(401, "auth.invalid_refresh_token"));
    await expect(client.probeTenantSession()).resolves.toBe("rejected");
    await expect(client.probeTenantSession()).resolves.toBe("rejected");
    expect(callsTo("/identity/auth/refresh")).toHaveLength(1);
  });

  it("transient boot failure retries with backoff before signed-out", async () => {
    let refreshCalls = 0;
    stubFetch(() => {
      refreshCalls += 1;
      return refreshCalls === 1 ? problem(503, "server.busy") : refreshOk();
    });
    await expect(client.probeTenantSession()).resolves.toBe("ok");
    expect(refreshCalls).toBe(2);
    expect(session.getTenantSession()?.accessToken).toBe("fresh-token");
  });

  it("does not probe after a deliberate sign-out in this load", async () => {
    session.setTenantSession({ accessToken: "tok", user });
    session.endTenantSession();
    stubFetch(() => refreshOk());
    await expect(client.probeTenantSession()).resolves.toBe("rejected");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("logout generation + pending logout", () => {
  it("an in-flight refresh cannot resurrect a logged-out session", async () => {
    session.setTenantSession({ accessToken: "tok", user });
    let releaseRefresh!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    stubFetch(async (url) => {
      if (url.includes("/identity/auth/refresh")) {
        await gate;
        return refreshOk("zombie-token");
      }
      if (url.includes("/identity/auth/logout")) return jsonResponse(200, {});
      return problem(404, "not_found");
    });
    const refreshing = client.refreshSession("tenant");
    const loggingOut = client.logoutSession("tenant");
    releaseRefresh();
    await expect(refreshing).resolves.toBe("rejected");
    await expect(loggingOut).resolves.toBe(true);
    expect(session.getTenantSession()).toBeNull();
    expect(session.hasSessionHint()).toBe(false);
    expect(session.hasPendingLogout("tenant")).toBe(false);
  });

  it("failed server logout: retried, surfaced false, marker set; probe retries logout not refresh", async () => {
    session.setTenantSession({ accessToken: "tok", user });
    let logoutCalls = 0;
    stubFetch((url) => {
      if (url.includes("/identity/auth/logout")) {
        logoutCalls += 1;
        return logoutCalls <= 2 ? problem(500, "server.error") : jsonResponse(200, {});
      }
      return refreshOk("zombie-token");
    });
    await expect(client.logoutSession("tenant")).resolves.toBe(false);
    expect(logoutCalls).toBe(2); // one retry
    expect(session.getTenantSession()).toBeNull();
    expect(session.hasPendingLogout("tenant")).toBe(true);
    // Next-load probe (same module here): must retry the LOGOUT and
    // never refresh the still-live cookie back into a session.
    await expect(client.probeTenantSession()).resolves.toBe("rejected");
    expect(logoutCalls).toBe(3);
    expect(callsTo("/identity/auth/refresh")).toHaveLength(0);
    expect(session.hasPendingLogout("tenant")).toBe(false);
    expect(session.getTenantSession()).toBeNull();
  });
});

describe("multi-tab", () => {
  it("refresh runs under a Web Lock when available", async () => {
    const lockNames: string[] = [];
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: {
        request: async (name: string, fn: () => Promise<unknown>) => {
          lockNames.push(name);
          return fn();
        },
      },
    });
    try {
      stubFetch(() => refreshOk());
      await expect(client.refreshSession("tenant")).resolves.toBe("ok");
      expect(lockNames).toEqual(["dk-session-tenant"]);
    } finally {
      Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
    }
  });

  it("BroadcastChannel session-ended signs this tab out and drops the hint", async () => {
    session.setTenantSession({ accessToken: "tok", user }, { rememberMe: true });
    expect(session.hasSessionHint()).toBe(true);
    const otherTab = new BroadcastChannel("dk-session");
    otherTab.postMessage({ type: "dk-session-ended", kind: "tenant" });
    await vi.waitFor(() => expect(session.getTenantSession()).toBeNull());
    expect(session.hasSessionHint()).toBe(false);
    otherTab.close();
  });
});

describe("apiDownload", () => {
  it("401 -> refresh -> retry with correct CSRF + branch headers", async () => {
    session.setTenantSession({ accessToken: "stale", user });
    branch.setSelectedBranchId("b1");
    let downloads = 0;
    stubFetch((url) => {
      if (url.includes("/identity/auth/refresh")) return refreshOk();
      downloads += 1;
      return downloads === 1
        ? problem(401, "auth.not_authenticated")
        : new Response("a,b\n1,2", { status: 200, headers: { "Content-Type": "text/csv" } });
    });
    const blob = await client.apiDownload("/orders/export.csv");
    await expect(blobText(blob)).resolves.toContain("a,b");
    const retryInit = callsTo("/orders/export.csv")[1]?.[1];
    const headers = new Headers(retryInit?.headers);
    expect(headers.get("X-Requested-With")).toBe("XMLHttpRequest");
    expect(headers.get("X-Branch-Id")).toBe("b1");
    expect(headers.get("Authorization")).toBe("Bearer fresh-token");
  });

  it("platform download refreshes on 401 too", async () => {
    session.setPlatformToken("stale-platform");
    let downloads = 0;
    stubFetch((url) => {
      if (url.includes("/platform/auth/refresh"))
        return jsonResponse(200, { accessToken: "fresh-platform" });
      downloads += 1;
      return downloads === 1
        ? problem(401, "auth.not_authenticated")
        : new Response("pdf", { status: 200 });
    });
    const blob = await client.apiDownload("/platform/report", "platform");
    await expect(blobText(blob)).resolves.toBe("pdf");
    expect(callsTo("/platform/auth/refresh")).toHaveLength(1);
  });
});

describe("cycle-2 review fixes (REV-B-01..07, REV-C-06)", () => {
  const userB = { id: "u2", email: "second@example.com" };

  function gatedRefresh() {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { gate, release };
  }

  it("REV-B-01 tenant: gated refresh cannot overwrite credential login as user B", async () => {
    const authApi = await import("../../features/auth/api");
    session.setTenantSession({ accessToken: "a-stale", user }, { rememberMe: true });
    const { gate, release } = gatedRefresh();
    stubFetch(async (url) => {
      if (url.includes("/identity/auth/refresh")) {
        await gate;
        return refreshOk("a-zombie-token");
      }
      if (url.includes("/identity/auth/login"))
        return jsonResponse(200, { accessToken: "b-token", user: userB });
      return problem(404, "not_found");
    });
    const refreshing = client.refreshSession("tenant");
    await vi.waitFor(() => expect(callsTo("/identity/auth/refresh")).toHaveLength(1));
    await authApi.login("second@example.com", "correct-horse-10", undefined, true);
    expect(session.getTenantSession()?.user.id).toBe("u2");
    release();
    await expect(refreshing).resolves.toBe("ok"); // live session B: retry-safe
    expect(session.getTenantSession()?.accessToken).toBe("b-token");
    expect(session.getTenantSession()?.user.id).toBe("u2");
  });

  it("REV-B-01 platform: gated refresh cannot overwrite credential login (MFA confirm adoption)", async () => {
    const platformApi = await import("../../features/platform/api");
    session.setPlatformToken("a-platform", { rememberMe: true });
    const { gate, release } = gatedRefresh();
    stubFetch(async (url) => {
      if (url.includes("/platform/auth/refresh")) {
        await gate;
        return jsonResponse(200, { accessToken: "a-zombie-platform" });
      }
      return problem(404, "not_found");
    });
    const refreshing = client.refreshSession("platform");
    await vi.waitFor(() => expect(callsTo("/platform/auth/refresh")).toHaveLength(1));
    expect(platformApi.adoptPlatformSession({ accessToken: "b-platform" }, true)).toBe(true);
    release();
    await expect(refreshing).resolves.toBe("ok");
    expect(session.getPlatformToken()).toBe("b-platform");
  });

  it("REV-B-01: refresh and switch adoption do NOT bump the generation", async () => {
    const authApi = await import("../../features/auth/api");
    session.setTenantSession({ accessToken: "tok", user }, { rememberMe: true });
    const before = session.getSessionGeneration("tenant");
    stubFetch((url) => {
      if (url.includes("/identity/auth/refresh")) return refreshOk();
      if (url.includes("/identity/auth/switch-tenant"))
        return jsonResponse(200, { accessToken: "scoped-token" });
      return problem(404, "not_found");
    });
    await expect(client.refreshSession("tenant")).resolves.toBe("ok");
    expect(session.getSessionGeneration("tenant")).toBe(before);
    await authApi.switchTenant("t1");
    expect(session.getSessionGeneration("tenant")).toBe(before);
    expect(session.getTenantSession()?.accessToken).toBe("scoped-token");
  });

  /** AbortSignal.timeout driven by fake timers so the 10s bound is
   *  testable; records the requested bound. */
  function fakeTimeoutSignal(): { requested: number[]; restore: () => void } {
    const requested: number[] = [];
    const original = AbortSignal.timeout;
    (AbortSignal as { timeout: (ms: number) => AbortSignal }).timeout = (ms: number) => {
      requested.push(ms);
      const controller = new AbortController();
      setTimeout(
        () => controller.abort(new DOMException("timed out", "TimeoutError")),
        ms,
      );
      return controller.signal;
    };
    return {
      requested,
      restore: () => {
        (AbortSignal as { timeout: typeof original }).timeout = original;
      },
    };
  }
  function neverResolving(init: RequestInit): Promise<Response> {
    return new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener("abort", () =>
        reject(new DOMException("aborted", "AbortError")),
      );
    });
  }

  it("REV-B-02: never-resolving refresh times out at 10s as transient, session kept", async () => {
    vi.useFakeTimers();
    const fake = fakeTimeoutSignal();
    try {
      session.setTenantSession({ accessToken: "stale", user }, { rememberMe: true });
      stubFetch((_url, init) => neverResolving(init));
      const refreshing = client.refreshSession("tenant");
      await vi.advanceTimersByTimeAsync(10_000);
      await expect(refreshing).resolves.toBe("transient");
      expect(fake.requested).toEqual([10_000]);
      expect(session.getTenantSession()?.accessToken).toBe("stale");
      expect(session.hasSessionHint()).toBe(true);
    } finally {
      fake.restore();
    }
  });

  it("REV-B-02: logout ends locally at once; hung server call times out, marker stays", async () => {
    vi.useFakeTimers();
    const fake = fakeTimeoutSignal();
    try {
      session.setTenantSession({ accessToken: "tok", user }, { rememberMe: true });
      stubFetch((_url, init) => neverResolving(init));
      const loggingOut = client.logoutSession("tenant");
      // Local end is not held hostage by the hung fetch.
      expect(session.getTenantSession()).toBeNull();
      expect(session.hasPendingLogout("tenant")).toBe(true);
      await vi.advanceTimersByTimeAsync(10_000 + 500 + 10_000);
      await expect(loggingOut).resolves.toBe(false);
      expect(fake.requested).toEqual([10_000, 10_000]);
      expect(session.hasPendingLogout("tenant")).toBe(true);
    } finally {
      fake.restore();
    }
  });

  it("REV-B-02: pending-logout retry times out as transient, marker preserved", async () => {
    vi.useFakeTimers();
    const fake = fakeTimeoutSignal();
    try {
      session.setPendingLogout("platform", true);
      stubFetch((_url, init) => neverResolving(init));
      const probing = client.probePlatformSession({ backoff: false });
      await vi.advanceTimersByTimeAsync(10_000);
      await expect(probing).resolves.toBe("transient");
      expect(fake.requested).toEqual([10_000]);
      expect(session.hasPendingLogout("platform")).toBe(true);
      expect(session.getPlatformToken()).toBeNull();
    } finally {
      fake.restore();
    }
  });

  it("REV-B-03 no Web Locks: refresh during/after failed logout cannot resurrect or clear the marker", async () => {
    Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
    session.setTenantSession({ accessToken: "tok", user }, { rememberMe: true });
    const { gate, release } = gatedRefresh();
    let logoutCalls = 0;
    stubFetch(async (url) => {
      if (url.includes("/identity/auth/logout")) {
        logoutCalls += 1;
        if (logoutCalls === 1) await gate;
        return problem(500, "server.error");
      }
      if (url.includes("/identity/auth/refresh")) return refreshOk("zombie-token");
      return problem(404, "not_found");
    });
    const loggingOut = client.logoutSession("tenant");
    expect(session.getTenantSession()).toBeNull();
    // Refresh starting mid-logout: refused without spending the cookie.
    await expect(client.refreshSession("tenant")).resolves.toBe("rejected");
    expect(callsTo("/identity/auth/refresh")).toHaveLength(0);
    release();
    await expect(loggingOut).resolves.toBe(false);
    expect(session.hasPendingLogout("tenant")).toBe(true);
    // Refresh after the failed logout: still refused, marker intact.
    await expect(client.refreshSession("tenant")).resolves.toBe("rejected");
    expect(callsTo("/identity/auth/refresh")).toHaveLength(0);
    expect(session.hasPendingLogout("tenant")).toBe(true);
    expect(session.getTenantSession()).toBeNull();
  });

  it("REV-B-03/05: refresh adoption neither clears a marker it did not create nor invents a hint", async () => {
    // Boot refresh with no hint anywhere: no persistent hint invented.
    stubFetch(() => refreshOk());
    await expect(client.refreshSession("tenant")).resolves.toBe("ok");
    expect(localStorage.getItem("dk_signed_in")).toBeNull();
    expect(sessionStorage.getItem("dk_signed_in")).toBeNull();
    // Non-credential adoption leaves a pending-logout marker alone;
    // only credential sign-in clears it.
    session.setPendingLogout("tenant", true);
    session.setTenantSession({ accessToken: "tok2", user });
    expect(session.hasPendingLogout("tenant")).toBe(true);
    session.setTenantSession(
      { accessToken: "tok3", user },
      { rememberMe: true, credentialSignIn: true },
    );
    expect(session.hasPendingLogout("tenant")).toBe(false);
  });

  it("REV-B-07: session-started broadcast resets the definitive probe gate", async () => {
    let refreshCalls = 0;
    stubFetch(() => {
      refreshCalls += 1;
      return refreshCalls === 1
        ? problem(401, "auth.invalid_refresh_token")
        : refreshOk();
    });
    await expect(client.probeTenantSession()).resolves.toBe("rejected");
    await expect(client.probeTenantSession()).resolves.toBe("rejected");
    expect(refreshCalls).toBe(1);
    const otherTab = new BroadcastChannel("dk-session");
    otherTab.postMessage({ type: "dk-session-started", kind: "tenant" });
    // Let the broadcast land, then the probe may run again.
    await vi.waitFor(async () => {
      await expect(client.probeTenantSession()).resolves.toBe("ok");
    });
    expect(refreshCalls).toBe(2);
    otherTab.close();
  });

  it("REV-C-06: platform refresh auth.must_change_password ends session and flags routing", async () => {
    session.setPlatformToken("stale-platform", { rememberMe: true });
    stubFetch(() => problem(403, "auth.must_change_password"));
    await expect(client.refreshSession("platform")).resolves.toBe("rejected");
    expect(session.getPlatformToken()).toBeNull();
    expect(session.getPlatformMustChangePassword()).toBe(true);
  });

  it("REV-C-06: platform refresh success payload flagging mustChangePassword adopts nothing", async () => {
    stubFetch(() =>
      jsonResponse(200, { accessToken: "unusable", mustChangePassword: true }),
    );
    await expect(client.refreshSession("platform")).resolves.toBe("rejected");
    expect(session.getPlatformToken()).toBeNull();
    expect(session.getPlatformMustChangePassword()).toBe(true);
  });
});

describe("cycle-2 recheck residuals (N-01, REV-B-04, O-01)", () => {
  it("N-01: successful changePassword clears the platform must-change flag; failure keeps it", async () => {
    const authApi = await import("../../features/auth/api");
    session.setTenantSession({
      accessToken: "tok",
      user: { ...user, mustChangePassword: true },
    });
    session.setPlatformMustChangePassword(true);
    let fail = false;
    stubFetch((url) => {
      if (url.includes("/identity/auth/change-password"))
        return fail
          ? problem(400, "auth.invalid_credentials")
          : jsonResponse(200, {});
      return problem(404, "not_found");
    });
    fail = true;
    await expect(authApi.changePassword("one-time-pw", "brand-new-pw-10")).rejects.toMatchObject({
      status: 400,
    });
    expect(session.getPlatformMustChangePassword()).toBe(true);
    fail = false;
    await authApi.changePassword("one-time-pw", "brand-new-pw-10");
    expect(session.getPlatformMustChangePassword()).toBe(false);
  });

  it("N-01: tenant credential sign-in with mustChangePassword falsy clears the flag; must-change sign-in and switch do not", async () => {
    const authApi = await import("../../features/auth/api");
    let mustChange = false;
    stubFetch((url) => {
      if (url.includes("/identity/auth/login"))
        return jsonResponse(200, {
          accessToken: "login-token",
          user: { ...user, mustChangePassword: mustChange },
        });
      if (url.includes("/identity/auth/switch-tenant"))
        return jsonResponse(200, { accessToken: "scoped-token" });
      return problem(404, "not_found");
    });
    session.setPlatformMustChangePassword(true);
    await authApi.login("owner@example.com", "correct-horse-10", undefined, true);
    expect(session.getPlatformMustChangePassword()).toBe(false);
    // Switch-tenant adoption is not a credential sign-in: no clear.
    session.setPlatformMustChangePassword(true);
    await authApi.switchTenant("t1");
    expect(session.getPlatformMustChangePassword()).toBe(true);
    // A must-change credential sign-in keeps the flag (recovery pending).
    mustChange = true;
    await authApi.login("owner@example.com", "one-time-pw", undefined, true);
    expect(session.getPlatformMustChangePassword()).toBe(true);
    expect(session.getTenantSession()?.user.mustChangePassword).toBe(true);
  });

  it("REV-B-04: storage fallback registers and works when BroadcastChannel is undefined", async () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    vi.resetModules();
    try {
      const fresh = await import("../auth/session");
      fresh.setTenantSession(
        { accessToken: "tok", user },
        { rememberMe: true },
      );
      expect(fresh.hasSessionHint()).toBe(true);
      const generationBeforeEnd = fresh.getSessionGeneration("tenant");
      // Another tab ends the session: only the storage fallback can
      // deliver this where BroadcastChannel does not exist.
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "dk_session_ended",
          oldValue: null,
          newValue: "123-abc",
        }),
      );
      expect(fresh.getTenantSession()).toBeNull();
      expect(fresh.hasSessionHint()).toBe(false);
      expect(fresh.wasSessionExplicitlyEnded("tenant")).toBe(true);
      // Another tab signs in remembered: hint appearance resets the
      // explicitly-ended gate and bumps the generation (O-01).
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "dk_signed_in",
          oldValue: null,
          newValue: "1",
        }),
      );
      expect(fresh.wasSessionExplicitlyEnded("tenant")).toBe(false);
      expect(fresh.getSessionGeneration("tenant")).toBeGreaterThan(generationBeforeEnd);
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });

  it("O-01: remote session-start bumps the generation and logout attempt 2 does not send", async () => {
    session.setTenantSession({ accessToken: "tok", user }, { rememberMe: true });
    stubFetch((url) =>
      url.includes("/identity/auth/logout")
        ? problem(500, "server.error")
        : problem(404, "not_found"),
    );
    const loggingOut = client.logoutSession("tenant");
    // Attempt 1 has been sent (and will answer transient 500); the
    // logout is now in its retry sleep.
    await vi.waitFor(() => expect(callsTo("/identity/auth/logout")).toHaveLength(1));
    const generationAfterLocalEnd = session.getSessionGeneration("tenant");
    // Another tab signs in: it clears the shared pending-logout
    // marker (shared localStorage) and broadcasts session-started.
    localStorage.removeItem("dk_logout_pending");
    const otherTab = new BroadcastChannel("dk-session");
    otherTab.postMessage({ type: "dk-session-started", kind: "tenant" });
    await vi.waitFor(() =>
      expect(session.getSessionGeneration("tenant")).toBeGreaterThan(generationAfterLocalEnd),
    );
    // Attempt 2 must check the generation and NOT send: the cookie
    // belongs to the new session now. Not server-confirmed => false.
    await expect(loggingOut).resolves.toBe(false);
    expect(callsTo("/identity/auth/logout")).toHaveLength(1);
    expect(session.hasPendingLogout("tenant")).toBe(false);
    otherTab.close();
  });
});

describe("request timeout (redesign 2026-12-14)", () => {
  /** AbortSignal.timeout driven by fake timers; records requested bounds. */
  function fakeTimeoutSignal(): { requested: number[]; restore: () => void } {
    const requested: number[] = [];
    const original = AbortSignal.timeout;
    (AbortSignal as { timeout: (ms: number) => AbortSignal }).timeout = (ms: number) => {
      requested.push(ms);
      const controller = new AbortController();
      setTimeout(() => controller.abort(new DOMException("timed out", "TimeoutError")), ms);
      return controller.signal;
    };
    return {
      requested,
      restore: () => {
        (AbortSignal as { timeout: typeof original }).timeout = original;
      },
    };
  }
  function neverResolving(init: RequestInit): Promise<Response> {
    return new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener("abort", () =>
        reject(new DOMException("aborted", "TimeoutError")),
      );
    });
  }

  it("ordinary request times out at 30s with the honest network.timeout kind", async () => {
    vi.useFakeTimers();
    const fake = fakeTimeoutSignal();
    try {
      session.setTenantSession({ accessToken: "tok", user });
      stubFetch((_url, init) => neverResolving(init));
      const pending = client.apiRequest("/orders");
      const assertion = expect(pending).rejects.toMatchObject({
        status: 0,
        code: "network.timeout",
      });
      await vi.advanceTimersByTimeAsync(30_000);
      await assertion;
      expect(fake.requested).toEqual([30_000]);
      // A timeout says nothing about the session: it is kept.
      expect(session.getTenantSession()?.accessToken).toBe("tok");
    } finally {
      fake.restore();
    }
  });

  it("FormData uploads get the longer bound; timeoutMs null disables it", async () => {
    const fake = fakeTimeoutSignal();
    try {
      stubFetch(() => jsonResponse(200, { ok: true }));
      const form = new FormData();
      form.append("file", new Blob(["x"]), "x.png");
      await client.apiRequest("/media/upload", { body: form });
      expect(fake.requested).toEqual([120_000]);
      await client.apiRequest("/orders", { timeoutMs: null });
      expect(fake.requested).toEqual([120_000]); // no second timeout signal
      const init = callsTo("/orders")[0]?.[1];
      expect(init?.signal).toBeUndefined();
    } finally {
      fake.restore();
    }
  });

  it("download times out with network.timeout, not a bare network failure", async () => {
    vi.useFakeTimers();
    const fake = fakeTimeoutSignal();
    try {
      stubFetch((_url, init) => neverResolving(init));
      const pending = client.apiDownload("/orders/export.csv");
      const assertion = expect(pending).rejects.toMatchObject({ code: "network.timeout" });
      await vi.advanceTimersByTimeAsync(120_000);
      await assertion;
      expect(fake.requested).toEqual([120_000]);
    } finally {
      fake.restore();
    }
  });

  it("a plain network failure is still network.*, never network.timeout", async () => {
    stubFetch(() => {
      throw new TypeError("fetch failed");
    });
    await expect(client.apiRequest("/orders", { auth: "none" })).rejects.toMatchObject({
      status: 0,
      code: expect.stringMatching(/^network\.(offline|server_unreachable)$/),
    });
  });
});

describe("Q-17 (L12-04): empty/null success is a plain retryable error", () => {
  it("JSON null success rejects unless allowNull", async () => {
    stubFetch(() => new Response("null", { status: 200, headers: { "Content-Type": "application/json" } }));
    await expect(client.apiRequest("/orders")).rejects.toMatchObject({
      code: "server.empty_response",
    });
    await expect(
      client.apiRequest("/store/boundary", { allowNull: true }),
    ).resolves.toBeNull();
  });

  it("empty 200 body rejects unless allowNull; 204 stays undefined", async () => {
    stubFetch(() => new Response("", { status: 200 }));
    await expect(client.apiRequest("/orders")).rejects.toMatchObject({
      code: "server.empty_response",
    });
    stubFetch(() => new Response(null, { status: 204 }));
    await expect(client.apiRequest("/orders/1", { method: "DELETE" })).resolves.toBeUndefined();
  });
});

describe("non-JSON success is a server error, never data (H4)", () => {
  it("HTML 200 (SPA/proxy fallback) rejects instead of reading as empty data", async () => {
    stubFetch(
      () =>
        new Response("<!doctype html><html><body>app</body></html>", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        }),
    );
    await expect(client.apiRequest("/orders")).rejects.toMatchObject({
      status: 500,
      code: "server.invalid_response",
    });
  });

  it("plain-text 200 rejects by default; responseType text opts in explicitly", async () => {
    stubFetch(() => new Response("plain answer", { status: 200 }));
    await expect(client.apiRequest("/orders")).rejects.toMatchObject({
      code: "server.invalid_response",
    });
    await expect(
      client.apiRequest<string>("/orders", { responseType: "text" }),
    ).resolves.toBe("plain answer");
  });

  it("a bare JSON string still parses (MFA enrollment token shape)", async () => {
    stubFetch(() => jsonResponse(200, "token-value"));
    await expect(client.apiRequest<string>("/platform/users/u1/mfa/enrollment-token")).resolves.toBe(
      "token-value",
    );
  });
});

describe("server-down circuit breaker (owner console 2026-12-19)", () => {
  it("connection refused: 3 network failures open the circuit and refresh/probe stop fetching", async () => {
    stubFetch(() => {
      throw new TypeError("Failed to fetch");
    });
    await expect(client.refreshSession("platform")).resolves.toBe("transient");
    await expect(client.refreshSession("platform")).resolves.toBe("transient");
    expect(client.isServerDown()).toBe(false);
    await expect(client.refreshSession("platform")).resolves.toBe("transient");
    expect(client.isServerDown()).toBe(true);
    const callsWhenOpen = fetchMock.mock.calls.length;
    // Automatic traffic pauses: no more refused requests in the console.
    await expect(client.refreshSession("platform")).resolves.toBe("transient");
    await expect(client.probePlatformSession()).resolves.toBe("transient");
    await expect(client.probeTenantSession()).resolves.toBe("transient");
    expect(fetchMock.mock.calls.length).toBe(callsWhenOpen);
  });

  it("a user-initiated request still attempts while open, and any HTTP answer closes the circuit", async () => {
    let down = true;
    stubFetch(() => {
      if (down) throw new TypeError("Failed to fetch");
      return jsonResponse(200, { ok: true });
    });
    for (let i = 0; i < 3; i++) await client.refreshSession("tenant");
    expect(client.isServerDown()).toBe(true);
    down = false;
    await expect(client.apiRequest("/orders")).resolves.toEqual({ ok: true });
    expect(client.isServerDown()).toBe(false);
  });

  it("HTTP refusals never open the circuit (server is up; login 401 is an auth answer)", async () => {
    stubFetch(() => problem(401, "auth.invalid_refresh_token"));
    for (let i = 0; i < 5; i++)
      await expect(client.refreshSession("platform")).resolves.toBe("rejected");
    expect(client.isServerDown()).toBe(false);
    expect(fetchMock.mock.calls.length).toBe(5);
  });

  it("H4: bare 500 is a server error and never opens the circuit", async () => {
    stubFetch(() => new Response("Internal Server Error", { status: 500 }));
    for (let i = 0; i < 5; i++)
      await expect(client.apiRequest("/s/shop", { auth: "none" })).rejects.toMatchObject({
        status: 500,
        code: "http.500",
      });
    expect(client.isServerDown()).toBe(false);
  });

  it("H4: proxy 502/503/504 opens the circuit (fetch resolves, API never answered)", async () => {
    const statuses = [502, 503, 504];
    let i = 0;
    stubFetch(() => new Response("Bad Gateway", { status: statuses[i++] ?? 502 }));
    for (let n = 0; n < 3; n++)
      await expect(client.apiRequest("/s/shop", { auth: "none" })).rejects.toMatchObject({
        code: "network.server_unreachable",
      });
    expect(client.isServerDown()).toBe(true);
    const callsWhenOpen = fetchMock.mock.calls.length;
    await expect(client.refreshSession("tenant")).resolves.toBe("transient");
    expect(fetchMock.mock.calls.length).toBe(callsWhenOpen);
  });

  it("H4: empty/invalid 200 is a server error and never opens the circuit", async () => {
    stubFetch(() => new Response("", { status: 200 }));
    for (let i = 0; i < 3; i++)
      await expect(client.apiRequest("/orders")).rejects.toMatchObject({
        status: 500,
        code: "server.empty_response",
      });
    stubFetch(() => new Response("<html>nope</html>", { status: 200 }));
    for (let i = 0; i < 3; i++)
      await expect(client.apiRequest("/orders")).rejects.toMatchObject({
        status: 500,
        code: "server.invalid_response",
      });
    expect(client.isServerDown()).toBe(false);
  });

  it("a real backend 5xx (dotted code) never opens the circuit", async () => {
    stubFetch(() => problem(500, "orders.boom"));
    for (let i = 0; i < 5; i++)
      await expect(client.apiRequest("/orders")).rejects.toMatchObject({ code: "orders.boom" });
    expect(client.isServerDown()).toBe(false);
  });

  it("caller abort is silent and never counts toward the circuit (NET-02)", async () => {
    stubFetch((_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () =>
          reject(new DOMException("Aborted", "AbortError")),
        );
      }),
    );
    for (let i = 0; i < 3; i++) {
      const controller = new AbortController();
      const pending = client.apiRequest("/orders", { signal: controller.signal });
      controller.abort();
      await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    }
    expect(client.isServerDown()).toBe(false);
  });

  it("manual reset re-enables refresh immediately", async () => {
    stubFetch(() => {
      throw new TypeError("Failed to fetch");
    });
    for (let i = 0; i < 3; i++) await client.refreshSession("platform");
    expect(client.isServerDown()).toBe(true);
    client.resetServerDownCircuit();
    expect(client.isServerDown()).toBe(false);
    const before = fetchMock.mock.calls.length;
    await client.refreshSession("platform");
    expect(fetchMock.mock.calls.length).toBe(before + 1);
  });
});

describe("refresh refusal console noise (final auth 2026-12-23)", () => {
  it("expected-anonymous 401 probe stays silent", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    stubFetch(() => problem(401, "auth.invalid_refresh_token"));
    await expect(client.probeTenantSession()).resolves.toBe("rejected");
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("P2-1: 401 with a stale signed-in hint is silent, clears the hint, and does not loop", async () => {
    localStorage.setItem("dk_signed_in", "1");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    stubFetch(() => problem(401, "auth.invalid_refresh_token"));
    await expect(client.probeTenantSession()).resolves.toBe("rejected");
    expect(warn).not.toHaveBeenCalled();
    // Stale hint gone: the next anonymous visit fires no refresh.
    expect(localStorage.getItem("dk_signed_in")).toBeNull();
    expect(session.hasSessionHint()).toBe(false);
    // No loop: a repeat probe in this load makes no second call.
    const calls = fetchMock.mock.calls.length;
    await expect(client.probeTenantSession()).resolves.toBe("rejected");
    expect(fetchMock.mock.calls.length).toBe(calls);
    warn.mockRestore();
  });

  it("P2-1: 401 with a stale platform hint is silent and clears it", async () => {
    sessionStorage.setItem("dk_platform_signed_in", "1");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    stubFetch(() => problem(401, "auth.invalid_refresh_token"));
    await expect(client.probePlatformSession()).resolves.toBe("rejected");
    expect(warn).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("dk_platform_signed_in")).toBeNull();
    expect(session.hasPlatformSessionHint()).toBe(false);
    warn.mockRestore();
  });

  it("P2-1: logout clears the signed-in hint (tenant and platform)", async () => {
    session.setTenantSession(
      { accessToken: "tok", user },
      { rememberMe: true, credentialSignIn: true },
    );
    session.setPlatformToken("ptok", { rememberMe: false, credentialSignIn: true });
    expect(localStorage.getItem("dk_signed_in")).toBe("1");
    expect(sessionStorage.getItem("dk_platform_signed_in")).toBe("1");
    stubFetch(() => jsonResponse(200, {}));
    await expect(client.logoutSession("tenant")).resolves.toBe(true);
    await expect(client.logoutSession("platform")).resolves.toBe(true);
    expect(localStorage.getItem("dk_signed_in")).toBeNull();
    expect(sessionStorage.getItem("dk_platform_signed_in")).toBeNull();
    expect(session.hasSessionHint()).toBe(false);
    expect(session.hasPlatformSessionHint()).toBe(false);
  });

  it("non-401 refusal warns even when anonymous", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    stubFetch(() => problem(403, "auth.csrf_check_failed"));
    await expect(client.probeTenantSession()).resolves.toBe("rejected");
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("tenant refresh refused: HTTP 403"),
    );
    warn.mockRestore();
  });
});

describe("apiUploadWithProgress (XHR, same auth contract)", () => {
  class FakeXhr {
    static instances: FakeXhr[] = [];
    static respond: (xhr: FakeXhr, attempt: number) => void = () => {};
    headers: Record<string, string> = {};
    upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } =
      { onprogress: null };
    status = 0;
    responseText = "";
    timeout = 0;
    withCredentials = false;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    ontimeout: (() => void) | null = null;
    onabort: (() => void) | null = null;
    method = "";
    url = "";
    body: FormData | null = null;
    open(method: string, url: string) { this.method = method; this.url = url; }
    setRequestHeader(name: string, value: string) { this.headers[name] = value; }
    send(body: FormData) {
      this.body = body;
      FakeXhr.instances.push(this);
      FakeXhr.respond(this, FakeXhr.instances.length);
    }
  }

  function stubXhr(respond: (xhr: FakeXhr, attempt: number) => void) {
    FakeXhr.instances = [];
    FakeXhr.respond = respond;
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
  }
  const form = () => {
    const f = new FormData();
    f.append("file", new Blob(["x"]), "x.jpg");
    f.append("purpose", "menu-item");
    return f;
  };

  it("reports progress, sends auth/release/branch headers, parses JSON", async () => {
    session.setTenantSession({ accessToken: "tok", user });
    branch.setSelectedBranchId("branch-1");
    stubXhr((xhr) => {
      xhr.upload.onprogress?.({ lengthComputable: true, loaded: 50, total: 100 });
      xhr.status = 200;
      xhr.responseText = JSON.stringify({ ok: true });
      xhr.onload?.();
    });
    const seen: (number | null)[] = [];
    await expect(
      client.apiUploadWithProgress("/media/upload", form, (f) => seen.push(f)),
    ).resolves.toEqual({ ok: true });
    expect(seen).toEqual([0.5]);
    const xhr = FakeXhr.instances[0]!;
    expect(xhr.withCredentials).toBe(true);
    expect(xhr.timeout).toBe(120_000);
    expect(xhr.headers["Authorization"]).toBe("Bearer tok");
    expect(xhr.headers["X-Requested-With"]).toBe("XMLHttpRequest");
    expect(xhr.headers["X-App-Release"]).toBeTruthy();
    expect(xhr.headers["X-Branch-Id"]).toBe("branch-1");
  });

  it("401 refreshes once and retries with a fresh FormData and fresh token", async () => {
    session.setTenantSession({ accessToken: "stale", user });
    stubFetch((url) => {
      if (url.includes("/identity/auth/refresh")) return refreshOk();
      throw new Error(`unexpected fetch ${url}`);
    });
    stubXhr((xhr, attempt) => {
      if (attempt === 1) {
        xhr.status = 401;
        xhr.responseText = JSON.stringify({ status: 401, code: "auth.not_authenticated", detail: "no" });
      } else {
        xhr.status = 200;
        xhr.responseText = JSON.stringify({ ok: true });
      }
      xhr.onload?.();
    });
    await expect(client.apiUploadWithProgress("/media/upload", form)).resolves.toEqual({ ok: true });
    expect(FakeXhr.instances).toHaveLength(2);
    expect(FakeXhr.instances[0]!.body).not.toBe(FakeXhr.instances[1]!.body);
    expect(FakeXhr.instances[1]!.headers["Authorization"]).toBe("Bearer fresh-token");
    expect(callsTo("/identity/auth/refresh")).toHaveLength(1);
  });

  it("timeout and network error map to plain network problems; problem body is parsed", async () => {
    session.setTenantSession({ accessToken: "tok", user });
    stubXhr((xhr) => xhr.ontimeout?.());
    await expect(client.apiUploadWithProgress("/media/upload", form))
      .rejects.toMatchObject({ code: "network.timeout" });
    stubXhr((xhr) => xhr.onerror?.());
    await expect(client.apiUploadWithProgress("/media/upload", form))
      .rejects.toMatchObject({ code: expect.stringMatching(/^network\./) });
    stubXhr((xhr) => {
      xhr.status = 413;
      xhr.responseText = JSON.stringify({
        status: 413, code: "media.quota_exceeded", detail: "Photo space is full.",
      });
      xhr.onload?.();
    });
    await expect(client.apiUploadWithProgress("/media/upload", form))
      .rejects.toMatchObject({ status: 413, code: "media.quota_exceeded" });
  });
});
