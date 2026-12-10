import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTenantSession, setTenantSession } from "./session";
import { refreshTenantSession } from "../api/client";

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
});
