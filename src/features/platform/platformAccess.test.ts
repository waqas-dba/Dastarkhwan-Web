import { describe, expect, it } from "vitest";
import {
  P,
  UNENFORCED_PERMISSIONS,
  firstAllowedPath,
  isEnforcedPermission,
  isGuid,
  permissionPlainName,
  platformRouteAllowed,
  roleNameError,
  tenantNameError,
  visiblePlatformNav,
} from "./platformAccess";

const canFor = (perms: string[]) => (p: string) => perms.includes(p);
const labels = (perms: string[]) =>
  visiblePlatformNav(canFor(perms)).flatMap((g) => g.items.map((i) => i.label));

const ADMIN = Object.values(P);
// A limited billing helper: reviews payments and chases dues, nothing else.
const BILLING = [P.subscriptionsManage];
// A limited support reader: looks at tenants/domains/health, changes nothing.
const SUPPORT = [P.supportRead, P.tenantsPlatform];

describe("platform scope nav", () => {
  it("full admin sees every job group in order", () => {
    expect(visiblePlatformNav(canFor(ADMIN)).map((g) => g.label)).toEqual([
      "Today",
      "Businesses",
      "Setup",
      "Control",
      "Danger",
    ]);
    expect(labels(ADMIN)).toContain("Danger zone");
  });

  it("billing-only role sees payments/dues/setup, never users, members or danger", () => {
    const seen = labels(BILLING);
    expect(seen).toEqual([
      "Overview",
      "Payments to review",
      "Dues to chase",
      "Subscriptions",
      "Plans",
      "Features",
      "Payment instructions",
      "Guide",
    ]);
  });

  it("support reader sees tenants/domains/operations, no money screens", () => {
    expect(labels(SUPPORT)).toEqual(["Overview", "Tenants", "Domains", "Operations", "Guide"]);
  });

  it("no permissions = overview and guide only", () => {
    expect(labels([])).toEqual(["Overview", "Guide"]);
    expect(firstAllowedPath(canFor([]))).toBe("/platform");
    expect(firstAllowedPath(canFor(BILLING))).toBe("/platform/payments");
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
    expect(platformRouteAllowed("/platform/tenants", canFor([P.supportRead]))).toBe(false);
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
