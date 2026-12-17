import type { Page, Route } from "@playwright/test";

/** Mock API for browser journeys: intercepts same-origin API calls only;
 *  document/asset requests pass through to the Vite dev server. Shapes
 *  mirror the vitest fixtures (storefront/checkout/onboarding tests). */

const b64url = (o: unknown) =>
  Buffer.from(JSON.stringify(o)).toString("base64url");

/** Fake JWTs mirroring the real contract: sign-in and silent refresh
 *  issue UNSCOPED tokens (no tenant_id); only switch-tenant scopes.
 *  `exp` is present like the real tokens so proactive-refresh timing
 *  derives the same way. */
const exp = Math.floor(Date.now() / 1000) + 15 * 60;
export const scopedToken = `${b64url({ alg: "none" })}.${b64url({ tenant_id: "t1", sub: "u1", exp })}.sig`;
export const unscopedToken = `${b64url({ alg: "none" })}.${b64url({ sub: "u1", exp })}.sig`;
export const platformToken = `${b64url({ alg: "none" })}.${b64url({ sub: "admin1", exp })}.sig`;
const accessTokenExpiresAt = () => new Date(Date.now() + 15 * 60 * 1000).toISOString();
const mockUser = (state: MockState) => ({
  id: "u1",
  email: "owner@example.com",
  displayName: "Owner",
  emailConfirmed: true,
  mustChangePassword: !!state.mustChangePassword,
});
/** rememberMe=true → persistent cookie (Max-Age 14 days, the real
 *  refresh-family lifetime); false → session cookie (no Max-Age,
 *  dropped when the browser closes). */
export const REFRESH_COOKIE_MAX_AGE = 14 * 24 * 60 * 60;
const refreshCookie = (name: string, path: string, rememberMe: boolean, value = "test-refresh") =>
  `${name}=${value}; Path=${path};${rememberMe ? ` Max-Age=${REFRESH_COOKIE_MAX_AGE};` : ""} HttpOnly; SameSite=Lax`;

export interface MockState {
  permissions: string[];
  placedOrders: Record<string, unknown>[];
  /** Session persistence journey: refresh cookie accepted when true. */
  cookieSession?: boolean;
  /** rememberMe choice of the live tenant cookie (rotation keeps it). */
  cookieRememberMe?: boolean;
  platformCookieSession?: boolean;
  platformCookieRememberMe?: boolean;
  /** Current refresh-cookie VALUES (REV-B-08): rotation replaces the
   *  value; presenting a rotated-out value answers 409
   *  auth.refresh_concurrent, like the real backend's grace window. */
  tenantCookieValue?: string;
  platformCookieValue?: string;
  cookieSeq?: number;
  /** Next refresh (per kind) answers 409 auth.refresh_concurrent
   *  once, then behaves normally — the concurrent-rotation journey. */
  tenantRefreshConcurrentOnce?: boolean;
  platformRefreshConcurrentOnce?: boolean;
  /** Platform login/refresh answers auth.must_change_password. */
  platformMustChangePassword?: boolean;
  /** Platform permissions for /platform/access/me (default none, the
   *  historical mock); density/ARIA spec grants the audit trio. */
  platformPermissions?: string[];
  codCollected?: boolean;
  delivered?: boolean;
  codCalls?: string[];
  codCollectBody?: Record<string, unknown>;
  mustChangePassword?: boolean;
}

export const shopProfile = {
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

export const shopMenu = {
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
    // RFC 9457 shape like the real backend (D-059): the code rides in
    // `type`, there is no `code` field — the FE must parse type.
    const problem = (status: number, code: string, detail: string) =>
      json(
        {
          type: `https://dastarkhwan.example/problems/${code}`,
          title: code,
          status,
          detail,
        },
        status,
      );
    // Cookie-auth endpoints are CSRF-guarded by the exact header; a
    // missing/wrong value is a definitive 403, like the backend.
    const csrfOk = () => req.headers()["x-requested-with"] === "XMLHttpRequest";
    const cookieValue = (name: string): string | null => {
      const header = req.headers()["cookie"] ?? "";
      const match = new RegExp(`(?:^|;\\s*)${name}=([^;]*)`).exec(header);
      return match?.[1] ? decodeURIComponent(match[1]) : null;
    };
    const nextCookieValue = (prefix: string) =>
      `${prefix}-${(state.cookieSeq = (state.cookieSeq ?? 0) + 1)}`;

    const requestBody = (): Record<string, unknown> => {
      try {
        return (req.postDataJSON() ?? {}) as Record<string, unknown>;
      } catch {
        return {};
      }
    };
    if (path === "/identity/auth/login") {
      const rememberMe = requestBody().rememberMe !== false;
      state.cookieSession = true;
      state.cookieRememberMe = rememberMe;
      state.tenantCookieValue = nextCookieValue("tenant-refresh");
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: {
          "set-cookie": refreshCookie("dk_refresh", "/identity/auth", rememberMe, state.tenantCookieValue),
        },
        body: JSON.stringify({
          // Real contract: UNSCOPED token; the shell bootstrap must
          // switch-tenant before workspace calls work.
          accessToken: unscopedToken,
          accessTokenExpiresAt: accessTokenExpiresAt(),
          user: mockUser(state),
        }),
      });
    }
    if (path === "/identity/auth/switch-tenant") {
      // Real contract: bare scoped token, NO user object.
      return json({ accessToken: scopedToken, accessTokenExpiresAt: accessTokenExpiresAt() });
    }
    if (path === "/identity/auth/me") {
      return json(mockUser(state));
    }
    if (path === "/identity/auth/change-password") {
      // One account, one one-time-password flag: changing it clears
      // the tenant and platform views of it together.
      state.mustChangePassword = false;
      state.platformMustChangePassword = false;
      return json({});
    }
    if (path === "/identity/auth/refresh") {
      if (!csrfOk()) return problem(403, "auth.csrf_check_failed", "Missing CSRF header.");
      if (state.tenantRefreshConcurrentOnce) {
        state.tenantRefreshConcurrentOnce = false;
        return problem(409, "auth.refresh_concurrent", "Refresh already in progress.");
      }
      const presented = cookieValue("dk_refresh");
      if (state.cookieSession && presented && presented === state.tenantCookieValue) {
        state.tenantCookieValue = nextCookieValue("tenant-refresh");
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          // Rotation keeps the remember-me persistence of the family.
          headers: {
            "set-cookie": refreshCookie(
              "dk_refresh",
              "/identity/auth",
              state.cookieRememberMe !== false,
              state.tenantCookieValue,
            ),
          },
          body: JSON.stringify({
            accessToken: unscopedToken,
            accessTokenExpiresAt: accessTokenExpiresAt(),
            user: mockUser(state),
          }),
        });
      }
      if (state.cookieSession && presented) {
        // Rotated-out value presented again: concurrent rotation.
        return problem(409, "auth.refresh_concurrent", "Refresh already in progress.");
      }
      return problem(401, "auth.invalid_refresh_token", "Refresh token is missing or invalid.");
    }
    if (path === "/identity/auth/logout") {
      if (!csrfOk()) return problem(403, "auth.csrf_check_failed", "Missing CSRF header.");
      state.cookieSession = false;
      state.tenantCookieValue = undefined;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "set-cookie": "dk_refresh=; Path=/identity/auth; Max-Age=0; HttpOnly; SameSite=Lax" },
        body: "{}",
      });
    }
    if (path === "/platform/auth/login" || path === "/platform/auth/mfa/confirm") {
      if (state.platformMustChangePassword)
        return problem(403, "auth.must_change_password", "Change your one-time password first.");
      const rememberMe = requestBody().rememberMe !== false;
      state.platformCookieSession = true;
      state.platformCookieRememberMe = rememberMe;
      state.platformCookieValue = nextCookieValue("platform-refresh");
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: {
          "set-cookie": refreshCookie(
            "dk_platform_refresh",
            "/platform/auth",
            rememberMe,
            state.platformCookieValue,
          ),
        },
        body: JSON.stringify({ accessToken: platformToken, expiresAt: accessTokenExpiresAt() }),
      });
    }
    if (path === "/platform/auth/refresh") {
      if (!csrfOk()) return problem(403, "auth.csrf_check_failed", "Missing CSRF header.");
      const presented = cookieValue("dk_platform_refresh");
      // Backend truth: must-change is only knowable from a presented,
      // valid refresh cookie. No cookie (or an unknown one) answers
      // auth.invalid_refresh_token below — it must not route a
      // signed-out visitor to change-password.
      if (
        state.platformMustChangePassword &&
        state.platformCookieSession &&
        presented &&
        presented === state.platformCookieValue
      )
        return problem(403, "auth.must_change_password", "Change your one-time password first.");
      if (state.platformRefreshConcurrentOnce) {
        state.platformRefreshConcurrentOnce = false;
        return problem(409, "auth.refresh_concurrent", "Refresh already in progress.");
      }
      if (state.platformCookieSession && presented && presented === state.platformCookieValue) {
        state.platformCookieValue = nextCookieValue("platform-refresh");
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: {
            "set-cookie": refreshCookie(
              "dk_platform_refresh",
              "/platform/auth",
              state.platformCookieRememberMe !== false,
              state.platformCookieValue,
            ),
          },
          body: JSON.stringify({ accessToken: platformToken, expiresAt: accessTokenExpiresAt() }),
        });
      }
      if (state.platformCookieSession && presented)
        return problem(409, "auth.refresh_concurrent", "Refresh already in progress.");
      return problem(401, "auth.invalid_refresh_token", "Refresh token is missing or invalid.");
    }
    if (path === "/platform/auth/logout") {
      if (!csrfOk()) return problem(403, "auth.csrf_check_failed", "Missing CSRF header.");
      state.platformCookieSession = false;
      state.platformCookieValue = undefined;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "set-cookie": "dk_platform_refresh=; Path=/platform/auth; Max-Age=0; HttpOnly; SameSite=Lax" },
        body: "{}",
      });
    }
    if (path === "/platform/access/me") {
      return json({
        isMember: true,
        isOwner: false,
        permissions: state.platformPermissions ?? [],
        roles: ["Administrator"],
      });
    }
    if (
      path === "/platform/subscriptions/audit" ||
      path === "/platform/access/audit" ||
      path === "/platform/users/audit"
    ) {
      return json({ items: [], totalCount: 0 });
    }
    if (path === "/tenants/me") {
      return json([{ tenantId: "t1", tenantName: "Test Foods", isOwner: false, isDefault: true }]);
    }
    if (path === "/access/me") {
      return json({
        isMember: true,
        isOwner: false,
        permissions: state.permissions,
        roles: ["Cashier"],
        branches: [],
      });
    }
    if (path === "/access/my-branches") {
      return json([
        {
          branchId: "b1",
          name: "Main",
          status: "Open",
          isMain: true,
          accessLevel: "tenant",
          roles: ["Cashier"],
          permissions: state.permissions,
        },
      ]);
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
    if (path === "/s/shop/branches") return json(shopProfile.branches);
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
    if (path === "/store/branches")
      return json({
        items: [{ id: "b1", name: "Main", code: "main", status: "Open", isMain: true }],
        totalCount: 1,
      });
    // Anything else the shell probes: honest empty/404, never a hang.
    return problem(404, "not_found", "Not found in mock API.");
  });
}

export async function signIn(page: Page): Promise<void> {
  await page.getByLabel(/Email or mobile number/).fill("owner@example.com");
  await page.getByLabel(/^Password/).fill("correct-horse-10");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}
