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
  /** B11 (UX-035) opt-in stateful tenant world; absent = historical
   *  mock behaviour, so older specs are unaffected. */
  b11?: B11World;
  /** Owner identity for /access/me + /tenants/me (default false). */
  isOwner?: boolean;
  /** Own-domain host resolution: GET /domains/current answers this
   *  slug (custom-domain canonical routes /menu|checkout|…). */
  customDomainSlug?: string;
  codCollected?: boolean;
  delivered?: boolean;
  codCalls?: string[];
  codCollectBody?: Record<string, unknown>;
  mustChangePassword?: boolean;
  /** Customer policies (checkpoint surface): published flags ride the
   *  public profile and the documents serve at /s/shop/policies/*.
   *  Absent = nothing published (profile flags false, documents 404),
   *  the historical mock behaviour. */
  customerPolicies?: {
    privacyPublished?: boolean;
    termsPublished?: boolean;
    /** Live terms identity overrides — a spec mutates these mid-journey
     *  to model the shop republishing (stale-hash 409 re-consent). */
    termsVersion?: number;
    termsSha?: string;
    termsContent?: string;
    /** Stateful management world for the editor journeys: draft /
     *  publish / unpublish / restore / history against the contract
     *  shapes. Seeded with Privacy published v2 (+v1 history, newer
     *  draft) and Terms unpublished. */
    management?: boolean;
    /** Next draft save answers 409 store.policy_conflict once. */
    conflictOnce?: boolean;
    /** Management calls the editor made, "METHOD path" lines. */
    calls?: string[];
  };
  /** Accepted table orders + every table-order attempt (consent
   *  enforcement journeys assert both). */
  tableOrders?: Record<string, unknown>[];
  /** Guest table ordering paused (validate orderingPaused). */
  tableOrderingPaused?: boolean;
  /** Table QR calls recorded: "METHOD path" for print-same/pause journeys. */
  tableQrCalls?: string[];
  tableOrderAttempts?: Record<string, unknown>[];
  /** Phone alerts (Notifications/FCM): status payload override for the
   *  settings card journeys. Absent = provider not configured, the
   *  honest default world. */
  pushStatus?: Record<string, unknown>;
  /** Store customization (Phase 0+1): theme config state + public
   *  profile overrides (social/announcement/email/logo/cover/theme). */
  customization?: {
    config: { draft: unknown; published: unknown; updatedAtUtc?: string | null };
    profile?: Record<string, unknown>;
    calls?: { method: string; path: string; body: Record<string, unknown> }[];
  };
  /** Google sign-in (mock OIDC journey): absent = runtime config does
   *  not enable Google, so no button renders anywhere. */
  google?: {
    connected?: boolean;
    hasPassword?: boolean;
    /** complete answers check-email instead of a session. */
    checkEmail?: boolean;
    completeBodies?: Record<string, unknown>[];
    linkBodies?: Record<string, unknown>[];
  };
}

/** Published customer-policy documents, exact public contract shape:
 *  numeric kind (0 Privacy, 1 Terms — the API has no string enum
 *  converter) + version/content/sha/published, no internal version
 *  id on the wire. */
export const mockPrivacyPolicy = {
  kind: 0,
  version: 1,
  content: "We use your phone number only to handle your order.",
  contentSha256: "privacy-sha-1",
  publishedAtUtc: "2026-12-20T08:00:00Z",
};
export const mockOrderingTerms = {
  kind: 1,
  version: 2,
  content: "Please check your order when it arrives. Cash on delivery.",
  contentSha256: "terms-sha-2",
  publishedAtUtc: "2026-12-20T08:00:00Z",
};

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
  "/catalog/", "/orders", "/delivery/", "/printing/", "/feature-flags/", "/media/", "/qr/", "/onboarding/", "/domains/",
  "/notifications/", "/platform/", "/health", "/runtime-config",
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
    if (path === "/runtime-config") {
      if (!state.google) return route.continue();
      return json({
        platformHosts: ["127.0.0.1"],
        google: {
          enabled: true,
          clientId: "1234567890-abcdef.apps.googleusercontent.com",
        },
      });
    }
    if (path === "/identity/auth/google/pending" && state.google) {
      return json({
        email: "owner@gmail.com",
        displayName: "Owner",
        emailConfirmedByGoogle: true,
      });
    }
    if (path === "/identity/auth/google/complete" && state.google) {
      state.google.completeBodies = [...(state.google.completeBodies ?? []), requestBody()];
      if (state.google.checkEmail)
        return json({
          outcome: "check-email",
          emailConfirmationRequired: true,
          rememberMe: true,
          accessToken: null,
          accessTokenExpiresAt: null,
          user: null,
          returnTo: null,
        });
      state.cookieSession = true;
      state.cookieRememberMe = true;
      state.tenantCookieValue = nextCookieValue("tenant-refresh");
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: {
          "set-cookie": refreshCookie("dk_refresh", "/identity/auth", true, state.tenantCookieValue),
        },
        body: JSON.stringify({
          outcome: "signed-in",
          emailConfirmationRequired: false,
          rememberMe: true,
          accessToken: unscopedToken,
          accessTokenExpiresAt: accessTokenExpiresAt(),
          user: mockUser(state),
          returnTo: "/app",
        }),
      });
    }
    if (path === "/identity/auth/google/status" && state.google) {
      return json({
        enabled: true,
        linked: !!state.google.connected,
        connected: !!state.google.connected,
        email: state.google.connected ? "owner@gmail.com" : null,
        linkedAtUtc: state.google.connected ? "2026-12-21T00:00:00Z" : null,
        hasPassword: state.google.hasPassword !== false,
      });
    }
    if (path === "/identity/auth/google/link" && state.google) {
      state.google.linkBodies = [...(state.google.linkBodies ?? []), requestBody()];
      if (req.method() === "DELETE") {
        state.google.connected = false;
        state.cookieSession = false;
        return json({ connected: false, sessionsRevoked: true });
      }
      return json({
        startUrl: "/identity/auth/google/start?intent=link",
      });
    }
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
    if (state.customization && path.startsWith("/store/storefront-config")) {
      const c = state.customization;
      (c.calls ??= []).push({ method: req.method(), path, body: requestBody() });
      if (path === "/store/storefront-config" && req.method() === "GET") return json(c.config);
      if (path === "/store/storefront-config/draft" && req.method() === "PUT") {
        c.config = { ...c.config, draft: requestBody().config };
        return json({});
      }
      if (path === "/store/storefront-config/publish" && req.method() === "POST") {
        c.config = { ...c.config, published: c.config.draft };
        return json({});
      }
    }
    // Empty management read for journeys that only pass through the
    // policies tab. Must not shadow the stateful management handler
    // below, and must carry the full wire shape (numeric kind, draft
    // stamp, history) or the editor crashes rendering it.
    if (
      path === "/store/customer-policies" &&
      req.method() === "GET" &&
      !state.customerPolicies?.management
    ) {
      const doc = (kind: 0 | 1) => ({
        kind,
        draftContent: null,
        draftUpdatedAtUtc: null,
        draftConcurrencyStamp: "00000000-0000-0000-0000-000000000000",
        published: null,
        hasDraftChanges: false,
        history: [],
      });
      return json({ privacyPolicy: doc(0), orderingTerms: doc(1) });
    }
    if (state.b11 && b11Handle(state.b11, path, req.method(), requestBody, json, problem, url.search)) return;
    if (path === "/tenants/me") {
      return json([{ tenantId: "t1", tenantName: "Test Foods", isOwner: state.isOwner === true, isDefault: true }]);
    }
    if (path === "/access/me") {
      return json({
        isMember: true,
        isOwner: state.isOwner === true,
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
          // Real lifecycle vocabulary (Draft/Active/Suspended/Closed),
          // never the display word "Open".
          status: "Active",
          isMain: true,
          accessLevel: "tenant",
          roles: ["Cashier"],
          permissions: state.permissions,
        },
      ]);
    }
    if (path === "/orders/notifications/unread-count") return json(0);
    if (path === "/orders/counts")
      return json({ pendingConfirmation: 0, confirmed: 0, preparing: 0, ready: 1, completed: 0, rejected: 0, cancelled: 0, needsCheck: 0 });
    if (path === "/subscription/current") {
      return problem(404, "subscription.not_found", "No current subscription was found.");
    }
    if (path === "/subscription/kitchen-board-access") return json({ state: "included" });
    if (path === "/subscription/default-assignment/retry" && req.method() === "POST")
      return json({ assignmentState: "setup_pending", message: null });
    if (path === "/platform/subscription/default-plan")
      return json({
        current: null, eligiblePlans: [], history: [],
        attention: { assignmentFailures: [], planLessTenantCount: 0 },
      });
    if (path === "/subscription/plans" && req.method() === "POST")
      return problem(400, "subscription.self_selection_retired", "Initial plan selection is retired.");
    if (path.startsWith("/subscription/plans")) return json({ items: [], totalCount: 0 });
    if (path === "/onboarding/status") {
      return json({ stage: "create_business", emailConfirmed: true, preferredTenantId: null, tenants: [] });
    }
    if (path.startsWith("/store/customer-policies") && state.customerPolicies?.management) {
      const cp = state.customerPolicies;
      type MgmtVersion = { version: number; content: string; contentSha256: string; publishedAtUtc: string };
      // Real wire shape: kind is numeric (0 Privacy, 1 Terms) and
      // the draft stamp is always a string — the all-zero Guid
      // when no draft row exists yet, a Guid-shaped stamp after.
      type MgmtDoc = {
        kind: 0 | 1; draftContent: string | null; draftUpdatedAtUtc: string | null;
        draftConcurrencyStamp: string; published: MgmtVersion | null;
        versions: MgmtVersion[]; stampSeq: number;
      };
      const ZERO_STAMP = "00000000-0000-0000-0000-000000000000";
      const nextStamp = (doc: MgmtDoc) =>
        `00000000-0000-4000-8000-${String(++doc.stampSeq).padStart(12, "0")}`;
      const store = cp as typeof cp & { mgmt?: Record<string, MgmtDoc> };
      store.mgmt ??= {
        PrivacyPolicy: {
          kind: 0,
          draftContent: "Draft privacy words not yet live.",
          draftUpdatedAtUtc: "2026-12-21T08:00:00Z",
          draftConcurrencyStamp: "11111111-1111-4111-8111-111111111111",
          published: { version: 2, content: "Published privacy words version two.", contentSha256: "privacy-sha-2".padEnd(64, "b"), publishedAtUtc: "2026-12-20T08:00:00Z" },
          versions: [
            { version: 1, content: "Published privacy words version one.", contentSha256: "privacy-sha-1".padEnd(64, "a"), publishedAtUtc: "2026-12-19T08:00:00Z" },
            { version: 2, content: "Published privacy words version two.", contentSha256: "privacy-sha-2".padEnd(64, "b"), publishedAtUtc: "2026-12-20T08:00:00Z" },
          ],
          stampSeq: 1,
        },
        OrderingTerms: {
          kind: 1, draftContent: null, draftUpdatedAtUtc: null,
          draftConcurrencyStamp: ZERO_STAMP, published: null, versions: [], stampSeq: 0,
        },
      };
      const docs = store.mgmt;
      const view = (doc: MgmtDoc) => ({
        kind: doc.kind,
        draftContent: doc.draftContent,
        draftUpdatedAtUtc: doc.draftUpdatedAtUtc,
        draftConcurrencyStamp: doc.draftConcurrencyStamp,
        hasDraftChanges:
          doc.draftContent !== null &&
          doc.draftContent.trim() !== (doc.published?.content.trim() ?? ""),
        published: doc.published,
        history: doc.versions.map((v) => ({
          version: v.version,
          contentSha256: v.contentSha256,
          publishedAtUtc: v.publishedAtUtc,
          isCurrent: doc.published?.version === v.version,
        })),
      });
      const syncPublic = (doc: MgmtDoc) => {
        if (doc.kind === 0) cp.privacyPublished = !!doc.published;
        else {
          cp.termsPublished = !!doc.published;
          if (doc.published) {
            cp.termsVersion = doc.published.version;
            cp.termsSha = doc.published.contentSha256;
            cp.termsContent = doc.published.content;
          }
        }
      };
      (cp.calls ??= []).push(`${req.method()} ${path}`);
      if (path === "/store/customer-policies")
        return json({ privacyPolicy: view(docs.PrivacyPolicy!), orderingTerms: view(docs.OrderingTerms!) });
      const match = /^\/store\/customer-policies\/(PrivacyPolicy|OrderingTerms)\/(draft|publish|unpublish|restore|versions\/(\d+))$/.exec(path);
      if (!match) return problem(404, "not_found", "Not found in mock API.");
      const doc = docs[match[1]!]!;
      const action = match[2]!;
      const body = requestBody();
      if (action === "draft") {
        if (cp.conflictOnce) {
          cp.conflictOnce = false;
          return problem(409, "store.policy_conflict", "The draft changed.");
        }
        if (body.expectedConcurrencyStamp !== doc.draftConcurrencyStamp)
          return problem(409, "store.policy_conflict", "The draft changed.");
        // Server normalization: CRLF/CR to LF, then trim.
        doc.draftContent = String(body.content ?? "")
          .replace(/\r\n/g, "\n")
          .replace(/\r/g, "\n")
          .trim();
        doc.draftUpdatedAtUtc = new Date().toISOString();
        doc.draftConcurrencyStamp = nextStamp(doc);
        return json(view(doc));
      }
      if (action === "publish") {
        if (body.expectedConcurrencyStamp !== doc.draftConcurrencyStamp)
          return problem(409, "store.policy_conflict", "The draft changed.");
        const content = (doc.draftContent ?? "").trim();
        if (/\[[^\]]*\]|\{\{|\}\}/.test(content))
          return problem(400, "store.policy_placeholder", "Placeholder prompts remain.");
        if (doc.published && doc.published.content.trim() === content)
          return json({
            ...doc.published,
            kind: doc.kind,
            unchanged: true,
            draftConcurrencyStamp: doc.draftConcurrencyStamp,
          });
        const version = (doc.versions.at(-1)?.version ?? 0) + 1;
        const published: MgmtVersion = {
          version,
          content,
          contentSha256: `${doc.kind}-sha-${version}`.padEnd(64, "c"),
          publishedAtUtc: new Date().toISOString(),
        };
        doc.versions.push(published);
        doc.published = published;
        doc.draftConcurrencyStamp = nextStamp(doc);
        syncPublic(doc);
        return json({
          ...published,
          kind: doc.kind,
          unchanged: false,
          draftConcurrencyStamp: doc.draftConcurrencyStamp,
        });
      }
      if (action === "unpublish") {
        if (!doc.published)
          return problem(409, "store.policy_not_published", "Not published.");
        doc.published = null;
        syncPublic(doc);
        return json(view(doc));
      }
      if (action === "restore") {
        const target = doc.versions.find((v) => v.version === Number(body.version));
        if (!target) return problem(404, "store.policy_version_not_found", "No such version.");
        doc.published = target;
        syncPublic(doc);
        return json(view(doc));
      }
      const target = doc.versions.find((v) => v.version === Number(match[3]));
      return target
        ? json({
            ...target,
            kind: doc.kind,
            isCurrent: doc.published?.version === target.version,
          })
        : problem(404, "store.policy_version_not_found", "No such version.");
    }
    if (path === "/store") return problem(404, "store.not_found", "This tenant has no store yet.");
    if (path === "/s/shop") {
      return json({
        ...shopProfile,
        ...(state.customization?.profile ?? {}),
        hasPublishedPrivacyPolicy: !!state.customerPolicies?.privacyPublished,
        hasPublishedOrderingTerms: !!state.customerPolicies?.termsPublished,
      });
    }
    if (path === "/s/shop/branches") return json(shopProfile.branches);
    if (path === "/s/shop/policies/privacy" || path === "/s/shop/policies/terms") {
      const kind = path.endsWith("/privacy") ? "PrivacyPolicy" : "OrderingTerms";
      const mgmt = (
        state.customerPolicies as
          | { mgmt?: Record<string, { kind: 0 | 1; published: object | null }> }
          | undefined
      )?.mgmt?.[kind];
      if (mgmt)
        return mgmt.published
          ? json({ kind: mgmt.kind, ...mgmt.published })
          : problem(404, "store.policy_not_found", "Not published.");
      const published =
        kind === "PrivacyPolicy"
          ? state.customerPolicies?.privacyPublished
          : state.customerPolicies?.termsPublished;
      if (!published)
        return problem(404, "store.policy_not_found", "Not published.");
      return json(
        kind === "PrivacyPolicy"
          ? mockPrivacyPolicy
          : {
              ...mockOrderingTerms,
              version: state.customerPolicies?.termsVersion ?? mockOrderingTerms.version,
              content: state.customerPolicies?.termsContent ?? mockOrderingTerms.content,
              contentSha256:
                state.customerPolicies?.termsSha ?? mockOrderingTerms.contentSha256,
            },
      );
    }
    // Table/QR ordering model: validate carries the published-policy
    // flags + terms identity, policy content serves by token alone,
    // and table orders enforce consent exactly like the backend —
    // published terms need accept + current hash (400
    // terms_acceptance_required / 409 terms_changed), unpublished
    // sends false/null and places.
    if (path === "/qr/table/validate") {
      const terms = !!state.customerPolicies?.termsPublished;
      return json({
        storeSlug: "shop",
        storeName: "Shop",
        branchName: "Main",
        branchCode: "main",
        tableName: "Table 4",
        sectionName: "Family hall",
        sessionStatus: "Open",
        hasOpenSession: true,
        taxRatePercent: 0,
        serviceChargeRatePercent: 0,
        verification: { policy: "qr_only", areaMode: "disabled", maxAccuracyMeters: 100 },
        activationMode: "scan_and_order",
        isOpen: true,
        dineInAvailable: true,
        orderingPaused: !!state.tableOrderingPaused,
        hasPublishedOrderingTerms: terms,
        orderingTermsVersion: terms
          ? (state.customerPolicies?.termsVersion ?? mockOrderingTerms.version)
          : null,
        orderingTermsContentSha256: terms
          ? (state.customerPolicies?.termsSha ?? mockOrderingTerms.contentSha256)
          : null,
        hasPublishedPrivacyPolicy: !!state.customerPolicies?.privacyPublished,
      });
    }
    if (path === "/qr/table/menu") return json(shopMenu);
    if (path === "/qr/table/policy") {
      const kind = requestBody().kind;
      if (kind === "privacy") {
        return state.customerPolicies?.privacyPublished
          ? json({
              kind: "privacy",
              version: mockPrivacyPolicy.version,
              content: mockPrivacyPolicy.content,
              contentSha256: mockPrivacyPolicy.contentSha256,
              publishedAtUtc: mockPrivacyPolicy.publishedAtUtc,
            })
          : problem(404, "store.qr_invalid", "This table code could not be verified.");
      }
      return state.customerPolicies?.termsPublished
        ? json({
            kind: "terms",
            version: state.customerPolicies.termsVersion ?? mockOrderingTerms.version,
            content: state.customerPolicies.termsContent ?? mockOrderingTerms.content,
            contentSha256:
              state.customerPolicies.termsSha ?? mockOrderingTerms.contentSha256,
            publishedAtUtc: mockOrderingTerms.publishedAtUtc,
          })
        : problem(404, "store.qr_invalid", "This table code could not be verified.");
    }
    if (path === "/qr/table/orders") {
      const body = requestBody();
      (state.tableOrderAttempts ??= []).push(body);
      if (state.customerPolicies?.termsPublished) {
        // Backend order: hash first (409), then acceptance (400).
        const currentSha =
          state.customerPolicies.termsSha ?? mockOrderingTerms.contentSha256;
        if (body.acceptedTermsContentSha256 !== currentSha)
          return problem(409, "orders.terms_changed", "The Ordering Terms changed.");
        if (body.acceptOrderingTerms !== true)
          return problem(
            400,
            "orders.terms_acceptance_required",
            "Please agree to the Ordering Terms.",
          );
      }
      (state.tableOrders ??= []).push(body);
      return json({
        orderNumber: "DK-T-1",
        status: 0,
        accessToken: "xY9-_aB3xY9-_aB3xY9-_aB3xY9-_aB3xY9-_aB3xY9",
      });
    }
    if (path === "/qr/table/bill") {
      const placed = (state.tableOrders?.length ?? 0) > 0;
      return json({
        status: "Open",
        orders: placed ? [{ orderNumber: "DK-T-1", status: 0, total: 450 }] : [],
        subtotal: placed ? 450 : 0,
        total: placed ? 450 : 0,
        outstandingAmount: placed ? 450 : 0,
      });
    }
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
    if (path === "/orders/o1/transition") {
      // COD finish-order third step: complete after collect + delivered.
      const body = (req.postDataJSON() ?? {}) as { targetStatus?: number };
      if (body.targetStatus === 4 && !state.codCollected)
        return problem(409, "orders.cod_not_collected", "Cash on delivery has not been collected.");
      (state.codCalls ??= []).push("completed");
      return json({ id: "o1", orderNumber: "DK-1", status: 4 });
    }
    if (path === "/domains/current") {
      if (state.customDomainSlug) return json({ slug: state.customDomainSlug });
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
        items: [{ id: "b1", name: "Main", code: "main", status: "Active", isMain: true }],
        totalCount: 1,
      });
    // Branch summaries: bare array (GET /store/branches/summary).
    if (path === "/store/branches/summary")
      return json([{ id: "b1", name: "Main", code: "main", status: "Active", isMain: true }]);
    // printing.enabled release flag: on in the general mock world.
    if (path === "/feature-flags/evaluated") {
      return json({
        tenantId: "t1", environment: "Production", generation: 1,
        flags: { "printing.enabled": true },
      });
    }
    // Printing module (D-173): branch policy defaults (printing on)
    // for journeys that do not exercise the settings form.
    const printSettingsMatch = /^\/printing\/branches\/([^/]+)\/settings$/.exec(path);
    if (printSettingsMatch) {
      const body = req.method() === "PUT" ? requestBody() : {};
      return json({
        branchId: printSettingsMatch[1],
        receiptPrintingEnabled: body.receiptPrintingEnabled !== false,
        kitchenPrintingEnabled: body.kitchenPrintingEnabled !== false,
        showLogoOnReceipt: body.showLogoOnReceipt !== false,
        receiptFooterText: (body.receiptFooterText as string | null) ?? null,
      });
    }
    // Phone alerts (Notifications/FCM): status is state-driven for the
    // card journeys; device/test/preference calls answer the frozen
    // contract shapes. Default world: provider not configured.
    if (path === "/notifications/push/status" || path === "/platform/notifications/push/status") {
      return json(
        state.pushStatus ?? {
          configured: false, flagEnabled: false, entitled: false,
          thisDeviceRegistered: false, deviceCount: 0,
          preferences: [], eligibleCategories: [], firebase: null,
        },
      );
    }
    if (path.endsWith("/notifications/devices/test")) {
      return json({ status: "accepted" });
    }
    if (path.endsWith("/notifications/devices") || path.endsWith("/notifications/devices/deregister")) {
      return json({ deviceId: "dev-1", status: "active" });
    }
    if (path.endsWith("/notifications/preferences")) {
      const body = requestBody();
      return json([{ category: body.category, enabled: body.enabled, mandatory: false }]);
    }
    // Anything else the shell probes: honest empty/404, never a hang.
    return problem(404, "not_found", "Not found in mock API.");
  });
}

export async function signIn(page: Page): Promise<void> {
  await page.getByLabel(/Email or mobile number/).fill("owner@example.com");
  await page.getByLabel(/^Password/).fill("correct-horse-10");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

/**
 * B11 (UX-035) stateful tenant world for the revenue/RBAC journeys:
 * staff new order, kitchen, menu import confirm, assigned plan + payment
 * submit, employee create, and the full 9-step onboarding.
 *
 * MOCK-API LIMITS (read before trusting a green run): this is an
 * in-memory fake shaped from the FE DTOs/component-test fixtures. It
 * proves browser wiring — screens, labels, confirm gates, request
 * bodies, navigation — and nothing about the real backend: no
 * authorization, entitlement, validation, pricing, idempotency or
 * persistence truth. Those stay with the backend suites. Money totals
 * here are echoed, never computed like the server.
 */
type Dict = Record<string, unknown>;

export interface B11World {
  calls: { method: string; path: string; body: Dict }[];
  businessName: string | null;
  store: Dict | null;
  branches: Dict[];
  hoursWeekly: Dict[];
  delivery: Dict;
  subscription: Dict | null;
  invoices: Dict[];
  payments: Dict[];
  menu: { isPublished: boolean; sections: Dict[]; items: Dict[] } | null;
  products: Dict[];
  kitchenOrders: Dict[];
  staffOrder: Dict | null;
  importSession: { session: Dict; rows: Dict[] } | null;
  employees: Dict[];
  /** Printing module branch policy (defaults: printing on). */
  printSettings: Dict;
  /** printing.enabled flag verdict for this business (default on;
   *  set false for the born-dark / emergency-stop journeys). */
  printingEnabled: boolean;
  /** kitchen.display verdict (default included). */
  kitchenBoardState?: string;
  /** Business-creation assignment override (setup_pending journey). */
  assignmentState?: string;
  /** Platform default-plan state + recorded PUT bodies. */
  defaultPlan?: Dict;
  /** Prices easy world (2027-01-02): branch differences state. */
  branchOverrides?: Dict[];
  modifierGroups?: Dict[];
  branchModifierOverrides?: Dict[];
  branchVariantOverrides?: Dict[];
  productVariants?: Record<string, Dict[]>;
}

const B11_ENTITLEMENTS = [
  { featureKey: "store.max_branches", numericValue: 3 },
  { featureKey: "store.max_employees_per_branch", numericValue: 5 },
  { featureKey: "store.digital_menu", booleanValue: true },
  { featureKey: "ordering.takeaway", booleanValue: true },
  { featureKey: "ordering.delivery", booleanValue: true },
  { featureKey: "ordering.dine_in", booleanValue: true },
  { featureKey: "ordering.whatsapp", booleanValue: true },
  { featureKey: "store.custom_domain", booleanValue: true },
  { featureKey: "storefront.customization", booleanValue: true },
];

const b11Branch = (over: Dict = {}): Dict => ({
  id: "b1", name: "Main Branch", code: "main", isMain: true,
  phone: "0300 1234567", whatsAppNumber: "0300 1234567", email: null,
  address: {
    country: "PK", province: "Punjab", district: "Lahore", city: "Lahore",
    locality: null, street: "Main Road", building: null, landmark: null, postalCode: null,
  },
  latitude: 31.5, longitude: 74.3, timezone: "Asia/Karachi",
  dineInEnabled: true, takeawayEnabled: true, whatsAppOrderingEnabled: true,
  cashAtCounterEnabled: true, cashOnDeliveryEnabled: true,
  status: 1, ...over,
});

const b11Store = (over: Dict = {}): Dict => ({
  id: "s1", name: "Shop", slug: "shop", descriptionShort: null, descriptionFull: null,
  phone: "0300 1234567", whatsAppNumber: "0300 1234567", email: null, websiteUrl: null,
  isPublic: true, status: 1, defaultCurrency: "PKR", defaultLocale: "en-PK",
  businessType: null, ...over,
});

const b11Subscription = (over: Dict = {}): Dict => ({
  id: "sub1", planId: "plan1", planVersionId: "ver1", planName: "Starter",
  planVersion: 1, status: 2, billingCycle: 0, agreedPrice: 1500, currency: "PKR",
  startsAtUtc: new Date(Date.now() - 86400000).toISOString(),
  currentPeriodEndsAtUtc: new Date(Date.now() + 29 * 86400000).toISOString(),
  graceExtensionDays: 0, entitlements: B11_ENTITLEMENTS, ...over,
});

/** Entitled, open shop with a published menu — the staff journeys. */
export function b11World(over: Partial<B11World> = {}): B11World {
  return {
    calls: [],
    businessName: "Khan Foods",
    store: b11Store(),
    branches: [b11Branch()],
    hoursWeekly: [0, 1, 2, 3, 4, 5, 6].map((day) => ({
      day, intervals: [{ opensAt: "09:00:00", closesAt: "23:00:00" }],
    })),
    delivery: {
      branchId: "b1", enabled: false, deliveryFeeAmount: 0, deliveryRadiusKm: null,
      deliveryAreaType: "radius", deliveryPolygon: null,
      branchLatitude: 31.5, branchLongitude: 74.3,
    },
    subscription: b11Subscription(),
    invoices: [{
      id: "inv1", number: "INV-1", subscriptionId: "sub1",
      issuedAtUtc: new Date().toISOString(), dueAtUtc: new Date(Date.now() + 14 * 86400000).toISOString(),
      periodStartUtc: new Date().toISOString(), periodEndUtc: new Date(Date.now() + 30 * 86400000).toISOString(),
      currency: "PKR", subtotal: 1500, total: 1500, paid: 0, outstanding: 1500,
      status: 1, lines: [{ description: "Starter monthly", quantity: 1, unitPrice: 1500, amount: 1500 }],
    }],
    payments: [],
    menu: {
      isPublished: true,
      sections: [{ id: "sec1", menuId: "menu1", name: "Burgers", displayOrder: 0, isActive: true }],
      items: [{
        id: "item1", menuId: "menu1", sectionId: "sec1", productId: "p1",
        productName: "Zinger Burger", productIsActive: true, displayOrder: 0,
        price: 450, resolvedPrice: 450, displayPrice: 450, currency: "PKR",
        isAvailable: true, dineIn: true, takeaway: true, whatsAppOrdering: true, delivery: true,
      }],
    },
    products: [{ id: "p1", name: "Zinger Burger", basePrice: 450, isActive: true, currency: "PKR" }],
    kitchenOrders: [
      {
        id: "ko1", orderNumber: "DK-main-101", orderType: 0, status: 1,
        customerName: "Guest One", notes: null, createdAtUtc: new Date().toISOString(),
        items: [{ id: "ki1", menuItemId: "item1", productName: "Zinger Burger", quantity: 2, unitPrice: 450, lineTotal: 900, modifiers: [] }],
      },
      {
        id: "ko2", orderNumber: "DK-main-102", orderType: 0, status: 2,
        customerName: "Guest Two", notes: "Less spicy", createdAtUtc: new Date().toISOString(),
        items: [{ id: "ki2", menuItemId: "item1", productName: "Zinger Burger", quantity: 1, unitPrice: 450, lineTotal: 450, modifiers: [] }],
      },
    ],
    staffOrder: null,
    importSession: null,
    printSettings: {
      branchId: "b1", receiptPrintingEnabled: true,
      kitchenPrintingEnabled: true, showLogoOnReceipt: true,
      receiptFooterText: null,
    },
    printingEnabled: true,
    employees: [{
      userId: "u1", displayName: "Owner", email: "owner@example.com", mobile: "03001234567",
      status: "active", isOwner: true,
      branches: [{ branchId: "b1", branchName: "Main Branch", roles: [{ id: "r-owner", name: "Owner" }] }],
    }],
    ...over,
  };
}

/** Brand-new owner: nothing exists yet — the 8-step onboarding journey. */
export function b11OnboardingWorld(): B11World {
  return b11World({
    businessName: null,
    store: null,
    branches: [],
    hoursWeekly: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, intervals: [] })),
    subscription: null,
    invoices: [],
    menu: { isPublished: false, sections: [], items: [] },
    products: [],
    kitchenOrders: [],
    employees: [],
  });
}

const B11_PLANS = [{
  id: "plan1", code: "STARTER", name: "Starter", description: "For small shops",
  monthlyPrice: 1500, annualPrice: 15000, currency: "PKR", trialDays: 14,
  recommended: true, publishedVersionId: "ver1", entitlements: B11_ENTITLEMENTS,
}];

const B11_ROLES = [
  { id: "r-cashier", name: "Cashier", permissions: ["orders.view", "orders.create"], memberCount: 0, concurrencyStamp: "s1" },
  { id: "r-waiter", name: "Waiter", permissions: ["orders.view"], memberCount: 0, concurrencyStamp: "s1" },
  { id: "r-kitchen", name: "Kitchen", permissions: ["kitchen.view", "kitchen.update"], memberCount: 0, concurrencyStamp: "s1" },
];

/** Returns true when the B11 world owns the path. Anything else falls
 *  through to the historical mock handlers untouched. */
function b11Handle(
  w: B11World,
  path: string,
  method: string,
  requestBody: () => Dict,
  json: (body: unknown, status?: number) => Promise<void>,
  problem: (status: number, code: string, detail: string) => Promise<void>,
  search = "",
): boolean {
  const body = method === "GET" ? {} : requestBody();
  const done = (value: unknown, status = 200) => { void json(value, status); return true; };
  const fail = (status: number, code: string, detail: string) => { void problem(status, code, detail); return true; };
  const pageOf = (items: unknown[]) => ({ items, totalCount: items.length, page: 1, pageSize: 50 });
  const record = () => w.calls.push({ method, path, body });

  // --- onboarding ---------------------------------------------------
  if (path === "/onboarding/status") {
    return done({
      stage: w.businessName ? "setup" : "create_business",
      emailConfirmed: true,
      preferredTenantId: w.businessName ? "t1" : null,
      tenants: w.businessName
        ? [{ id: "t1", name: w.businessName, status: "Active", isOwner: true }]
        : [],
    });
  }
  if (path === "/onboarding/business" && method === "POST") {
    record();
    w.businessName = String(body.name ?? "");
    if (w.assignmentState === "setup_pending") {
      return done({
        tenantId: "t1", name: w.businessName, subscriptionStarted: false,
        assignmentState: "setup_pending", planName: null, subscriptionStatus: null,
        amountDue: null, currency: "PKR", periodEndsAtUtc: null,
        message: "Your plan is being set up.",
        accessToken: scopedToken, accessTokenExpiresAt: accessTokenExpiresAt(),
      });
    }
    // Default plan auto-assigned (owner 2026-12-28): free Starter on.
    w.subscription = b11Subscription({ status: 2, agreedPrice: 0 });
    return done({
      tenantId: "t1", name: w.businessName, subscriptionStarted: true,
      assignmentState: "assigned", planName: "Starter", subscriptionStatus: "Active",
      amountDue: 0, currency: "PKR",
      periodEndsAtUtc: (w.subscription as Dict).currentPeriodEndsAtUtc,
      message: null,
      accessToken: scopedToken, accessTokenExpiresAt: accessTokenExpiresAt(),
    });
  }

  // --- access -----------------------------------------------------
  if (path === "/access/my-branches" && method === "GET") {
    return done(w.branches.map((b) => ({
      branchId: b.id,
      name: b.name,
      status: "Active",
      isMain: !!b.isMain,
      accessLevel: "tenant",
      roles: ["Owner"],
      permissions: [],
    })));
  }

  // --- store / branches ---------------------------------------------
  if (path === "/store" && method === "GET") {
    return w.store ? done(w.store) : fail(404, "store.not_found", "This tenant has no store yet.");
  }
  if (path === "/store" && method === "POST") {
    record();
    w.store = b11Store({
      name: String(body.name ?? "Shop"), slug: String(body.slug ?? "shop"),
      phone: null, whatsAppNumber: null, status: 0,
    });
    return done(w.store);
  }
  if (path === "/store/profile" && method === "PUT") {
    record();
    if (w.store) w.store = { ...w.store, ...body };
    return done(w.store ?? {});
  }
  if (path === "/store/slug" && method === "POST") {
    record();
    if (w.store) w.store = { ...w.store, slug: body.slug };
    return done(w.store ?? {});
  }
  if (path === "/store/activate" && method === "POST") {
    record();
    if (w.store) w.store = { ...w.store, status: 1 };
    return done(w.store ?? {});
  }
  if (path === "/store/onboarding/ensure-store-with-main-branch" && method === "POST") {
    // J-02 exactly-once ensure: existing store/main branch come back
    // as-is; missing pieces are created once, never duplicated.
    record();
    const storeCreated = !w.store;
    if (!w.store) {
      w.store = b11Store({
        name: String(body.name ?? "Shop"), slug: String(body.slug ?? "shop"),
        phone: null, whatsAppNumber: null, status: 0,
      });
    }
    let mainBranch = w.branches.find((b) => b.isMain) ?? w.branches[0];
    const branchCreated = !mainBranch;
    if (!mainBranch) {
      mainBranch = b11Branch({
        name: String(body.branchName ?? "Main Branch"),
        phone: null, whatsAppNumber: null,
        latitude: null, longitude: null,
        dineInEnabled: false, takeawayEnabled: false, whatsAppOrderingEnabled: false,
        status: 0,
      });
      w.branches = [mainBranch];
    }
    return done({ store: w.store, mainBranch, storeCreated, branchCreated });
  }
  if (path === "/store/branches" && method === "GET") return done(pageOf(w.branches));
  // Branch summaries: bare array (GET /store/branches/summary) —
  // must answer before the /store/branches/:id match below.
  if (path === "/store/branches/summary" && method === "GET")
    return done(w.branches.map((b) => ({
      id: b.id, name: b.name, code: b.code, status: b.status, isMain: b.isMain,
    })));
  if (path === "/store/branches" && method === "POST") {
    record();
    const branch = b11Branch({
      name: String(body.name ?? "Main Branch"),
      phone: (body.phone as string | null) ?? null,
      whatsAppNumber: (body.whatsAppNumber as string | null) ?? null,
      address: (body.address as Dict) ?? b11Branch().address,
      latitude: (body.latitude as number | null) ?? null,
      longitude: (body.longitude as number | null) ?? null,
      dineInEnabled: false, takeawayEnabled: false, whatsAppOrderingEnabled: false,
      status: 0,
    });
    w.branches = [branch];
    return done(branch);
  }
  if (path === "/feature-flags/evaluated") {
    return done({
      tenantId: "t1", environment: "Production", generation: 1,
      flags: { "printing.enabled": w.printingEnabled },
    });
  }
  const printSettingsMatch = /^\/printing\/branches\/([^/]+)\/settings$/.exec(path);
  if (printSettingsMatch) {
    if (method === "PUT") {
      record();
      if (typeof body.receiptFooterText === "string" && body.receiptFooterText.length > 120)
        return fail(400, "printing.validation", "Receipt footer is too long.");
      w.printSettings = { branchId: printSettingsMatch[1], ...body };
    }
    return done(w.printSettings);
  }
  const branchMatch = /^\/store\/branches\/([^/]+)(\/.*)?$/.exec(path);
  if (branchMatch) {
    const branch = w.branches.find((b) => b.id === branchMatch[1]) ?? w.branches[0];
    const rest = branchMatch[2] ?? "";
    if (rest === "/hours" && method === "GET")
      return done({ timezone: "Asia/Karachi", weekly: w.hoursWeekly, specialDates: [] });
    // Branch workspace probes: tables/sections lists (empty world),
    // dine-in verification defaults, QR state.
    if ((rest === "/tables" || rest === "/sections") && method === "GET") return done([]);
    // Table QR contract (2027-01-02): print-same never rotates,
    // replace/stop owner-only, pause/resume per table.
    const tableQr = /^\/tables\/([^/]+)\/(qr(?:\/(replace|revoke|image))?|pause-ordering|resume-ordering)$/.exec(rest);
    if (tableQr && method === "POST") {
      record();
      if (tableQr[2] === "image") return done({});
      if (tableQr[2] === "replace")
        return done({ qr: { qrVersion: 2 }, rawToken: "mock-table-token-v2" });
      if (rest.endsWith("/qr"))
        return done({ qr: { qrVersion: 1 }, rawToken: "mock-table-token-v1" });
      return done({ id: tableQr[1], orderingPaused: rest.endsWith("pause-ordering") });
    }
    if (rest === "/dine-in-verification" && method === "GET")
      return done({
        branchId: branchMatch[1], areaMode: "disabled", policy: "qr_only",
        activationMode: "scan_and_order", centerLatitude: null,
        centerLongitude: null, radiusMeters: null, polygon: null,
        maxAccuracyMeters: 100,
      });
    if (rest === "/qr" && method === "GET") return done({});
    if (rest === "/hours" && method === "PUT") {
      record();
      w.hoursWeekly = (body.days as Dict[]) ?? w.hoursWeekly;
      return done({});
    }
    if (method !== "GET") {
      record();
      if (branch) {
        if (rest === "/address") branch.address = (body.address as Dict) ?? branch.address;
        else if (rest === "/location") { branch.latitude = body.latitude; branch.longitude = body.longitude; }
        else if (rest === "/channels") Object.assign(branch, body);
        else if (rest === "/activate") branch.status = 1;
        else if (rest === "/delivery/pause") { branch.deliveryPaused = true; }
        else if (rest === "/delivery/resume") { branch.deliveryPaused = false; }
        else if (rest === "/pause") { branch.pausedAtUtc = new Date().toISOString(); branch.pausedUntilUtc = body.pausedUntilUtc ?? null; }
        else if (rest === "/resume") { branch.pausedAtUtc = null; branch.pausedUntilUtc = null; }
        else if (rest === "/close") branch.status = 3;
        else if (rest === "/reactivate" || rest === "/activate") branch.status = 1;
        else if (rest === "") Object.assign(branch, body);
      }
      return done(branch ?? {});
    }
    return done(branch ?? {});
  }
  if (/^\/delivery\/branches\/[^/]+\/settings$/.test(path)) {
    if (method === "PUT") { record(); w.delivery = { ...w.delivery, ...body }; }
    return done(w.delivery);
  }
  if (/^\/delivery\/branches\/[^/]+\/check$/.test(path) && method === "POST") {
    return done({ isAvailable: true, reasonCode: "ok", message: "", deliveryFeeAmount: 150, distanceKm: 1.2, pinRequired: true });
  }
  if (/^\/delivery\/branches\/[^/]+\/zones$/.test(path) && method === "GET") {
    return done({
      branchId: "b1", zones: [],
      allowance: { configured: true, unlimited: false, limit: 3, used: 0, overLimit: false },
      maxPolygonPoints: 100, maxZoneRadiusMeters: 100000,
    });
  }


  // --- Today / activity / live summary (2027-01-02 prototypes) -----
  if (path === "/catalog/activity/today" && method === "GET") {
    return done({
      items: [{
        id: "act1", category: "prices", title: "Price changed — Chicken Karahi",
        detail: "Customers see it now", branchName: "Thori branch",
        oldValue: "Rs 800", newValue: "Rs 850",
        actorName: "Ali Raza", actorRole: "Manager", isMine: false, isLive: true,
        risk: false, batchCount: 1, isSeen: false, isDeleted: false, occurredAtUtc: new Date().toISOString(),
      }],
      unseenCount: 1, checkCount: 0,
    });
  }
  if (path === "/catalog/activity" && method === "GET") {
    return done({
      items: [{
        id: "act1", category: "prices", title: "Price changed — Chicken Karahi",
        detail: "Customers see it now", branchName: "Thori branch",
        oldValue: "Rs 800", newValue: "Rs 850",
        actorName: "Ali Raza", actorRole: "Manager", isMine: false, isLive: true,
        risk: false, batchCount: 1, isSeen: false, isDeleted: false, occurredAtUtc: new Date().toISOString(),
      }],
      nextCursor: null,
    });
  }
  if (path === "/catalog/activity/seen" && method === "POST") { record(); return done({}); }
  if (path === "/store/business/activity" && method === "GET") {
    const item = {
      id: "ba1", source: "menu", category: "price", title: "Price changed — Chicken Karahi",
      detail: "Customers see it now", branchId: "b1", branchName: "Thori branch",
      oldValue: "Rs 800", newValue: "Rs 850", actorName: "Ali Raza", actorRole: "Manager",
      isMine: false, isLive: true, risk: false, batchCount: 1, isDeleted: false,
      operation: null, occurredAtUtc: new Date().toISOString(),
    };
    return done({
      items: [item], nextCursor: null, totalCount: 1,
      counts: { all: 1, menu: 0, shop: 0, price: 1, deleted: 0 },
      range: new URLSearchParams(search).get("range") ?? "30", sinceUtc: null,
      pageSize: Number(new URLSearchParams(search).get("pageSize") ?? 20),
    });
  }
  if (path === "/orders/today-live-summary" && method === "GET") {
    return done({
      waitingValue: 1700, averageWaitMinutes: 12, activeValue: 4200,
      codOrderCount: 2, oldestUnpaidMinutes: 25, oldestUnpaidOrderId: "o1",
      deliveryToSend: 1, deliveryOnWay: 1, deliveryOldestMinutes: 18,
      tablesEating: 2, tablesBillAsked: 1, cashCollected: 9000, bankCollected: 1500,
      branchId: new URLSearchParams(search).get("branchId"), timeZoneId: "Asia/Karachi",
    });
  }
  const moveMatch = /^\/orders\/table-sessions\/([^/]+)\/move$/.exec(path);
  if (moveMatch && method === "POST") { record(); return done({ id: moveMatch[1], tableId: body.targetTableId, concurrencyStamp: "stamp-moved" }); }


  if (path === "/store/audit" && method === "GET") {
    return done({
      items: [{
        id: "sa1", operation: "BranchHoursUpdated", entityType: "StoreBranch",
        entityId: "b1", actorId: "u1", reason: null,
        occurredAtUtc: new Date(Date.now() - 3600_000).toISOString(),
      }],
      totalCount: 1, page: 1, pageSize: 50,
    });
  }
  if (path === "/catalog/audit" && method === "GET") {
    return done({ items: [], totalCount: 0, page: 1, pageSize: 50 });
  }
  if (/^\/tenants\/(?!me$)[^/]+$/.test(path) && method === "GET") {
    return done({ id: "t1", name: "Khan Foods", status: "Active", statusReason: null });
  }
  if (/^\/tenants\/(?!me$)[^/]+$/.test(path) && method === "PUT") { record(); return done({ id: "t1", name: body.name, status: "Active" }); }

  // --- subscription / plan & bills ----------------------------------
  if (path === "/subscription/current") {
    return w.subscription
      ? done(w.subscription)
      : fail(404, "subscription.not_found", "No current subscription was found.");
  }
  if (path.startsWith("/subscription/plans") && method === "GET") return done(pageOf(B11_PLANS));
  if (path === "/subscription/plans" && method === "POST") {
    record();
    // Initial self-selection retired (owner 2026-12-28).
    return fail(400, "subscription.self_selection_retired", "Initial plan selection is retired.");
  }
  if (path === "/subscription/default-assignment/retry" && method === "POST") {
    record();
    w.subscription = b11Subscription({ status: 2, agreedPrice: 0 });
    return done({
      assignmentState: "assigned", planName: "Starter", subscriptionStatus: "Active",
      amountDue: 0, currency: "PKR",
      periodEndsAtUtc: (w.subscription as Dict).currentPeriodEndsAtUtc, message: null,
    });
  }
  if (path === "/subscription/kitchen-board-access") {
    record();
    return done({ state: w.kitchenBoardState ?? "included" });
  }
  if (path === "/platform/subscription/default-plan" && method === "GET") {
    return done(w.defaultPlan ?? {
      current: {
        planId: "plan1", planName: "Starter", versionId: "ver1", versionNumber: 1,
        price: 0, currency: "PKR", billingCycle: 0, isPrivate: false,
        eligible: true, eligibilityIssues: [], changedByName: "Admin",
        changedAtUtc: new Date().toISOString(), reason: "Quick start",
        concurrencyToken: "tok-1", commissionRatePercent: 3,
      },
      eligiblePlans: [{
        planId: "plan1", planName: "Starter", versionId: "ver1", versionNumber: 1,
        price: 0, currency: "PKR", billingCycle: 0, isPrivate: false,
        commissionRatePercent: 3,
        features: [
          { key: "store.max_branches", name: "Branches", value: 1 },
          { key: "kitchen.display", name: "Kitchen board", value: false },
        ],
      }],
      history: [],
      attention: { assignmentFailures: [], planLessTenantCount: 0 },
    });
  }
  if (path === "/platform/subscription/default-plan" && method === "PUT") {
    record();
    return done(w.defaultPlan ?? { current: null, eligiblePlans: [], history: [], attention: { assignmentFailures: [], planLessTenantCount: 0 } });
  }
  if (path === "/subscription/agreement") return done(null);
  if (path === "/subscription/billing-details" && method === "GET")
    return done({ legalName: null, shopName: w.businessName, billingEmail: null, billingMobile: null, address: null, taxNumber: null });
  if (path === "/subscription/billing-details" && method === "PUT") {
    record();
    return done({ ...body, shopName: w.businessName });
  }
  if (path === "/subscription/commission/summary")
    return done({
      currency: "PKR", enablementMode: "None", effectiveRatePercent: null,
      effectiveRateSource: "Missing", currentPeriod: null, accruedUnbilled: 0,
      outstandingCommission: 0, outstandingSubscription: 0,
      commissionCreditBalance: 0, overpaymentCreditBalance: 0,
      openExceptionCount: 0, nextStatementAtUtc: null, paused: false,
      hasCommissionHistory: false, consentRecorded: true, isTrialing: false,
    });
  if (path.startsWith("/subscription/invoices")) return done(pageOf(w.invoices));
  if (path.startsWith("/subscription/payments") && method === "GET") return done(pageOf(w.payments));
  if (path === "/subscription/payments" && method === "POST") {
    record();
    const payment = {
      id: "11111111-2222-3333-4444-555555555555", invoiceId: body.invoiceId,
      amount: body.amount, currency: "PKR", method: body.method,
      reference: body.reference, status: 0,
      paidAtUtc: body.paidAtUtc, submittedAtUtc: new Date().toISOString(),
      remarks: body.remarks ?? null,
      senderName: body.senderName ?? null,
      senderMobile: body.senderMobile ?? null,
      submissionReference: "PAY-111111112222",
    };
    w.payments = [...w.payments, payment];
    return done(payment);
  }
  if (path === "/subscription/payment-instructions") {
    return done([{
      id: "ins1", method: "BankTransfer", accountTitle: "Dastarkhwan",
      accountNumber: "PK00TEST123", instructions: "Use your bill number", active: true,
    }]);
  }
  if (path.startsWith("/subscription/alerts")) return done(pageOf([]));
  if (path.startsWith("/subscription/history")) return done(pageOf(w.subscription ? [w.subscription] : []));
  if (path.startsWith("/subscription/audit")) return done(pageOf([]));

  // --- catalog / menu / import --------------------------------------
  // Prices easy (2027-01-02): branch differences + smart batch.
  if (path === "/catalog/menus/menu1/branch-overrides" && method === "GET")
    return done(w.branchOverrides ?? []);
  const overrideMatch = /^\/catalog\/menus\/menu1\/items\/([^/]+)\/branch-overrides\/([^/]+)$/.exec(path);
  if (overrideMatch && (method === "PUT" || method === "DELETE")) {
    record();
    w.branchOverrides ??= [];
    const [, menuItemId, branchId] = overrideMatch;
    w.branchOverrides = w.branchOverrides.filter(
      (o) => !(o.menuItemId === menuItemId && o.branchId === branchId),
    );
    if (method === "PUT")
      w.branchOverrides.push({
        id: `o-${menuItemId}-${branchId}`, menuItemId, branchId,
        price: body.price ?? null, isAvailable: body.isAvailable !== false,
        concurrencyStamp: "c-new",
      });
    return done({});
  }
  if (path === "/catalog/menus/menu1/branch-differences/batch" && method === "POST") {
    record();
    w.branchOverrides ??= [];
    w.branchVariantOverrides ??= [];
    w.branchModifierOverrides ??= [];
    const target = String(body.targetBranchId);
    const snapshot = (branchId: string) => ({
      items: (w.branchOverrides ?? [])
        .filter((o) => o.branchId === branchId)
        .map((o) => ({ menuItemId: o.menuItemId, price: o.price ?? null, isAvailable: o.isAvailable !== false, soldOutUntilUtc: o.soldOutUntilUtc ?? null })),
      variants: (w.branchVariantOverrides ?? [])
        .filter((o) => o.branchId === branchId)
        .map((o) => ({ variantId: o.variantId, price: o.price })),
      modifiers: (w.branchModifierOverrides ?? [])
        .filter((o) => o.branchId === branchId)
        .map((o) => ({ modifierId: o.modifierId, priceDelta: o.priceDelta })),
    });
    const previous = snapshot(target);
    const clearTarget = () => {
      w.branchOverrides = (w.branchOverrides ?? []).filter((o) => o.branchId !== target);
      w.branchVariantOverrides = (w.branchVariantOverrides ?? []).filter((o) => o.branchId !== target);
      w.branchModifierOverrides = (w.branchModifierOverrides ?? []).filter((o) => o.branchId !== target);
    };
    const operation = Number(body.operation);
    if (operation === 0) {
      const source = String(body.sourceBranchId);
      const src = snapshot(source);
      clearTarget();
      src.items.forEach((i) => w.branchOverrides!.push({ id: `o-${i.menuItemId}-${target}`, branchId: target, ...i }));
      src.variants.forEach((v) => w.branchVariantOverrides!.push({ branchId: target, productId: "p4", ...v }));
      src.modifiers.forEach((m) => w.branchModifierOverrides!.push({ branchId: target, ...m }));
    } else if (operation === 2) {
      clearTarget();
    } else if (operation === 3) {
      const restore = (body.restore ?? {}) as Dict;
      clearTarget();
      ((restore.items as Dict[]) ?? []).forEach((i) =>
        w.branchOverrides!.push({ id: `o-${i.menuItemId}-${target}`, branchId: target, ...i }));
      ((restore.variants as Dict[]) ?? []).forEach((v) =>
        w.branchVariantOverrides!.push({ branchId: target, productId: "p4", ...v }));
      ((restore.modifiers as Dict[]) ?? []).forEach((m) =>
        w.branchModifierOverrides!.push({ branchId: target, ...m }));
    } else if (operation === 1) {
      const kind = Number(body.bulkKind);
      const value = Number(body.bulkValue);
      const adjust = (old: number) =>
        Math.max(0, Math.round((kind === 0 ? old * (1 + value / 100) : old + value) / 10) * 10);
      for (const item of w.menu?.items ?? []) {
        if (body.sectionId && item.sectionId !== body.sectionId) continue;
        const menuPrice = typeof item.price === "number" ? item.price : null;
        if (menuPrice == null) continue;
        const existing = (w.branchOverrides ?? []).find(
          (o) => o.menuItemId === item.id && o.branchId === target,
        );
        const old = typeof existing?.price === "number" ? existing.price : menuPrice;
        const next = adjust(old);
        w.branchOverrides = (w.branchOverrides ?? []).filter(
          (o) => !(o.menuItemId === item.id && o.branchId === target),
        );
        if (next !== menuPrice || existing?.isAvailable === false)
          w.branchOverrides.push({
            id: `o-${item.id}-${target}`, menuItemId: item.id, branchId: target,
            price: next === menuPrice ? null : next,
            isAvailable: existing?.isAvailable !== false,
          });
      }
    }
    const current = snapshot(target);
    const changedIds = [...new Set([
      ...previous.items.map((i) => i.menuItemId),
      ...current.items.map((i) => i.menuItemId),
    ])];
    return done({ changed: changedIds.length, changedMenuItemIds: changedIds, previous, current });
  }
  if (path === "/catalog/modifier-groups" && method === "GET")
    return done(w.modifierGroups ?? []);
  const modOverrideMatch = /^\/catalog\/branches\/([^/]+)\/modifier-overrides$/.exec(path);
  if (modOverrideMatch && method === "GET")
    return done((w.branchModifierOverrides ?? []).filter((o) => o.branchId === modOverrideMatch[1]));
  const modPriceMatch = /^\/catalog\/branches\/([^/]+)\/modifiers\/([^/]+)\/price$/.exec(path);
  if (modPriceMatch && (method === "PUT" || method === "DELETE")) {
    record();
    w.branchModifierOverrides = (w.branchModifierOverrides ?? []).filter(
      (o) => !(o.branchId === modPriceMatch[1] && o.modifierId === modPriceMatch[2]),
    );
    if (method === "PUT")
      w.branchModifierOverrides.push({
        branchId: modPriceMatch[1], modifierId: modPriceMatch[2], priceDelta: body.priceDelta,
      });
    return done({});
  }
  const varOverrideMatch = /^\/catalog\/branches\/([^/]+)\/variant-overrides$/.exec(path);
  if (varOverrideMatch && method === "GET")
    return done((w.branchVariantOverrides ?? []).filter((o) => o.branchId === varOverrideMatch[1]));
  const varPriceMatch = /^\/catalog\/branches\/([^/]+)\/variants\/([^/]+)\/price$/.exec(path);
  if (varPriceMatch && (method === "PUT" || method === "DELETE")) {
    record();
    w.branchVariantOverrides = (w.branchVariantOverrides ?? []).filter(
      (o) => !(o.branchId === varPriceMatch[1] && o.variantId === varPriceMatch[2]),
    );
    if (method === "PUT")
      w.branchVariantOverrides.push({
        branchId: varPriceMatch[1], variantId: varPriceMatch[2], productId: "p4", price: body.price,
      });
    return done({});
  }
  const productDetailMatch = /^\/catalog\/products\/([^/]+)$/.exec(path);
  if (productDetailMatch && method === "GET") {
    const product = w.products.find((x) => x.id === productDetailMatch[1]);
    return done({
      product: product ?? { id: productDetailMatch[1], name: "Food", basePrice: null, currency: "PKR", isActive: true },
      variants: w.productVariants?.[productDetailMatch[1]] ?? [],
      modifierGroups: [],
    });
  }
  if (path === "/catalog/published-menu") {
    if (!w.menu?.isPublished)
      return fail(404, "catalog.menu_not_published", "The menu is not published yet.");
    return done({
      menuId: "menu1", publishedVersion: 1, branchId: "b1",
      sections: w.menu.sections.map((sec) => ({
        name: sec.name,
        items: w.menu!.items
          .filter((i) => i.sectionId === sec.id)
          .map((i) => ({
            menuItemId: i.id, productId: i.productId, name: i.productName,
            description: null, imageUrl: null,
            price: i.price, displayPrice: i.displayPrice, currency: "PKR",
            isAvailable: i.isAvailable, dineIn: i.dineIn, takeaway: i.takeaway,
            whatsAppOrdering: i.whatsAppOrdering, delivery: i.delivery,
            variants: [], modifierGroups: [],
          })),
      })),
    });
  }
  if (path === "/catalog/menus/default") {
    if (!w.menu) return fail(404, "catalog.not_found", "No menu yet.");
    return done({
      id: "menu1", name: "Main", description: null, displayOrder: 0, isDefault: true,
      status: 0, isPublished: w.menu.isPublished, publishedVersion: 1, hasUnpublishedChanges: false,
    });
  }
  if (path.startsWith("/catalog/menus") && method === "GET" && !path.includes("/menus/")) {
    return done(pageOf([{
      id: "menu1", name: "Main", description: null, displayOrder: 0, isDefault: true,
      status: 0, isPublished: w.menu?.isPublished ?? false, publishedVersion: 1,
      hasUnpublishedChanges: false,
    }]));
  }
  if (path === "/catalog/menus/menu1" && method === "GET") {
    return done({
      menu: {
        id: "menu1", name: "Main", displayOrder: 0, isDefault: true, status: 0,
        isPublished: w.menu?.isPublished ?? false, publishedVersion: 1, hasUnpublishedChanges: false,
      },
      sections: w.menu?.sections ?? [], items: w.menu?.items ?? [], branchIds: w.branches.map((b) => b.id),
    });
  }
  if (path === "/catalog/menus/menu1/sections" && method === "POST") {
    record();
    const section = {
      id: `sec${(w.menu?.sections.length ?? 0) + 1}`, menuId: "menu1",
      name: body.name, displayOrder: body.displayOrder ?? 0, isActive: true,
    };
    w.menu?.sections.push(section);
    return done(section);
  }
  if (/^\/catalog\/menus\/menu1\/sections\/[^/]+\/activate$/.test(path)) {
    record();
    const id = path.split("/")[5];
    const section = w.menu?.sections.find((s) => s.id === id);
    if (section) section.isActive = true;
    return done(section ?? {});
  }
  if (path === "/catalog/menus/menu1/items" && method === "POST") {
    record();
    if (body.sectionId == null)
      return fail(400, "catalog.validation", "Pick a group for this food, or make a new group.");
    const product = w.products.find((p) => p.id === body.productId);
    const item = {
      id: `item${(w.menu?.items.length ?? 0) + 1}`, menuId: "menu1",
      productName: product?.name ?? "Food", productIsActive: true, displayOrder: 0,
      price: product?.basePrice ?? null, resolvedPrice: product?.basePrice ?? null,
      displayPrice: product?.basePrice ?? null, currency: "PKR", isAvailable: true,
      ...body,
    };
    w.menu?.items.push(item);
    return done(item);
  }
  if (/^\/catalog\/menus\/menu1\/items\/[^/]+$/.test(path) && method === "PUT") {
    record();
    const id = path.split("/")[5];
    const item = w.menu?.items.find((i) => i.id === id);
    if (item) Object.assign(item, body);
    return done(item ?? {});
  }
  if (path === "/catalog/menus/menu1/publish") {
    record();
    if (w.menu) w.menu.isPublished = true;
    return done({ id: "menu1", name: "Main", isPublished: true, status: 0 });
  }
  if (path === "/catalog/first-food" && method === "POST") {
    // OB-08 composite (onboarding Step 8): ensure group by name, create
    // product, place it — one idempotent call, mirroring the vitest mock.
    record();
    if (!w.menu) w.menu = { isPublished: false, sections: [], items: [] };
    let section = w.menu.sections.find(
      (sec) => String(sec.name).toLowerCase() === String(body.sectionName).toLowerCase(),
    );
    if (!section) {
      section = {
        id: `sec${w.menu.sections.length + 1}`, menuId: "menu1",
        name: body.sectionName, displayOrder: w.menu.sections.length, isActive: true,
      };
      w.menu.sections.push(section);
    }
    const product = {
      id: `p${w.products.length + 1}`, name: body.productName,
      basePrice: body.price, isActive: true, currency: "PKR",
    };
    w.products.push(product);
    const item = {
      id: `item${w.menu.items.length + 1}`, menuId: "menu1",
      productId: product.id, sectionId: section.id, productName: body.productName,
      productIsActive: true, displayOrder: 0,
      price: body.price, resolvedPrice: body.price, displayPrice: body.price,
      currency: "PKR", isAvailable: true,
      dineIn: body.dineIn, takeaway: body.takeaway,
      whatsAppOrdering: body.whatsAppOrdering, delivery: body.delivery,
    };
    w.menu.items.push(item);
    return done({ menuId: "menu1", section, product, item, replayed: false });
  }
  if (path.startsWith("/catalog/products") && method === "POST") {
    record();
    const product = { id: `p${w.products.length + 1}`, ...body, isActive: true, currency: "PKR" };
    w.products.push(product);
    return done(product);
  }
  if (/^\/catalog\/products\/[^/]+$/.test(path) && method === "PUT") {
    record();
    const id = path.split("/")[3];
    const product = w.products.find((p) => p.id === id);
    if (product) Object.assign(product, body);
    return done(product ?? { id, ...body });
  }
  if (path.startsWith("/catalog/products")) {
    // Grandfathered-deals probe (isDeal=true) must answer truthfully.
    const dealsOnly = search.includes("isDeal=true");
    return done(pageOf(dealsOnly ? w.products.filter((x) => (x as Dict).isDeal === true) : w.products));
  }
  if (path === "/catalog/import/rows" && method === "POST") {
    record();
    const rows = ((body.rows as Dict[]) ?? []).map((r, i) => ({
      id: `row${i + 1}`, sheetName: r.sheetName ?? "Sheet1", rowNumber: i + 2,
      sectionName: r.sectionName ?? null, productName: r.productName ?? "",
      description: r.description ?? null, price: r.price ?? null,
      priceIsFormula: false, variantCandidates: r.variantCandidates ?? [],
      resolution: 1, matchedProductId: null, acceptVariants: false,
      error: r.productName ? null : "Food name is missing",
      imageUrl: r.imageUrl ?? null, modifierGroups: r.modifierGroups ?? null,
      prepNotes: r.prepNotes ?? null, warnings: [],
    }));
    w.importSession = {
      session: { id: "imp1", fileName: String(body.sourceLabel ?? "import"), status: 0, rowCount: rows.length, appliedCount: 0 },
      rows,
    };
    return done(w.importSession);
  }
  if (/^\/catalog\/import\/[^/]+\/confirm$/.test(path)) {
    record();
    const rows = w.importSession?.rows ?? [];
    const applied = rows.filter((r) => !r.error).length;
    w.importSession = null;
    return done({ applied, skipped: rows.length - applied, details: [], warnings: [] });
  }
  if (/^\/catalog\/import\/[^/]+$/.test(path) && method === "DELETE") {
    record();
    w.importSession = null;
    return done({});
  }
  if (/^\/catalog\/import\/[^/]+$/.test(path)) {
    return w.importSession ? done(w.importSession) : fail(404, "catalog.not_found", "No import session.");
  }

  if (path === "/orders/summary") {
    // Full OrderSummaryReportDto shape: the breakout rows add up to
    // salesTotal (8000 − 200 + 200 + 200 + 0 = 8200) and the count
    // maps sum to totalOrders, so Reports renders real figures.
    return done({
      salesTotal: 8200, totalOrders: 9, collectedAmount: 7000,
      outstandingAmount: 1200, outstandingDueAmount: 1200,
      outstandingUnfinishedAmount: 0, refundedAmount: 0,
      heldOnCancelledAmount: 0, currency: "PKR",
      subtotalTotal: 8000, discountAmountTotal: 200, taxAmountTotal: 200,
      deliveryChargeTotal: 200, serviceChargeAmountTotal: 0,
      countByStatus: { Completed: 7, Rejected: 1, Cancelled: 1 },
      countByType: { Delivery: 5, Takeaway: 2, WalkIn: 1, DineIn: 1 },
      countByChannel: { Website: 6, Staff: 2, WhatsApp: 1 },
    });
  }
  // Reports & customers (2027-01-02 rewrite): daily/payment-methods/
  // top-products stay bare arrays; the three *-page cards and the
  // customer book are server-paged objects ({items,totalCount,page,
  // pageSize}) honouring search/filter/sort/page — an array here
  // would silently degrade to an empty page via toPage.
  if (path.startsWith("/orders/reports/")) {
    const q = new URLSearchParams(search);
    const pagedRows = (rows: Dict[]) => {
      const page = Math.max(1, Number(q.get("page") ?? 1));
      const pageSize = Math.max(1, Number(q.get("pageSize") ?? 5));
      return {
        items: rows.slice((page - 1) * pageSize, page * pageSize),
        totalCount: rows.length, page, pageSize,
      };
    };
    const foods: Dict[] = [
      { menuItemId: "item1", productName: "Zinger Burger", variantName: null, quantitySold: 6, revenue: 2700, orderCount: 5 },
      { menuItemId: "item2", productName: "Chicken Karahi", variantName: null, quantitySold: 3, revenue: 3600, orderCount: 3 },
    ];
    if (path === "/orders/reports/daily") {
      // Pakistan-local date, matching the backend's daily buckets.
      const today = new Date(Date.now() + 5 * 60 * 60 * 1000).toISOString().slice(0, 10);
      return done([{
        date: today, totalOrders: 9, completedOrders: 7, salesTotal: 8200,
        collectedAmount: 7000, outstandingAmount: 1200, currency: "PKR",
      }]);
    }
    if (path === "/orders/reports/payment-methods")
      return done([
        { method: 0, collectedAmount: 6000, refundedAmount: 0, netAmount: 6000, currency: "PKR", heldOnCancelledAmount: 0 },
        { method: 1, collectedAmount: 1000, refundedAmount: 0, netAmount: 1000, currency: "PKR", heldOnCancelledAmount: 0 },
      ]);
    if (path === "/orders/reports/top-products") return done(foods);
    if (path === "/orders/reports/top-products-page") {
      const term = (q.get("search") ?? "").toLowerCase();
      const rows = foods
        .filter((f) => !term || String(f.productName).toLowerCase().includes(term))
        .sort((a, b) =>
          q.get("sort") === "money"
            ? Number(b.revenue) - Number(a.revenue)
            : Number(b.quantitySold) - Number(a.quantitySold));
      return done(pagedRows(rows));
    }
    if (path === "/orders/reports/branches-page") {
      const term = (q.get("search") ?? "").toLowerCase();
      const rows = w.branches
        .filter((b) => !term || String(b.name).toLowerCase().includes(term))
        .map((b) => ({
          branchId: b.id, branchName: b.name, totalOrders: 9,
          countByStatus: { Completed: 7, Rejected: 1, Cancelled: 1 },
          salesTotal: 8200, collectedAmount: 7000,
          outstandingAmount: 1200, currency: "PKR",
        }));
      return done(pagedRows(rows));
    }
    if (path === "/orders/reports/staff-activity-page")
      return done(pagedRows([{
        userId: "u1", displayName: "Owner", ordersCreated: 9,
        ordersCompleted: 7, paymentsRecorded: 7,
        paymentsCollectedAmount: 7000, refundsRecordedAmount: 0,
        deliveriesAssigned: 0, sessionsServed: 0,
      }]));
    return fail(404, "orders.report_not_found", "Unknown report.");
  }
  if (path.startsWith("/orders/customers")) {
    // One long-name repeat customer; book-summary counts agree with
    // the book row (total 1, repeat 1, the rest 0).
    const customer: Dict = {
      id: "c1",
      displayName: "Muhammad Abdullah Khan Family Restaurant Regular Customer",
      normalizedPhone: "+923001234567",
      orderCount: 4,
      lastOrderAtUtc: new Date().toISOString(),
      hasNotes: false,
      lastBranchName: "Main Branch",
      totalSpent: 12600,
    };
    const q = new URLSearchParams(search);
    const matches = (term: string) =>
      !term ||
      String(customer.displayName).toLowerCase().includes(term) ||
      String(customer.normalizedPhone).includes(term);
    if (path === "/orders/customers/book-summary" && method === "GET")
      return done({ total: 1, repeat: 1, new: 0, hasNotes: 0, away: 0 });
    if (path === "/orders/customers/book" && method === "GET") {
      const filter = q.get("filter") ?? "all";
      const inFilter =
        filter === "all" || filter === "repeat"; // 4 orders, no notes, ordered today
      const rows = inFilter && matches((q.get("search") ?? "").toLowerCase())
        ? [customer] : [];
      const page = Math.max(1, Number(q.get("page") ?? 1));
      const pageSize = Math.max(1, Number(q.get("pageSize") ?? 10));
      return done({
        items: rows.slice((page - 1) * pageSize, page * pageSize),
        totalCount: rows.length, page, pageSize,
      });
    }
    if (/^\/orders\/customers\/[^/]+\/spend$/.test(path) && method === "GET")
      return done({ totalSpent: 12600, lastBranchName: "Main Branch" });
    if (/^\/orders\/customers\/[^/]+\/orders$/.test(path) && method === "GET") {
      const page = Math.max(1, Number(q.get("page") ?? 1));
      const pageSize = Math.max(1, Number(q.get("pageSize") ?? 10));
      return done({ items: [], totalCount: 0, page, pageSize });
    }
    if (path === "/orders/customers" && method === "GET") {
      const rows = matches((q.get("search") ?? "").toLowerCase()) ? [customer] : [];
      const page = Math.max(1, Number(q.get("page") ?? 1));
      const pageSize = Math.max(1, Number(q.get("pageSize") ?? 30));
      return done({
        items: rows.slice((page - 1) * pageSize, page * pageSize),
        totalCount: rows.length, page, pageSize,
      });
    }
    if (/^\/orders\/customers\/[^/]+$/.test(path) && (method === "GET" || method === "PUT")) {
      if (method === "PUT") record();
      return done({
        id: customer.id, displayName: customer.displayName,
        normalizedPhone: customer.normalizedPhone,
        notes: method === "PUT" ? (body.notes ?? null) : null,
        preferences: method === "PUT" ? (body.preferences ?? null) : null,
        orderCount: customer.orderCount,
        firstOrderAtUtc: new Date(Date.now() - 30 * 86400000).toISOString(),
        lastOrderAtUtc: customer.lastOrderAtUtc,
        concurrencyStamp: "s1", addresses: [],
      });
    }
    // Anything else (merge/erase/addresses…) is not part of this
    // world: fall through unanswered, never fake a success shape.
  }
  if (path.startsWith("/orders/counts")) {
    // Truthful counts from the same order world the list below
    // serves (kitchen queue orders, branch b1): a branch filter for
    // any other branch counts zero, never the main branch's orders.
    const branchId = new URLSearchParams(search).get("branchId");
    const world = branchId && branchId !== "b1" ? [] : w.kitchenOrders;
    const by = (st: number) => world.filter((o) => o.status === st).length;
    return done({
      pendingConfirmation: by(0), confirmed: by(1), preparing: by(2), ready: by(3),
      completed: by(4), rejected: by(5), cancelled: by(6), needsCheck: 0,
    });
  }
  if (path.startsWith("/orders?") || path === "/orders") {
    if (method === "GET") {
      // Same world as counts: the list must show the orders the
      // status counts claim (status/search/branch filters applied).
      const q = new URLSearchParams(search);
      const status = q.get("status");
      const branchId = q.get("branchId");
      const term = (q.get("search") ?? "").toLowerCase();
      const oldestFirst = q.get("oldestFirst") === "true";
      const page = Math.max(1, Number(q.get("page") ?? 1));
      const pageSize = Math.max(1, Number(q.get("pageSize") ?? 30));
      const sorted = [...w.kitchenOrders].sort((a, b) =>
        oldestFirst
          ? String(a.createdAtUtc).localeCompare(String(b.createdAtUtc))
          : String(b.createdAtUtc).localeCompare(String(a.createdAtUtc)),
      );
      const filteredAll = sorted
        .filter((o) => status === null || o.status === Number(status))
        .filter(() => !branchId || branchId === "b1")
        .filter(
          (o) =>
            !term ||
            String(o.orderNumber ?? "").toLowerCase().includes(term) ||
            String(o.customerName ?? "").toLowerCase().includes(term),
        )
        .map((o) => ({
          id: o.id,
          orderNumber: o.orderNumber,
          branchId: "b1",
          branchName: "Main Branch",
          channel: 0,
          orderType: o.orderType ?? 0,
          status: o.status,
          paymentStatus: 0,
          fulfillmentStatus: 0,
          customerName: o.customerName,
          total: ((o.items as Dict[] | undefined) ?? []).reduce(
            (sum, i) => sum + Number(i.lineTotal ?? 0),
            0,
          ),
          currency: "PKR",
          amountPaid: 0,
          createdAtUtc: o.createdAtUtc,
        }));
      const items = filteredAll.slice((page - 1) * pageSize, page * pageSize);
      return done({ items, totalCount: filteredAll.length, page, pageSize });
    }
  }
  // --- orders: staff create + kitchen --------------------------------
  if (path === "/orders" && method === "POST") {
    record();
    const lines = (body.lines as Dict[]) ?? [];
    const total = lines.reduce((sum, l) => sum + 450 * Number(l.quantity ?? 1), 0);
    w.staffOrder = {
      id: "o-staff", orderNumber: "DK-main-201", branchId: body.branchId,
      tenantId: "t1", storeId: "s1", channel: body.channel, orderType: body.orderType,
      status: 1, paymentStatus: 0, fulfillmentStatus: 0,
      customerName: body.customerName, customerPhone: body.customerPhone,
      deliveryAddress: body.deliveryAddress ?? null, notes: body.notes ?? null,
      subtotal: total, deliveryCharge: 0, discountType: 0, discountValue: 0,
      discountAmount: 0, taxRatePercent: 0, taxAmount: 0,
      serviceChargeRatePercent: 0, serviceChargeAmount: 0,
      total, amountPaid: 0, amountRefunded: 0, currency: "PKR",
      concurrencyStamp: "stamp1", createdAtUtc: new Date().toISOString(),
      items: lines.map((l, i) => ({
        id: `oi${i + 1}`, menuItemId: l.menuItemId, productName: "Zinger Burger",
        quantity: l.quantity, unitPrice: 450, lineTotal: 450 * Number(l.quantity ?? 1),
        notes: l.notes ?? null, modifiers: [],
      })),
      history: [], payments: [],
    };
    return done(w.staffOrder);
  }
  if (path === "/orders/kitchen/queue") {
    record();
    if (w.kitchenBoardState === "not_included") {
      return fail(403, "subscription.feature_not_included", "Kitchen board is not in your plan.");
    }
    return done({
      orders: w.kitchenOrders, totalCount: w.kitchenOrders.length,
      hasMore: false, cap: 100,
    });
  }
  const kitchenMatch = /^\/orders\/kitchen\/([^/]+)\/transition$/.exec(path);
  if (kitchenMatch) {
    record();
    const order = w.kitchenOrders.find((o) => o.id === kitchenMatch[1]);
    if (order) order.status = body.targetStatus;
    // Ready orders leave the kitchen queue, like the real board.
    if (body.targetStatus === 3)
      w.kitchenOrders = w.kitchenOrders.filter((o) => o.id !== kitchenMatch[1]);
    return done(order ?? {});
  }
  const receiptMatch = /^\/orders\/([^/]+)\/receipt$/.exec(path);
  if (receiptMatch && method === "GET") {
    if (!w.staffOrder || receiptMatch[1] !== w.staffOrder.id)
      return fail(404, "orders.not_found", "Order not found.");
    const o = w.staffOrder;
    return done({
      orderId: o.id, orderNumber: o.orderNumber, branchId: o.branchId,
      branchName: "Main Branch", storeSlug: "shop", storeName: "Shop",
      storeLogoUrl: null, storePhone: "0300 1234567",
      branchPhone: "0300 1234567", branchAddress: "Main Road, Lahore",
      branchTimezone: "Asia/Karachi", tableName: o.tableName ?? null,
      sectionName: null, deliveryInstructions: o.deliveryInstructions ?? null,
      channel: o.channel, orderType: o.orderType, status: o.status,
      paymentStatus: o.paymentStatus, fulfillmentStatus: o.fulfillmentStatus,
      customerName: o.customerName, customerPhone: o.customerPhone,
      deliveryAddress: o.deliveryAddress ?? null, notes: o.notes ?? null,
      items: o.items, subtotal: o.subtotal, discountType: o.discountType ?? 0,
      discountValue: o.discountValue ?? 0, discountAmount: o.discountAmount ?? 0,
      discountReason: o.discountReason ?? null,
      taxRatePercent: o.taxRatePercent ?? 0, taxAmount: o.taxAmount ?? 0,
      serviceChargeRatePercent: o.serviceChargeRatePercent ?? 0,
      serviceChargeAmount: o.serviceChargeAmount ?? 0,
      deliveryCharge: o.deliveryCharge ?? 0, total: o.total,
      currency: o.currency ?? "PKR", amountPaid: o.amountPaid ?? 0,
      amountRefunded: o.amountRefunded ?? 0,
      outstandingAmount: Math.max(0, Number(o.total) - Number(o.amountPaid ?? 0)),
      createdAtUtc: o.createdAtUtc, payments: o.payments ?? [],
      paymentIntent: o.paymentIntent ?? 0,
    });
  }
  // Printing documents (D-173): split shapes — the receipt document
  // carries no prep notes / discount reason; the kitchen document
  // carries prep notes and no phone/money. Derived from the staff
  // order, or the kitchen queue for board prints.
  const printDocMatch = /^\/printing\/orders\/([^/]+)\/(receipt|kitchen)-document$/.exec(path);
  if (printDocMatch && method === "GET") {
    const orderId = printDocMatch[1];
    const o = (w.staffOrder && w.staffOrder.id === orderId ? w.staffOrder : null)
      ?? w.kitchenOrders.find((k) => k.id === orderId)
      ?? null;
    if (!o) return fail(404, "printing.not_found", "Order was not found.");
    const ORDER_TYPES = ["Takeaway", "WalkIn", "Delivery", "DineIn"];
    const orderType = typeof o.orderType === "number"
      ? ORDER_TYPES[o.orderType] ?? "Takeaway" : String(o.orderType ?? "Takeaway");
    const items = ((o.items as Dict[]) ?? []).map((i) => ({
      productName: i.productName, variantName: i.variantName ?? null,
      quantity: i.quantity, notes: i.notes ?? null,
      prepNotes: i.prepNotes ?? null,
      unitPrice: i.unitPrice ?? 0, lineTotal: i.lineTotal ?? 0,
      modifiers: ((i.modifiers as Dict[]) ?? []).map((m) => ({
        name: m.modifierName ?? m.name, priceDelta: m.priceDelta ?? 0,
      })),
      isDeal: false, dealComponents: [],
    }));
    if (printDocMatch[2] === "kitchen") {
      return done({
        orderId: o.id, branchId: o.branchId ?? "b1",
        orderNumber: o.orderNumber, branchName: "Main Branch",
        branchTimezone: "Asia/Karachi", orderType,
        tableName: o.tableName ?? null, sectionName: null,
        customerName: o.customerName, notes: o.notes ?? null,
        items: items.map((i) => ({
          productName: i.productName, variantName: i.variantName,
          quantity: i.quantity, notes: i.notes, prepNotes: i.prepNotes,
          modifiers: i.modifiers.map((m) => ({ name: m.name })),
          isDeal: false, dealComponents: [],
        })),
        createdAtUtc: o.createdAtUtc,
        kitchenPrintingEnabled: w.printSettings.kitchenPrintingEnabled !== false,
      });
    }
    return done({
      orderId: o.id, branchId: o.branchId ?? "b1",
      orderNumber: o.orderNumber, storeName: "Shop",
      branchName: "Main Branch", storeLogoUrl: null,
      storePhone: "0300 1234567", branchPhone: "0300 1234567",
      branchAddress: "Main Road, Lahore", branchTimezone: "Asia/Karachi",
      orderType, orderStatus: "Completed", paymentStatus: "Paid",
      paymentIntent: "CashAtCounter", tableName: o.tableName ?? null,
      sectionName: null, customerName: o.customerName,
      customerPhone: o.customerPhone ?? "", deliveryAddress: o.deliveryAddress ?? null,
      deliveryInstructions: null, notes: o.notes ?? null,
      items: items.map((i) => ({
        productName: i.productName, variantName: i.variantName,
        quantity: i.quantity, unitPrice: i.unitPrice, lineTotal: i.lineTotal,
        notes: i.notes, modifiers: i.modifiers,
        isDeal: false, dealComponents: [],
      })),
      subtotal: o.subtotal ?? o.total ?? 0, discountAmount: o.discountAmount ?? 0,
      taxRatePercent: 0, taxAmount: 0, serviceChargeRatePercent: 0,
      serviceChargeAmount: 0, deliveryCharge: o.deliveryCharge ?? 0,
      total: o.total ?? 0, currency: "PKR",
      amountPaid: o.amountPaid ?? 0, amountRefunded: 0,
      outstandingAmount: Math.max(0, Number(o.total ?? 0) - Number(o.amountPaid ?? 0)),
      createdAtUtc: o.createdAtUtc, settings: w.printSettings,
    });
  }
  if (/^\/orders\/[^/]+$/.test(path) && method === "GET") {
    return w.staffOrder && path === `/orders/${w.staffOrder.id}`
      ? done(w.staffOrder)
      : fail(404, "orders.not_found", "Order not found.");
  }

  // --- team / employees ----------------------------------------------
  if (/^\/tenants\/[^/]+\/employees$/.test(path) && method === "GET") return done(w.employees);
  if (/^\/tenants\/[^/]+\/employees$/.test(path) && method === "POST") {
    record();
    const employee = {
      userId: `u${w.employees.length + 1}`, displayName: body.displayName,
      email: body.email, mobile: body.mobile, status: "invited", isOwner: false,
      branches: [{
        branchId: body.branchId, branchName: "Main Branch",
        roles: [{ id: body.roleId, name: B11_ROLES.find((r) => r.id === body.roleId)?.name ?? "Cashier" }],
      }],
    };
    w.employees = [...w.employees, employee];
    return done({
      employee, reusedExistingAccount: false,
      activationToken: "activate-test-token",
      activationExpiresAt: new Date(Date.now() + 7 * 86400000).toISOString(),
    });
  }
  if (/^\/access\/branches\/[^/]+\/employee-usage$/.test(path)) {
    return done({
      branchId: "b1", used: w.employees.length, limit: 5, isUnlimited: false,
      isConfigured: true, remaining: Math.max(0, 5 - w.employees.length), isOverLimit: false,
    });
  }
  if (/^\/access\/branches\/[^/]+\/roles$/.test(path)) return done(B11_ROLES);
  // --- media (canonical stored shape; usageBytes, never usedBytes) --
  if (path === "/media/usage" && method === "GET")
    return done({ usageBytes: 1048576, quotaBytes: 524288000 });
  if (path.startsWith("/media/list") && method === "GET")
    return done({
      usageBytes: 1048576, quotaBytes: 524288000, totalCount: 1,
      items: [{
        url: `/media/files/${"a".repeat(32)}/${"b".repeat(32)}.jpg`,
        fileName: `${"b".repeat(32)}.jpg`, purpose: "menu-item",
        sizeBytes: 1048576, contentType: "image/jpeg",
        uploadedAtUtc: "2026-01-01T00:00:00Z", usedWhere: [],
      }],
    });
  if ((path === "/media/upload" || path === "/media/import-url") && method === "POST") {
    record();
    return done({
      url: `/media/files/${"a".repeat(32)}/${"c".repeat(32)}.jpg`,
      fileName: `${"c".repeat(32)}.jpg`, contentType: "image/jpeg",
      sizeBytes: 1234, usageBytes: 1049810, quotaBytes: 524288000,
    });
  }
  if (/^\/media\/files\/[0-9a-f]{32}\//.test(path) && method === "DELETE") {
    record();
    return done(null, 204);
  }

  if (path === "/access/roles") return done(B11_ROLES);
  if (path === "/access/permissions") return done([]);
  if (/^\/access\/branches\/[^/]+\/staff$/.test(path)) return done([]);
  if (/^\/access\/branches\/[^/]+\/assignable-members$/.test(path)) return done([]);

  return false;
}
