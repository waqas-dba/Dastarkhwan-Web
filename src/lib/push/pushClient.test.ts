import { beforeEach, describe, expect, it, vi } from "vitest";
import { claimAlertKey, resetClaimedAlertKeys } from "@/lib/orderAlerts";
import {
  allowedPushPath,
  clearStoredPush,
  deregisterPushForSignOut,
  detectPushEnvironment,
  disablePushOnThisDevice,
  enablePushOnThisDevice,
  fetchPushStatus,
  refreshPushTokenIfRegistered,
  registerPushDevice,
  revokePushBindingForOtherUser,
  sendPushTest,
  storedBinding,
  storedIdentifier,
  storedPendingRevoke,
  suppressedTestCopy,
  updatePushPreference,
} from "./pushClient";
import { foregroundDedupeKey, foregroundToast, usePushForeground } from "./usePushForeground";
import { act, renderHook, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({
  calls: [] as { path: string; options: Record<string, unknown> }[],
  next: null as unknown,
  fail: false,
}));
vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, options: Record<string, unknown> = {}) => {
    api.calls.push({ path, options });
    if (api.fail) throw new Error("offline");
    return api.next;
  }),
}));

// Firebase SDK seam for enable/refresh journeys: token is test-driven.
const fcm = vi.hoisted(() => ({ token: "tok-shared" as string | null, onMessageCalls: 0 }));
vi.mock("firebase/app", () => ({
  initializeApp: vi.fn(() => ({})),
  getApps: vi.fn(() => []),
}));
vi.mock("firebase/messaging", () => ({
  isSupported: vi.fn(async () => true),
  getMessaging: vi.fn(() => ({})),
  getToken: vi.fn(async () => fcm.token),
  deleteToken: vi.fn(async () => true),
  onMessage: vi.fn(() => { fcm.onMessageCalls += 1; return () => undefined; }),
}));

const firebase = {
  apiKey: "k", authDomain: "a", projectId: "p",
  messagingSenderId: "1", appId: "app", vapidKey: "v",
};

beforeEach(() => {
  localStorage.clear();
  api.calls = [];
  api.next = null;
  api.fail = false;
  fcm.token = "tok-shared";
  fcm.onMessageCalls = 0;
  resetClaimedAlertKeys();
  vi.stubGlobal("Notification", {
    permission: "granted",
    requestPermission: vi.fn(async () => "granted"),
  });
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { register: vi.fn(async () => ({})) },
  });
});

describe("push status contract", () => {
  it("posts the stored identifier in the body (never a URL) and normalises", async () => {
    localStorage.setItem("dk.push.identifier", "tok-1");
    localStorage.setItem(
      "dk.push.binding",
      JSON.stringify({ plane: "tenant", userId: "u1", tenantId: "t1" }),
    );
    api.next = {
      configured: true, flagEnabled: false, entitled: false,
      thisDeviceRegistered: true, deviceCount: 2,
      preferences: [
        { category: "orders", enabled: true, mandatory: false },
        { category: "bogus", enabled: true, mandatory: false },
      ],
      eligibleCategories: ["orders", "security", "nope"],
      firebase,
    };
    const status = await fetchPushStatus("tenant", { userId: "u1", tenantId: "t1" });
    expect(api.calls[0]?.path).toBe("/notifications/push/status");
    expect(api.calls[0]?.path).not.toContain("tok-1");
    expect(api.calls[0]?.options.body).toEqual({ identifier: "tok-1" });
    expect(status.preferences).toEqual([{ category: "orders", enabled: true, mandatory: false }]);
    expect(status.eligibleCategories).toEqual(["orders", "security"]);
    expect(status.flagEnabled).toBe(false);
  });

  it("viewing Settings in tenant B never presents tenant A's identifier", async () => {
    localStorage.setItem("dk.push.identifier", "tok-a");
    localStorage.setItem(
      "dk.push.binding",
      JSON.stringify({ plane: "tenant", userId: "u1", tenantId: "t-a" }),
    );
    api.next = { configured: true, firebase };
    await fetchPushStatus("tenant", { userId: "u1", tenantId: "t-b" });
    expect(api.calls[0]?.options.body).toEqual({});
    // Different person, same tenant: also withheld.
    await fetchPushStatus("tenant", { userId: "u2", tenantId: "t-a" });
    expect(api.calls[1]?.options.body).toEqual({});
    // Other plane: withheld.
    await fetchPushStatus("platform", { userId: "u1" });
    expect(api.calls[2]?.options.body).toEqual({});
    // Pending revoke for it: withheld even for its owner.
    localStorage.setItem(
      "dk.push.pendingRevoke",
      JSON.stringify({ identifier: "tok-a", plane: "tenant", userId: "u1", tenantId: "t-a" }),
    );
    await fetchPushStatus("tenant", { userId: "u1", tenantId: "t-a" });
    expect(api.calls[3]?.options.body).toEqual({});
    // Nothing was cleared by merely viewing status.
    expect(storedIdentifier()).toBe("tok-a");
    expect(storedBinding()?.tenantId).toBe("t-a");
  });

  it("platform plane mirrors under /platform/notifications with platform auth", async () => {
    api.next = { deviceId: "d1", status: "active" };
    await registerPushDevice("platform", "tok-2", "desktop-web");
    expect(api.calls[0]?.path).toBe("/platform/notifications/devices");
    expect(api.calls[0]?.options.auth).toBe("platform");
    expect(api.calls[0]?.options.body).toEqual({
      identifier: "tok-2", kind: "fcm-web", platformHint: "desktop-web",
    });
  });

  it("preference update and test alert use the frozen shapes", async () => {
    api.next = [{ category: "billing", enabled: false, mandatory: false }];
    const prefs = await updatePushPreference("tenant", "billing", false);
    expect(api.calls[0]).toMatchObject({
      path: "/notifications/preferences",
      options: { method: "PUT", body: { category: "billing", enabled: false } },
    });
    expect(prefs).toEqual([{ category: "billing", enabled: false, mandatory: false }]);

    api.next = { status: "suppressed", reason: "entitlement" };
    await expect(sendPushTest("tenant", "tok-3")).resolves.toEqual({
      status: "suppressed", reason: "entitlement",
    });
    expect(api.calls[1]?.path).toBe("/notifications/devices/test");
  });

  it("suppressed reasons read in plain words, never raw codes", () => {
    expect(suppressedTestCopy("entitlement", "tenant")).toMatch(/plan does not include phone alerts/);
    expect(suppressedTestCopy("flag_off", "tenant")).toMatch(/not switched on for businesses yet/);
    expect(suppressedTestCopy("flag_off", "platform")).toMatch(/not switched on yet/);
    expect(suppressedTestCopy("something_new", "tenant")).not.toContain("something_new");
    // Real backend reasons, each in plain words with no raw code shown.
    expect(suppressedTestCopy("flag_disabled", "tenant")).toMatch(/not switched on for businesses yet/);
    expect(suppressedTestCopy("flag_disabled", "platform")).toMatch(/not switched on yet/);
    expect(suppressedTestCopy("device_not_registered", "tenant")).toMatch(/not set up for alerts any more/);
    expect(suppressedTestCopy("rate_limited", "tenant")).toMatch(/too many test alerts/);
    expect(suppressedTestCopy("provider_unavailable", "tenant")).toMatch(/could not be reached/);
    expect(suppressedTestCopy("provider_rejected", "tenant")).toMatch(/refused this phone/);
    for (const reason of ["flag_disabled", "device_not_registered", "rate_limited", "provider_unavailable", "provider_rejected"]) {
      expect(suppressedTestCopy(reason, "tenant")).not.toContain(reason);
    }
  });
});

describe("shared-device lifecycle", () => {
  function seedBinding(plane: string, userId: string, tenantId: string | null) {
    localStorage.setItem("dk.push.identifier", "tok-shared");
    localStorage.setItem("dk.push.binding", JSON.stringify({ plane, userId, tenantId }));
  }

  it("sign-out deregisters and forgets the binding regardless of next opt-in", async () => {
    seedBinding("tenant", "u1", "t1");
    api.next = {};
    await deregisterPushForSignOut("tenant");
    expect(api.calls[0]?.path).toBe("/notifications/devices/deregister");
    expect(api.calls[0]?.options.body).toEqual({ identifier: "tok-shared" });
    // D-02: short-bounded, and no 401->refresh cycle may delay sign-out.
    expect(api.calls[0]?.options.timeoutMs).toBeLessThanOrEqual(3_000);
    expect(api.calls[0]?.options.noRefreshRetry).toBe(true);
    expect(storedIdentifier()).toBeNull();
    expect(storedBinding()).toBeNull();
  });

  it("sign-out on the other plane leaves the binding for its own plane", async () => {
    seedBinding("platform", "admin1", null);
    await deregisterPushForSignOut("tenant");
    expect(api.calls).toHaveLength(0);
    expect(storedIdentifier()).toBe("tok-shared");
    expect(storedBinding()?.plane).toBe("platform");
  });

  it("offline logout keeps identifier/binding + pending hint; B sign-in revokes A's identifier before any opt-in", async () => {
    seedBinding("tenant", "user-a", "t1");
    api.fail = true;
    await deregisterPushForSignOut("tenant");
    // Nothing cleared before the server confirms.
    expect(storedIdentifier()).toBe("tok-shared");
    expect(storedBinding()?.userId).toBe("user-a");
    expect(storedPendingRevoke()).toMatchObject({ identifier: "tok-shared", userId: "user-a" });
    // B signs in on the shared device, never opts in: revoke retried
    // with A's identifier, then local state clears.
    api.fail = false;
    api.calls = [];
    await revokePushBindingForOtherUser("tenant", "user-b", "t1");
    expect(api.calls).toHaveLength(1);
    expect(api.calls[0]?.path).toBe("/notifications/devices/deregister");
    expect(api.calls[0]?.options.body).toEqual({ identifier: "tok-shared" });
    expect(storedIdentifier()).toBeNull();
    expect(storedBinding()).toBeNull();
    expect(storedPendingRevoke()).toBeNull();
  });

  it("same person returning after offline logout: pending revoke retried on sign-in", async () => {
    seedBinding("tenant", "user-a", "t1");
    api.fail = true;
    await deregisterPushForSignOut("tenant");
    api.fail = false;
    api.calls = [];
    await revokePushBindingForOtherUser("tenant", "user-a", "t1");
    expect(api.calls[0]?.options.body).toEqual({ identifier: "tok-shared" });
    expect(storedIdentifier()).toBeNull();
    expect(storedPendingRevoke()).toBeNull();
  });

  it("failed different-person revoke keeps the prior binding for retry", async () => {
    seedBinding("tenant", "user-a", "t1");
    api.fail = true;
    await revokePushBindingForOtherUser("tenant", "user-b", "t1");
    expect(storedIdentifier()).toBe("tok-shared");
    expect(storedBinding()?.userId).toBe("user-a");
    expect(storedPendingRevoke()?.identifier).toBe("tok-shared");
  });

  it("explicit same-user re-register clears the pending hint", async () => {
    seedBinding("tenant", "user-a", "t1");
    api.fail = true;
    await deregisterPushForSignOut("tenant");
    expect(storedPendingRevoke()).not.toBeNull();
    api.fail = false;
    api.calls = [];
    await enablePushOnThisDevice("tenant", firebase, { userId: "user-a", tenantId: "t1" });
    // Revoke attempted before the opt-in register, in that order.
    expect(api.calls.map((c) => c.path)).toEqual([
      "/notifications/devices/deregister",
      "/notifications/devices",
    ]);
    expect(storedPendingRevoke()).toBeNull();
    expect(storedBinding()?.userId).toBe("user-a");
  });

  it("turn-off the server does not confirm keeps binding + hint and throws", async () => {
    seedBinding("tenant", "user-a", "t1");
    api.fail = true;
    await expect(disablePushOnThisDevice("tenant", firebase)).rejects.toThrow(
      "deregister-unconfirmed",
    );
    expect(storedIdentifier()).toBe("tok-shared");
    expect(storedPendingRevoke()?.identifier).toBe("tok-shared");
  });

  it("token rotation registers the new identifier, then deregisters the old binding", async () => {
    seedBinding("tenant", "user-a", "t1");
    fcm.token = "tok-rotated";
    await refreshPushTokenIfRegistered("tenant", firebase);
    expect(api.calls.map((c) => c.path)).toEqual([
      "/notifications/devices",
      "/notifications/devices/deregister",
    ]);
    expect(api.calls[0]?.options.body).toMatchObject({ identifier: "tok-rotated" });
    expect(api.calls[1]?.options.body).toEqual({ identifier: "tok-shared" });
    expect(storedIdentifier()).toBe("tok-rotated");
    expect(storedBinding()?.userId).toBe("user-a");
    expect(storedPendingRevoke()).toBeNull();
  });

  it("a different person signing in revokes the previous binding", async () => {
    seedBinding("tenant", "u1", "t1");
    api.next = {};
    await revokePushBindingForOtherUser("tenant", "u2");
    expect(api.calls[0]?.path).toBe("/notifications/devices/deregister");
    expect(storedBinding()).toBeNull();
  });

  it("the same person signing back in keeps their binding", async () => {
    seedBinding("tenant", "u1", "t1");
    await revokePushBindingForOtherUser("tenant", "u1");
    expect(api.calls).toHaveLength(0);
    expect(storedIdentifier()).toBe("tok-shared");
    clearStoredPush();
  });
});

describe("environment detection", () => {
  const nav = (over: Record<string, unknown>) =>
    ({ userAgent: "", platform: "", maxTouchPoints: 0, ...over }) as unknown as Navigator;
  const win = (over: Record<string, unknown>) =>
    ({ matchMedia: () => ({ matches: false }), ...over }) as unknown as Window;

  it("iPhone Safari tab: iOS, not installed, push unsupported", () => {
    const env = detectPushEnvironment(
      nav({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)" }),
      win({}),
    );
    expect(env).toMatchObject({ isIos: true, installed: false, supported: false });
  });

  it("installed Home Screen app: standalone counts as installed", () => {
    const env = detectPushEnvironment(
      nav({ userAgent: "Mozilla/5.0 (iPhone)", standalone: true, serviceWorker: {} }),
      win({ Notification: { permission: "default" }, PushManager: function () {} }),
    );
    expect(env).toMatchObject({ isIos: true, installed: true, supported: true, permission: "default" });
  });
});

describe("deep-link allowlist", () => {
  it("allows known in-app screens only", () => {
    expect(allowedPushPath("/app/orders/o1")).toBe("/app/orders/o1");
    expect(allowedPushPath("/app/subscription?x=1")).toBe("/app/subscription");
    expect(allowedPushPath("/platform/tenants")).toBe("/platform/tenants");
    expect(allowedPushPath("https://evil.example/app")).toBeNull();
    expect(allowedPushPath("//evil.example")).toBeNull();
    expect(allowedPushPath("/s/shop")).toBeNull();
    expect(allowedPushPath("/app/orders/o1/extra")).toBeNull();
    expect(allowedPushPath(undefined)).toBeNull();
  });
});

describe("foreground dedupe vs the 5s poll", () => {
  it("real BE payload (dedupeKey=eventId always present): push and poll claim the same key, one toast in both orders", () => {
    // Backend payload shape: data.dedupeKey is always the eventId,
    // alongside kind + orderId. The poll key must win for NewOrder.
    const push = {
      title: "New order A-101", body: "Main branch",
      data: {
        kind: "NewOrder", orderId: "o1",
        dedupeKey: "evt-1", eventId: "evt-1",
        deepLink: "/app/orders/o1",
      },
    };
    expect(foregroundDedupeKey(push)).toBe("o1:PendingConfirmation");
    // Order 1: poll sees it first (claim exactly as orderAlerts does:
    // `${item.id}:${status}`), push stays silent.
    expect(claimAlertKey("o1:PendingConfirmation")).toBe(true);
    expect(foregroundToast(push, "tenant")).toBeNull();
    // Order 2: push sees it first, the poll's claim then fails.
    resetClaimedAlertKeys();
    expect(foregroundToast(push, "tenant")?.id).toBe("o1:PendingConfirmation");
    expect(claimAlertKey("o1:PendingConfirmation")).toBe(false);
    // Cancel kind likewise derives the poll key before dedupeKey.
    const cancel = {
      title: "Cancelled", body: "",
      data: { kind: "OrderCancelled", orderId: "o2", dedupeKey: "evt-2", eventId: "evt-2" },
    };
    expect(foregroundToast(cancel, "tenant")?.id).toBe("o2:Cancelled");
    expect(claimAlertKey("o2:Cancelled")).toBe(false);
    // Non-order alerts fall back to dedupeKey/eventId.
    expect(
      foregroundDedupeKey({
        title: "Payment due", body: "",
        data: { kind: "PaymentDue", dedupeKey: "evt-3", eventId: "evt-3" },
      }),
    ).toBe("evt-3");
  });

  it("non-order push gets an allowlisted path, never a payload URL", () => {
    const toast = foregroundToast(
      { title: "Payment due", body: "", data: { kind: "PaymentDue", deepLink: "https://evil.example" } },
      "tenant",
    );
    expect(toast?.path).toBe("/app");
  });
});

describe("service worker notification click", () => {
  // Load the real worker file with mocked SW globals and drive its
  // notificationclick handler.
  async function loadWorker() {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync("public/firebase-messaging-sw.js", "utf8");
    let clickHandler: ((event: unknown) => void) | null = null;
    const clients = {
      list: [] as unknown[],
      openWindow: vi.fn(async () => null),
      matchAll: vi.fn(async () => clients.list),
    };
    const selfMock = {
      location: { href: "https://shop.example/firebase-messaging-sw.js?apiKey=k&projectId=p&appId=a" },
      registration: { showNotification: vi.fn() },
      addEventListener: (name: string, fn: (event: unknown) => void) => {
        if (name === "notificationclick") clickHandler = fn;
      },
    };
    const firebaseMock = {
      initializeApp: vi.fn(),
      messaging: () => ({ onBackgroundMessage: vi.fn() }),
    };
    const run = new Function("importScripts", "firebase", "self", "clients", source);
    run(vi.fn(), firebaseMock, selfMock, clients);
    const click = async (path: string) => {
      let waited: Promise<unknown> | null = null;
      clickHandler?.({
        notification: { close: vi.fn(), data: { path } },
        waitUntil: (p: Promise<unknown>) => {
          waited = p;
        },
      });
      await waited;
    };
    const tab = (url: string) => ({
      url,
      focus: vi.fn(async () => undefined),
      navigate: vi.fn(async () => undefined),
    });
    return { clients, click, tab };
  }

  it("prefers an existing /app tab: navigate + focus, no new window", async () => {
    const { clients, click, tab } = await loadWorker();
    const storefront = tab("https://shop.example/s/test-shop");
    const workspace = tab("https://shop.example/app/orders");
    clients.list = [storefront, workspace];
    await click("/app/orders/o1");
    expect(workspace.navigate).toHaveBeenCalledWith("/app/orders/o1");
    expect(workspace.focus).toHaveBeenCalledTimes(1);
    expect(storefront.navigate).not.toHaveBeenCalled();
    expect(clients.openWindow).not.toHaveBeenCalled();
  });

  it("only a storefront tab open: opens a new window, never hijacks it", async () => {
    const { clients, click, tab } = await loadWorker();
    const storefront = tab("https://shop.example/s/test-shop");
    clients.list = [storefront];
    await click("/app/orders/o1");
    expect(storefront.navigate).not.toHaveBeenCalled();
    expect(storefront.focus).not.toHaveBeenCalled();
    expect(clients.openWindow).toHaveBeenCalledTimes(1);
    expect(clients.openWindow).toHaveBeenCalledWith("/app/orders/o1");
  });

  it("platform alert reuses a /platform tab, not a tenant /app tab", async () => {
    const { clients, click, tab } = await loadWorker();
    const tenant = tab("https://shop.example/app");
    const platform = tab("https://shop.example/platform/tenants");
    clients.list = [tenant, platform];
    await click("/platform");
    expect(platform.navigate).toHaveBeenCalledWith("/platform");
    expect(tenant.navigate).not.toHaveBeenCalled();
    expect(clients.openWindow).not.toHaveBeenCalled();
  });
});


describe("foreground listener lifecycle", () => {
  it("enabling alerts in Settings starts the listener without a reload", async () => {
    api.next = {
      configured: true, flagEnabled: true, entitled: true,
      thisDeviceRegistered: true, deviceCount: 1,
      preferences: [], eligibleCategories: ["orders"], firebase,
    };
    const addToast = vi.fn();
    renderHook(() =>
      usePushForeground("tenant", true, addToast, { userId: "u1", tenantId: "t1" }),
    );
    // No binding yet: no listener, no status-driven start.
    await new Promise((r) => setTimeout(r, 20));
    expect(fcm.onMessageCalls).toBe(0);
    await act(async () => {
      await enablePushOnThisDevice("tenant", firebase, { userId: "u1", tenantId: "t1" });
    });
    await waitFor(() => expect(fcm.onMessageCalls).toBeGreaterThan(0));
  });

  it("another person's binding never starts this session's listener", async () => {
    localStorage.setItem("dk.push.identifier", "tok-a");
    localStorage.setItem(
      "dk.push.binding",
      JSON.stringify({ plane: "tenant", userId: "user-a", tenantId: "t1" }),
    );
    api.next = { configured: true, firebase };
    renderHook(() =>
      usePushForeground("tenant", true, vi.fn(), { userId: "user-b", tenantId: "t1" }),
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(fcm.onMessageCalls).toBe(0);
    expect(api.calls).toHaveLength(0);
  });
});
