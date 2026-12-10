import { describe, expect, it } from "vitest";
import {
  P,
  firstAllowedPath,
  isGuid,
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
    ]);
  });

  it("support reader sees tenants/domains/operations, no money screens", () => {
    expect(labels(SUPPORT)).toEqual(["Overview", "Tenants", "Domains", "Operations"]);
  });

  it("no permissions = overview only", () => {
    expect(labels([])).toEqual(["Overview"]);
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

  it("audit opens with either audit permission", () => {
    expect(platformRouteAllowed("/platform/audit", canFor([P.accessAuditRead]))).toBe(true);
    expect(platformRouteAllowed("/platform/audit", canFor([P.subscriptionsAudit]))).toBe(true);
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
