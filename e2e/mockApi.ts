import type { Page, Route } from "@playwright/test";

/** Mock API for browser journeys: intercepts same-origin API calls only;
 *  document/asset requests pass through to the Vite dev server. Shapes
 *  mirror the vitest fixtures (storefront/checkout/onboarding tests). */

const b64url = (o: unknown) =>
  Buffer.from(JSON.stringify(o)).toString("base64url");

/** Fake JWT: the client only reads the tenant_id claim for scope checks. */
export const scopedToken = `${b64url({ alg: "none" })}.${b64url({ tenant_id: "t1", sub: "u1" })}.sig`;
export const unscopedToken = `${b64url({ alg: "none" })}.${b64url({ sub: "u1" })}.sig`;

export interface MockState {
  permissions: string[];
  placedOrders: Record<string, unknown>[];
  /** Session persistence journey: refresh cookie accepted when true. */
  cookieSession?: boolean;
  codCollected?: boolean;
  delivered?: boolean;
  codCalls?: string[];
  codCollectBody?: Record<string, unknown>;
  mustChangePassword?: boolean;
}

const shopProfile = {
  slug: "shop",
  name: "Shop",
  descriptionShort: null,
  descriptionFull: "Family recipes since 1998.",
  logoUrl: null,
  coverUrl: null,
  phone: "+923001234567",
  whatsAppNumber: "+923001234567",
  digitalMenuEnabled: true,
  taxRatePercent: 0,
  serviceChargeRatePercent: 0,
  branches: [
    {
      name: "Main",
      code: "main",
      isMain: true,
      address: { locality: "Cantt", city: "Mirpur" },
      latitude: 33.7,
      longitude: 73.0,
      phone: null,
      whatsAppNumber: null,
      availability: {
        isOpen: true,
        todayIntervals: [{ opensAt: "09:00:00", closesAt: "23:00:00" }],
        nextOpeningUtc: null,
        nextClosingUtc: null,
      },
      // Exact BE contract: branch-level, exactly 7 days Monday-first,
      // 1=Mon..6=Sat, 0=Sun, closed days explicit.
      weeklyHours: {
        timezone: "Asia/Karachi",
        days: [1, 2, 3, 4, 5, 6, 0].map((day) => ({
          day,
          isClosed: day === 0,
          intervals: day === 0 ? [] : [{ opensAt: "09:00:00", closesAt: "23:00:00" }],
        })),
      },
      channels: { dineIn: true, takeaway: true, whatsAppOrdering: true, delivery: true },
      deliveryFeeAmount: 150,
      deliveryRadiusKm: null,
      deliveryAreaType: null,
      deliveryPolygon: null,
      paymentMethods: { cashAtCounter: true, cashOnDelivery: true },
    },
  ],
  theme: null,
};

const shopMenu = {
  storeName: "Shop",
  branchCode: "main",
  sections: [
    {
      name: "Burgers",
      items: [
        {
          name: "Zinger Burger",
          description: "Crispy chicken",
          imageUrl: null,
          price: 450,
          orderCode: "1-0.0",
          variants: [],
          modifierGroups: [],
          isAvailable: true,
        },
        {
          name: "Sold Out Karahi",
          description: "Wok-tossed",
          imageUrl: null,
          price: 1200,
          orderCode: "1-0.1",
          variants: [],
          modifierGroups: [],
          isAvailable: false,
        },
      ],
    },
  ],
};

const API_PREFIXES = [
  "/identity/", "/tenants/", "/access/", "/subscription/", "/store", "/payments/",
  "/catalog/", "/orders", "/delivery/", "/media/", "/qr/", "/onboarding/", "/domains/",
  "/platform/", "/health",
];

export async function mockApi(page: Page, state: MockState): Promise<void> {
  await page.route("**/*", async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const isShopApi = path === "/s/shop" || path.startsWith("/s/shop/");
    const isApi = isShopApi || API_PREFIXES.some((p) => path === p || path.startsWith(p));
    if (!isApi || req.resourceType() === "document") {
      await route.continue();
      return;
    }
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    const problem = (status: number, code: string, detail: string) =>
      json({ status, code, title: code, detail }, status);

    if (path === "/identity/auth/login" || path === "/identity/auth/switch-tenant") {
      state.cookieSession = true;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "set-cookie": "dk_refresh=test-refresh; Path=/identity/auth; Max-Age=2592000; HttpOnly; SameSite=Lax" },
        body: JSON.stringify({
          accessToken: scopedToken,
          user: { id: "u1", email: "owner@example.com", displayName: "Owner", emailConfirmed: true, mustChangePassword: !!state.mustChangePassword },
        }),
      });
    }
    if (path === "/identity/auth/change-password") {
      state.mustChangePassword = false;
      return json({});
    }
    if (path === "/identity/auth/refresh") {
      const cookie = req.headers()["cookie"] ?? "";
      if (state.cookieSession && cookie.includes("dk_refresh=")) {
        return json({
          accessToken: scopedToken,
          user: { id: "u1", email: "owner@example.com", displayName: "Owner", emailConfirmed: true, mustChangePassword: !!state.mustChangePassword },
        });
      }
      return problem(401, "auth.session_expired", "Session expired.");
    }
    if (path === "/identity/auth/logout") {
      state.cookieSession = false;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "set-cookie": "dk_refresh=; Path=/identity/auth; Max-Age=0; HttpOnly; SameSite=Lax" },
        body: "{}",
      });
    }
    if (path === "/tenants/me") {
      return json([{ tenantId: "t1", tenantName: "Test Foods", isOwner: false, isDefault: true }]);
    }
    if (path === "/access/me") {
      return json({ isMember: true, isOwner: false, permissions: state.permissions, roles: ["Cashier"] });
    }
    if (path === "/orders/notifications/unread-count") return json(0);
    if (path === "/orders/counts")
      return json({ pendingConfirmation: 0, confirmed: 0, preparing: 0, ready: 1, completed: 0, rejected: 0, cancelled: 0 });
    if (path === "/subscription/current") {
      return problem(404, "subscription.not_found", "No current subscription was found.");
    }
    if (path.startsWith("/subscription/plans")) return json({ items: [], totalCount: 0 });
    if (path === "/onboarding/status") {
      return json({ stage: "create_business", emailConfirmed: true, preferredTenantId: null, tenants: [] });
    }
    if (path === "/store") return problem(404, "store.not_found", "This tenant has no store yet.");
    if (path === "/s/shop") return json(shopProfile);
    if (path.startsWith("/s/shop/") && path.includes("/menu")) return json(shopMenu);
    if (path.startsWith("/s/shop/") && path.includes("/whatsapp-link")) {
      return json({ url: "https://wa.me/923001234567?text=order" });
    }
    if (path.startsWith("/s/shop/") && path.includes("/orders")) {
      state.placedOrders.push((req.postDataJSON() ?? {}) as Record<string, unknown>);
      return json({ orderNumber: "DK-main-1", status: 0 });
    }
    if (path === "/delivery/board") {
      return json([{
        orderId: "o1", orderNumber: "DK-1", branchId: "b1",
        deliveryStatus: state.delivered ? 4 : 3, orderStatus: "Ready",
        customerName: "Guest One", customerPhone: "03217778888",
        deliveryAddress: "House 1, Main Road", deliveryInstructions: null,
        deliveryLatitude: null, deliveryLongitude: null,
        total: 600, currency: "PKR", deliveryCharge: 150,
        assignedRiderUserId: "u1", assignedRiderAtUtc: null,
        concurrencyStamp: "job-stamp", isSynthetic: false,
        dispatchedAtUtc: "2026-12-12T09:00:00Z", deliveredAtUtc: state.delivered ? "2026-12-12T10:00:00Z" : null,
        createdAtUtc: "2026-12-12T08:00:00Z",
      }]);
    }
    const codRow = () => ({
      id: "c1", orderId: "o1", branchId: "b1",
      status: state.codCollected ? 1 : 0,
      expectedAmount: 600, collectedAmount: state.codCollected ? 600 : null,
      currency: "PKR", collectedByUserId: state.codCollected ? "u1" : null,
      collectedAtUtc: state.codCollected ? "2026-12-12T10:00:00Z" : null,
      failureReason: null, createdAtUtc: "2026-12-12T08:00:00Z",
      updatedAtUtc: null, concurrencyStamp: "cod-stamp", isSynthetic: false,
    });
    if (path === "/payments/cod") return json([codRow()]);
    if (path === "/payments/cod/orders/o1") return json(codRow());
    if (path === "/payments/cod/orders/o1/collect") {
      const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
      state.codCollectBody = body;
      if (body.amount !== 600 || !body.idempotencyKey)
        return problem(400, "payments.invalid_amount", "Amount must equal the outstanding cash.");
      state.codCollected = true;
      (state.codCalls ??= []).push("collect");
      return json(codRow());
    }
    if (path === "/delivery/orders/o1/transition") {
      const body = (req.postDataJSON() ?? {}) as { targetStatus?: number };
      if (body.targetStatus === 4 && !state.codCollected)
        return problem(409, "orders.cod_not_collected", "Cash on delivery has not been collected.");
      state.delivered = true;
      (state.codCalls ??= []).push("delivered");
      return json({ orderId: "o1", branchId: "b1", status: 4, assignedRiderUserId: "u1", assignedRiderAtUtc: null, assignedRiderByUserId: null, dispatchedAtUtc: null, deliveredAtUtc: "2026-12-12T10:00:00Z", createdAtUtc: "2026-12-12T08:00:00Z", updatedAtUtc: null, concurrencyStamp: "x" });
    }
    if (path === "/domains/current") {
      // Platform host: the identical 404.
      return problem(404, "store.not_found", "Not found.");
    }
    if (path === "/store/domains") {
      return json([
        { id: "d1", host: "www.myrestaurant.pk", status: 2, isPrimary: true, createdAtUtc: "2026-12-01T08:00:00Z", verifiedAtUtc: "2026-12-01T09:00:00Z", pendingExpiresAtUtc: null },
        { id: "d2", host: "order.myrestaurant.pk", status: 1, isPrimary: false, createdAtUtc: "2026-12-02T08:00:00Z", verifiedAtUtc: "2026-12-02T09:00:00Z", pendingExpiresAtUtc: null },
        { id: "d3", host: "menu.myrestaurant.pk", status: 0, isPrimary: false, createdAtUtc: "2026-12-10T08:00:00Z", verifiedAtUtc: null, pendingExpiresAtUtc: "2026-12-17T08:00:00Z" },
      ]);
    }
    if (path === "/store/branches") return json({ items: [], totalCount: 0 });
    // Anything else the shell probes: honest empty/404, never a hang.
    return problem(404, "not_found", "Not found in mock API.");
  });
}

export async function signIn(page: Page): Promise<void> {
  await page.getByLabel(/Email or mobile number/).fill("owner@example.com");
  await page.getByLabel(/^Password/).fill("correct-horse-10");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}
