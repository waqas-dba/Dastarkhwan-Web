import { describe, expect, it } from "vitest";
import {
  P,
  PLATFORM_SECTIONS,
  UNENFORCED_PERMISSIONS,
  firstAllowedPath,
  isEnforcedPermission,
  isGuid,
  permissionPlainName,
  platformLegacyRedirect,
  platformRouteAllowed,
  roleNameError,
  tenantNameError,
  visiblePlatformNav,
} from "./platformAccess";

const canFor = (perms: string[]) => (p: string) => perms.includes(p);
const labels = (perms: string[]) => visiblePlatformNav(canFor(perms)).map((i) => i.label);

const ADMIN = Object.values(P);
// A limited billing helper: reviews payments and chases dues, nothing else.
const BILLING = [P.subscriptionsManage];
// A limited support reader: looks at tenants/domains/health, changes nothing.
const SUPPORT = [P.supportRead, P.tenantsPlatform];

describe("platform scope nav (seven sections, Requests second)", () => {
  it("full admin sees the seven destinations in order", () => {
    expect(labels(ADMIN)).toEqual([
      "Overview", "Requests", "Tenants", "Plans", "Money", "Platform access", "Settings",
    ]);
  });

  it("billing-only role sees Overview/Requests/Plans/Money/Settings, never access", () => {
    expect(labels(BILLING)).toEqual(["Overview", "Requests", "Plans", "Money", "Settings"]);
  });

  it("support reader sees Overview/Tenants only, no money screens", () => {
    expect(labels(SUPPORT)).toEqual(["Overview", "Tenants"]);
  });

  it("no permissions = overview only", () => {
    expect(labels([])).toEqual(["Overview"]);
    expect(firstAllowedPath(canFor([]))).toBe("/platform");
    expect(firstAllowedPath(canFor(BILLING))).toBe("/platform/requests");
  });

  it("every old route redirects to its section + view, preserving params", () => {
    expect(platformLegacyRedirect("/platform/payments", "")).toBe("/platform/money");
    expect(platformLegacyRedirect("/platform/dues", "?page=2")).toBe("/platform/money?view=dues&page=2");
    expect(platformLegacyRedirect("/platform/subscriptions", "")).toBe("/platform/money?view=subscriptions");
    expect(platformLegacyRedirect("/platform/features", "")).toBe("/platform/plans?view=features");
    expect(platformLegacyRedirect("/platform/domains", "?q=x")).toBe("/platform/tenants?view=domains&q=x");
    expect(platformLegacyRedirect("/platform/members", "")).toBe("/platform/access");
    expect(platformLegacyRedirect("/platform/users", "")).toBe("/platform/access?view=users");
    expect(platformLegacyRedirect("/platform/audit", "?tab=access")).toBe("/platform/access?view=activity&tab=access");
    expect(platformLegacyRedirect("/platform/operations", "")).toBe("/platform?view=operations");
    expect(platformLegacyRedirect("/platform/instructions", "")).toBe("/platform/settings");
    expect(platformLegacyRedirect("/platform/erasure", "")).toBe("/platform/settings?view=erasure");
    expect(platformLegacyRedirect("/platform/feature-flags", "")).toBe("/platform/settings?view=feature-flags");
    expect(platformLegacyRedirect("/platform/tenants", "")).toBeNull();
    expect(platformLegacyRedirect("/platform/money", "")).toBeNull();
  });

  it("split redirect table cannot drift from PLATFORM_SECTIONS", () => {
    // platformLegacyRedirect.ts carries a compact copy of the
    // legacy mapping so the entry chunk stays inside its bundle
    // budget; every legacyPath in the section table must redirect
    // exactly where the section/view definitions say.
    for (const section of PLATFORM_SECTIONS) {
      section.views.forEach((view, index) => {
        if (!view.legacyPath) return;
        const expected =
          index === 0 ? section.to : `${section.to}?view=${view.key}`;
        expect(platformLegacyRedirect(view.legacyPath, "")).toBe(expected);
      });
    }
  });
});

describe("platform route guard", () => {
  it("direct URLs follow the same scope as the nav", () => {
    expect(platformRouteAllowed("/platform/users", canFor(BILLING))).toBe(false);
    expect(platformRouteAllowed("/platform/payments", canFor(BILLING))).toBe(true);
    expect(platformRouteAllowed("/platform/erasure", canFor(SUPPORT))).toBe(false);
    expect(platformRouteAllowed("/platform", canFor([]))).toBe(true);
  });

  it("tenant detail needs support read, tenant list needs tenants.platform", () => {
    const id = "/platform/tenants/11111111-1111-1111-1111-111111111111";
    expect(platformRouteAllowed(id, canFor([P.tenantsPlatform]))).toBe(false);
    expect(platformRouteAllowed(id, canFor([P.supportRead]))).toBe(true);
    // Bare section URL opens on the first visible view (Domains for a
    // support reader); the tenant list view itself still needs
    // tenants.platform.
    expect(platformRouteAllowed("/platform/tenants", canFor([P.supportRead]))).toBe(true);
    expect(platformRouteAllowed("/platform/tenants", canFor([P.supportRead]), "?view=tenants")).toBe(false);
    expect(platformRouteAllowed("/platform/tenants", canFor([P.supportRead]), "?view=domains")).toBe(true);
    expect(platformRouteAllowed("/platform/money", canFor(BILLING), "?view=dues")).toBe(true);
    expect(platformRouteAllowed("/platform/access", canFor(BILLING))).toBe(false);
  });

  it("audit opens with either audit permission or users.read (identity tab)", () => {
    expect(platformRouteAllowed("/platform/audit", canFor([P.accessAuditRead]))).toBe(true);
    expect(platformRouteAllowed("/platform/audit", canFor([P.subscriptionsAudit]))).toBe(true);
    expect(platformRouteAllowed("/platform/audit", canFor([P.usersRead]))).toBe(true);
    expect(platformRouteAllowed("/platform/audit", canFor(BILLING))).toBe(false);
  });
});

describe("validate-first helpers mirror backend rules", () => {
  it("guid shape, empty guid refused", () => {
    expect(isGuid("11111111-1111-1111-1111-111111111111")).toBe(true);
    expect(isGuid("00000000-0000-0000-0000-000000000000")).toBe(false);
    expect(isGuid("not-an-id")).toBe(false);
  });

  it("tenant name required, max 200", () => {
    expect(tenantNameError("  ")).toMatch(/required/);
    expect(tenantNameError("x".repeat(201))).toMatch(/200/);
    expect(tenantNameError("Karachi Foods")).toBeNull();
  });

  it("role name required, max 100", () => {
    expect(roleNameError("")).toMatch(/required/);
    expect(roleNameError("x".repeat(101))).toMatch(/100/);
    expect(roleNameError("Billing helper")).toBeNull();
  });
});

describe("unenforced permissions are hidden from role editors", () => {
  it("the four declared-but-unenforced permissions are exactly the known set", () => {
    expect([...UNENFORCED_PERMISSIONS].sort()).toEqual([
      "products.manage",
      "products.view",
      "sales.create",
      "sales.refund",
    ]);
    for (const p of UNENFORCED_PERMISSIONS) expect(isEnforcedPermission(p)).toBe(false);
    // billing.view is enforced now (customers/reports gate) — offerable.
    expect(isEnforcedPermission("billing.view")).toBe(true);
    expect(isEnforcedPermission(P.supportRead)).toBe(true);
    expect(isEnforcedPermission(P.subscriptionsManage)).toBe(true);
  });

  it("catalogue isEnforced flag wins over the fallback list", () => {
    expect(isEnforcedPermission("billing.view", true)).toBe(true);
    expect(isEnforcedPermission("future.legacy", false)).toBe(false);
    expect(isEnforcedPermission("sales.create", false)).toBe(false);
    expect(isEnforcedPermission("orders.view", undefined)).toBe(true);
  });

  it("plain names come from the catalogue, raw key as fallback", () => {
    expect(permissionPlainName(P.supportRead)).toMatch(/read-only/);
    expect(permissionPlainName("access.roles.read", "Custom description")).toBe("Custom description");
    expect(permissionPlainName("unknown.key")).toBe("unknown.key");
  });
});

describe("feature flags view (VER-02)", () => {
  it("only platform.feature_flags.manage opens it; a flags-only role lands there", () => {
    expect(platformRouteAllowed("/platform/feature-flags", canFor([P.featureFlagsManage]))).toBe(true);
    expect(platformRouteAllowed("/platform/feature-flags", canFor(BILLING))).toBe(false);
    expect(platformRouteAllowed("/platform/settings", canFor([P.featureFlagsManage]), "?view=feature-flags")).toBe(true);
    expect(platformRouteAllowed("/platform/settings", canFor(BILLING), "?view=feature-flags")).toBe(false);
    expect(labels([P.featureFlagsManage])).toEqual(["Overview", "Settings"]);
    expect(firstAllowedPath(canFor([P.featureFlagsManage]))).toBe("/platform/settings?view=feature-flags");
    expect(permissionPlainName(P.featureFlagsManage)).toMatch(/feature flags/i);
  });
});
