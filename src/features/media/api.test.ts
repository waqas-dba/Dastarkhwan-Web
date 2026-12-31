import { beforeEach, describe, expect, it, vi } from "vitest";

// P2-1: the photo-space usage cache must not survive a tenant switch
// or sign-out — one business's numbers must never show for another.
const apiRequest = vi.fn();
vi.mock("@/lib/api/client", () => ({ apiRequest: (...args: unknown[]) => apiRequest(...args) }));

function tokenFor(tenantId: string): string {
  const payload = btoa(JSON.stringify({ tenant_id: tenantId }))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `header.${payload}.sig`;
}

async function freshModules() {
  vi.resetModules();
  const session = await import("@/lib/auth/session");
  const api = await import("./api");
  return { session, api };
}

function signIn(session: Awaited<ReturnType<typeof freshModules>>["session"], userId: string, tenantId: string) {
  session.setTenantSession(
    { accessToken: tokenFor(tenantId), user: { id: userId, email: `${userId}@example.com` } },
    { credentialSignIn: true },
  );
}

describe("media usage cache identity (P2-1)", () => {
  beforeEach(() => {
    apiRequest.mockReset();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("shares one request within the same tenant session", async () => {
    apiRequest.mockResolvedValue({ usageBytes: 10, quotaBytes: 100 });
    const { session, api } = await freshModules();
    signIn(session, "user-1", "tenant-a");

    await expect(api.getMediaUsage()).resolves.toEqual({ usageBytes: 10, quotaBytes: 100 });
    await expect(api.getMediaUsage()).resolves.toEqual({ usageBytes: 10, quotaBytes: 100 });
    expect(apiRequest).toHaveBeenCalledTimes(1);
  });

  it("refetches after a tenant switch instead of showing the old business's numbers", async () => {
    apiRequest
      .mockResolvedValueOnce({ usageBytes: 10, quotaBytes: 100 })
      .mockResolvedValueOnce({ usageBytes: 90, quotaBytes: 200 });
    const { session, api } = await freshModules();
    signIn(session, "user-1", "tenant-a");
    await expect(api.getMediaUsage()).resolves.toEqual({ usageBytes: 10, quotaBytes: 100 });

    // Same user switches into another business (scoped token replaced).
    session.setTenantSession({
      accessToken: tokenFor("tenant-b"),
      user: { id: "user-1", email: "user-1@example.com" },
    });

    await expect(api.getMediaUsage()).resolves.toEqual({ usageBytes: 90, quotaBytes: 200 });
    expect(apiRequest).toHaveBeenCalledTimes(2);
  });

  it("refetches after sign-out and sign-in, even back into the same tenant", async () => {
    apiRequest
      .mockResolvedValueOnce({ usageBytes: 10, quotaBytes: 100 })
      .mockResolvedValueOnce({ usageBytes: 42, quotaBytes: 100 });
    const { session, api } = await freshModules();
    signIn(session, "user-1", "tenant-a");
    await expect(api.getMediaUsage()).resolves.toEqual({ usageBytes: 10, quotaBytes: 100 });

    session.endTenantSession();
    signIn(session, "user-2", "tenant-a");

    await expect(api.getMediaUsage()).resolves.toEqual({ usageBytes: 42, quotaBytes: 100 });
    expect(apiRequest).toHaveBeenCalledTimes(2);
  });
});

describe("malformed upload success is refused (never clears branding)", () => {
  it("rejects empty/invented urls and mismatched file names", async () => {
    const { api } = await freshModules();
    for (const bad of [
      {},
      { url: "", fileName: "", contentType: "image/jpeg", sizeBytes: 10 },
      { url: "/media/files/logo.jpg", fileName: "logo.jpg", contentType: "image/jpeg", sizeBytes: 10 },
      { url: `/media/files/${"a".repeat(32)}/${"b".repeat(32)}.jpg`, fileName: "other.jpg", contentType: "image/jpeg", sizeBytes: 10 },
      { url: `/media/files/${"a".repeat(32)}/${"b".repeat(32)}.jpg`, fileName: `${"b".repeat(32)}.jpg`, contentType: "text/html", sizeBytes: 10 },
    ]) {
      apiRequest.mockResolvedValueOnce(bad);
      await expect(api.uploadMedia(new File(["x"], "x.jpg", { type: "image/jpeg" }), "store-logo"))
        .rejects.toThrow(/not saved properly/);
    }
  });
  it("accepts a canonical stored result", async () => {
    const { api } = await freshModules();
    apiRequest.mockResolvedValueOnce({
      url: `/media/files/${"a".repeat(32)}/${"b".repeat(32)}.jpg`,
      fileName: `${"b".repeat(32)}.jpg`, contentType: "image/jpeg", sizeBytes: 10,
      usageBytes: 10, quotaBytes: 100,
    });
    await expect(api.uploadMedia(new File(["x"], "x.jpg", { type: "image/jpeg" }), "store-logo"))
      .resolves.toMatchObject({ sizeBytes: 10 });
  });
});
