import { beforeEach, describe, expect, it, vi } from "vitest";

// P2-1: the photo-space usage cache must not survive a tenant switch
// or sign-out — one business's numbers must never show for another.
const apiRequest = vi.fn();
const apiUploadWithProgress = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiRequest: (...args: unknown[]) => apiRequest(...args),
  apiUploadWithProgress: (...args: unknown[]) => apiUploadWithProgress(...args),
}));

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
    apiUploadWithProgress.mockReset();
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

describe("media library list: malformed rows dropped, pages walked", () => {
  const good = (ch: string, extra: Record<string, unknown> = {}) => ({
    url: `/media/files/${"a".repeat(32)}/${ch.repeat(32)}.jpg`,
    fileName: `${ch.repeat(32)}.jpg`, purpose: "menu-item",
    sizeBytes: 100, contentType: "image/jpeg",
    uploadedAtUtc: "2026-01-01T00:00:00Z", usedWhere: [], ...extra,
  });

  it("drops rows that would crash or mislead the library, keeps good rows", async () => {
    const { api } = await freshModules();
    apiRequest.mockResolvedValueOnce({
      usageBytes: 10, quotaBytes: 100, totalCount: 8,
      items: [
        good("b"),
        // Missing contentType: used to crash item.contentType.startsWith.
        { ...good("c"), contentType: undefined },
        // Non-string where-used facts.
        { ...good("d"), usedWhere: [42] },
        // Unknown purpose presented as pickable legacy.
        { ...good("e"), purpose: "admin-file" },
        // fileName disagrees with the URL.
        { ...good("f"), fileName: "other.jpg" },
        // PDF claiming a public purpose.
        { url: `/media/files/${"a".repeat(32)}/${"1".repeat(32)}.pdf`,
          fileName: `${"1".repeat(32)}.pdf`, purpose: "menu-item",
          sizeBytes: 5, contentType: "application/pdf",
          uploadedAtUtc: null, usedWhere: [] },
        // Fractional / negative size, bad date, duplicate of the good row.
        { ...good("2"), sizeBytes: -1 },
        { ...good("3"), uploadedAtUtc: "not-a-date" },
        good("b"),
      ],
    });
    const library = await api.listMedia();
    expect(library.items.map((i) => i.fileName)).toEqual([`${"b".repeat(32)}.jpg`]);
    expect(library.totalCount).toBe(8);
  });

  it("walks pages until totalCount and dedupes across pages", async () => {
    const { api } = await freshModules();
    const page1 = Array.from({ length: 200 }, (_, i) =>
      good("b", {
        url: `/media/files/${"a".repeat(32)}/${i.toString(16).padStart(32, "0")}.jpg`,
        fileName: `${i.toString(16).padStart(32, "0")}.jpg`,
      }));
    apiRequest
      .mockResolvedValueOnce({ usageBytes: 10, quotaBytes: 100, totalCount: 201, items: page1 })
      .mockResolvedValueOnce({ usageBytes: 10, quotaBytes: 100, totalCount: 201, items: [good("c"), page1[0]] });
    const library = await api.listMedia();
    expect(library.items).toHaveLength(201);
    expect(apiRequest.mock.calls.map((c) => c[0]).filter((u) => String(u).startsWith("/media/list")).slice(-2)).toEqual([
      "/media/list?skip=0&take=200",
      "/media/list?skip=200&take=200",
    ]);
  });

  it("refuses a malformed totalCount instead of guessing the library size", async () => {
    const { api } = await freshModules();
    apiRequest.mockResolvedValueOnce({
      usageBytes: 10, quotaBytes: 100, totalCount: "many", items: [],
    });
    await expect(api.listMedia()).rejects.toThrow(/could not be loaded/);
  });
});

describe("centralized media contract: descriptive context, scope, rename", () => {
  beforeEach(() => { apiRequest.mockReset(); apiUploadWithProgress.mockReset(); });
  const stored = (extra: Record<string, unknown> = {}) => ({
    url: `/media/files/${"a".repeat(32)}/${"b".repeat(32)}.jpg`,
    fileName: `${"b".repeat(32)}.jpg`, contentType: "image/jpeg", sizeBytes: 10,
    displayName: "shop-product-zinger-burger.jpg", descriptivePurpose: "product",
    lockedPrefix: "shop-product-",
    width: 800, height: 600, uploadedAtUtc: "2026-12-01T00:00:00Z", isPrivate: false,
    usageBytes: 10, quotaBytes: 100, ...extra,
  });

  it("upload sends descriptiveName + entityKind/entityId and parses descriptive response", async () => {
    const { api } = await freshModules();
    apiRequest.mockResolvedValueOnce(stored());
    const result = await api.uploadMedia(
      new File(["x"], "x.jpg", { type: "image/jpeg" }), "menu-item",
      { descriptiveName: "Zinger Burger", entityKind: "deal", entityId: "deal-1" },
    );
    const form = apiRequest.mock.calls.at(-1)?.[1]?.body as FormData;
    expect(form.get("purpose")).toBe("menu-item");
    expect(form.get("descriptiveName")).toBe("Zinger Burger");
    expect(form.get("entityKind")).toBe("deal");
    expect(form.get("entityId")).toBe("deal-1");
    expect(result).toMatchObject({
      displayName: "shop-product-zinger-burger.jpg", descriptivePurpose: "product",
      lockedPrefix: "shop-product-",
      width: 800, height: 600, isPrivate: false,
    });
  });

  it("entity fields are omitted together when the food is not saved yet", async () => {
    const { api } = await freshModules();
    apiRequest.mockResolvedValueOnce(stored());
    await api.uploadMedia(new File(["x"], "x.jpg", { type: "image/jpeg" }), "menu-item",
      { descriptiveName: "New Food", entityKind: "product" });
    const form = apiRequest.mock.calls.at(-1)?.[1]?.body as FormData;
    expect(form.get("descriptiveName")).toBe("New Food");
    expect(form.get("entityKind")).toBeNull();
    expect(form.get("entityId")).toBeNull();
  });

  it("import-url sends descriptive context in JSON; logo/cover included", async () => {
    const { api } = await freshModules();
    apiRequest.mockResolvedValueOnce(stored());
    await api.importMediaFromUrl("https://example.com/logo.png", "store-logo",
      { descriptiveName: "My Shop logo" });
    expect(apiRequest).toHaveBeenCalledWith("/media/import-url", {
      method: "POST",
      body: { url: "https://example.com/logo.png", purpose: "store-logo", descriptiveName: "My Shop logo" },
    });
  });

  it("progress upload uses the XHR helper with a fresh FormData factory", async () => {
    const { api } = await freshModules();
    apiUploadWithProgress.mockImplementationOnce(
      async (_path: string, makeBody: () => FormData, onProgress: (f: number) => void) => {
        expect(makeBody().get("purpose")).toBe("store-cover");
        onProgress(0.5);
        return stored();
      });
    const seen: (number | null)[] = [];
    await api.uploadMedia(new File(["x"], "x.jpg", { type: "image/jpeg" }), "store-cover",
      { descriptiveName: "My Shop cover picture" }, (f) => seen.push(f));
    expect(seen).toEqual([0.5]);
    expect(apiRequest).not.toHaveBeenCalled();
  });

  it("scoped list: legacy private (isPrivate, purpose null) is private-only cleanup, never public", async () => {
    const { api } = await freshModules();
    const row = (ch: string, purpose: string | null, ext = "jpg", ct = "image/jpeg") => ({
      url: `/media/files/${"a".repeat(32)}/${ch.repeat(32)}.${ext}`,
      fileName: `${ch.repeat(32)}.${ext}`, purpose, sizeBytes: 5, contentType: ct,
      uploadedAtUtc: null, usedWhere: [],
      displayName: `${purpose ?? "old-file"}-${ch}.${ext}`,
      // BE shape: proofs and legacy unknown-purpose files are private;
      // legacy (purpose null, incl. PDF) isLegacy + never pickable.
      isPrivate: purpose === "payment-proof" || purpose === null,
      isLegacy: purpose === null,
      pickable: purpose !== null,
      lockedPrefix: purpose ? `${purpose}-` : null,
    });
    const mixed = {
      usageBytes: 10, quotaBytes: 100, totalCount: 5,
      items: [
        row("b", "menu-item"),
        row("c", "payment-proof", "pdf", "application/pdf"),
        row("d", "store-logo"),
        row("9", null),
        row("8", null, "pdf", "application/pdf"),
      ],
    };
    // Through the real api filter, even if the server sent everything.
    apiRequest.mockResolvedValueOnce(mixed);
    const pub = await api.listMedia("public");
    expect(apiRequest.mock.calls.at(-1)?.[0]).toContain("scope=public");
    expect(pub.items.map((i) => i.purpose)).toEqual(["menu-item", "store-logo"]);
    expect(pub.items[0]).toMatchObject({ displayName: "menu-item-b.jpg", isPrivate: false });

    apiRequest.mockResolvedValueOnce(mixed);
    const priv = await api.listMedia("private");
    expect(apiRequest.mock.calls.at(-1)?.[0]).toContain("scope=private");
    expect(priv.items.map((i) => i.purpose)).toEqual(["payment-proof", null, null]);
    expect(priv.items.every((i) => i.isPrivate)).toBe(true);
    expect(priv.items[1]).toMatchObject({
      displayName: "old-file-9.jpg", purpose: null, isLegacy: true, pickable: false,
    });
    // Legacy PDF: purpose null, isLegacy true, pickable false.
    expect(priv.items[2]).toMatchObject({
      purpose: null, isLegacy: true, pickable: false, contentType: "application/pdf",
    });
    expect(pub.items.every((i) => !i.isLegacy && i.pickable)).toBe(true);
  });

  it("rename posts displayName to the file rename endpoint and reads the answer tolerantly", async () => {
    const { api } = await freshModules();
    const url = `/media/files/${"a".repeat(32)}/${"b".repeat(32)}.jpg`;
    apiRequest.mockResolvedValueOnce({
      displayName: "shop-product-burger-new.jpg", lockedPrefix: "shop-product-",
    });
    await expect(api.renameMedia(url, "shop-product-burger-new.jpg")).resolves.toEqual({
      displayName: "shop-product-burger-new.jpg", lockedPrefix: "shop-product-",
    });
    expect(apiRequest).toHaveBeenCalledWith(
      `/media/files/${"a".repeat(32)}/${"b".repeat(32)}.jpg/rename`,
      { method: "POST", body: { displayName: "shop-product-burger-new.jpg" } },
    );
    apiRequest.mockResolvedValueOnce(undefined);
    await expect(api.renameMedia(url, "plain.jpg"))
      .resolves.toEqual({ displayName: "plain.jpg", lockedPrefix: null });
    await expect(api.renameMedia(url, "  ")).rejects.toThrow(/write a name/);
    await expect(api.renameMedia("/media/files/nope.jpg", "x.jpg")).rejects.toThrow(/cannot be renamed/);
  });

  it("splitDisplayName locks the {slug}-{purpose}- prefix parsed from the name itself", async () => {
    const { api } = await freshModules();
    expect(api.splitDisplayName("my-shop-food-zinger-burger.jpg", "food"))
      .toEqual({ lockedPrefix: "my-shop-food-", editable: "zinger-burger.jpg",
        purposeLabel: "Food photo" });
    // Hint pins the word: a deal photo (purpose menu-item, word deal).
    expect(api.splitDisplayName("my-shop-deal-zinger-deal.jpg", "deal"))
      .toEqual({ lockedPrefix: "my-shop-deal-", editable: "zinger-deal.jpg",
        purposeLabel: "Deal" });
    expect(api.splitDisplayName("my-shop-logo-main.jpg", "store-logo"))
      .toEqual({ lockedPrefix: "my-shop-logo-", editable: "main.jpg", purposeLabel: "Logo" });
    expect(api.splitDisplayName("my-shop-cover-front.jpg", "store-cover"))
      .toEqual({ lockedPrefix: "my-shop-cover-", editable: "front.jpg", purposeLabel: "Cover" });
    expect(api.splitDisplayName("my-shop-payment-proof-bank.pdf", "payment-proof"))
      .toEqual({ lockedPrefix: "my-shop-payment-proof-", editable: "bank.pdf",
        purposeLabel: "Payment proof" });
    // Bare purpose-prefixed and unknown names.
    expect(api.splitDisplayName("food-zinger.jpg", "food"))
      .toEqual({ lockedPrefix: "food-", editable: "zinger.jpg", purposeLabel: "Food photo" });
    expect(api.splitDisplayName("zinger.jpg", "Food photo"))
      .toEqual({ lockedPrefix: "", editable: "zinger.jpg", purposeLabel: null });
    expect(api.splitDisplayName("old-photo.jpg", null))
      .toEqual({ lockedPrefix: "", editable: "old-photo.jpg", purposeLabel: null });
    // Product vocabulary fallback (no BE prefix): shop-product- chip.
    expect(api.splitDisplayName("shop-product-biryani.jpg", "product"))
      .toEqual({ lockedPrefix: "shop-product-", editable: "biryani.jpg",
        purposeLabel: "Food photo" });
    expect(api.splitDisplayName("shop-product-biryani.jpg", "menu-item"))
      .toEqual({ lockedPrefix: "shop-product-", editable: "biryani.jpg",
        purposeLabel: "Food photo" });
    // BE lockedPrefix wins over parsing, even a longer/different one.
    expect(api.splitDisplayName("shop-product-biryani-special.jpg", "product", "shop-product-biryani-"))
      .toEqual({ lockedPrefix: "shop-product-biryani-", editable: "special.jpg",
        purposeLabel: "Food photo" });
    // An invalid BE prefix (not a prefix of the name) falls back.
    expect(api.splitDisplayName("shop-product-biryani.jpg", "product", "other-shop-"))
      .toEqual({ lockedPrefix: "shop-product-", editable: "biryani.jpg",
        purposeLabel: "Food photo" });
  });

  it("a failed/partial delete still clears the cached usage", async () => {
    const { session, api } = await freshModules();
    signIn(session, "user-1", "tenant-a");
    apiRequest.mockResolvedValueOnce({ usageBytes: 10, quotaBytes: 100 });
    await expect(api.getMediaUsage()).resolves.toEqual({ usageBytes: 10, quotaBytes: 100 });
    apiRequest.mockRejectedValueOnce(new Error("still used"));
    await expect(api.deleteMedia(
      `/media/files/${"a".repeat(32)}/${"b".repeat(32)}.jpg`)).rejects.toThrow(/still used/);
    // Cache cleared on the failure outcome too: next read refetches.
    apiRequest.mockResolvedValueOnce({ usageBytes: 4, quotaBytes: 100 });
    await expect(api.getMediaUsage()).resolves.toEqual({ usageBytes: 4, quotaBytes: 100 });
  });

  it("refreshMediaUsage bypasses the cached quota line", async () => {
    const { session, api } = await freshModules();
    signIn(session, "user-1", "tenant-a");
    apiRequest.mockResolvedValueOnce({ usageBytes: 10, quotaBytes: 100 });
    await expect(api.getMediaUsage()).resolves.toEqual({ usageBytes: 10, quotaBytes: 100 });
    apiRequest.mockResolvedValueOnce({ usageBytes: 5, quotaBytes: 100 });
    await expect(api.refreshMediaUsage()).resolves.toEqual({ usageBytes: 5, quotaBytes: 100 });
    expect(apiRequest).toHaveBeenCalledTimes(2);
  });
});
