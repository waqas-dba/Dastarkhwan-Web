import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getPlatformToken,
  getTenantSession,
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
