import { describe, expect, it } from "vitest";
import {
  auditActionLabel,
  canAssignRole,
  canEditRole,
  unheldPermissions,
  isOwnerRole,
  normalizeAccountNumber,
  personLabel,
  roleIdsFromResponse,
  setUserRolesPayload,
  toggleRoleId,
} from "./model";
import { canAccess } from "@/lib/auth/useSession";

const GUID = "3fa85f64-5717-4562-b3fc-2c963f66afa6";

describe("account number entry", () => {
  it("accepts a clean GUID", () => {
    expect(normalizeAccountNumber(GUID)).toBe(GUID);
  });
  it("forgives spaces, braces and capitals from copy-paste", () => {
    expect(normalizeAccountNumber(`  {${GUID.toUpperCase()}} `)).toBe(GUID);
    expect(normalizeAccountNumber("3fa85f64-5717-4562-b3fc- 2c963f66afa6")).toBe(GUID);
  });
  it("rejects emails, mobiles and partial numbers", () => {
    expect(normalizeAccountNumber("ahmed@example.com")).toBeNull();
    expect(normalizeAccountNumber("03001234567")).toBeNull();
    expect(normalizeAccountNumber("3fa85f64")).toBeNull();
    expect(normalizeAccountNumber("")).toBeNull();
  });
});

describe("person label", () => {
  it("shortens the id honestly", () => {
    expect(personLabel(GUID)).toBe("Person 3fa85f64");
  });
});

describe("role assignment payload shaping", () => {
  it("reads roleIds shape", () => {
    expect(roleIdsFromResponse({ roleIds: ["a", "b", "a"] })).toEqual(["a", "b"]);
  });
  it("reads the bare-array shape the backend actually sends", () => {
    expect(roleIdsFromResponse([{ id: "a" }, { id: "b" }, { id: "a" }])).toEqual(["a", "b"]);
    expect(roleIdsFromResponse([])).toEqual([]);
  });
  it("reads roles shape", () => {
    expect(roleIdsFromResponse({ roles: [{ id: "a" }, { id: "b" }] })).toEqual(["a", "b"]);
  });
  it("handles missing data", () => {
    expect(roleIdsFromResponse(null)).toEqual([]);
    expect(roleIdsFromResponse(undefined)).toEqual([]);
    expect(roleIdsFromResponse({})).toEqual([]);
  });
  it("toggles without duplicates", () => {
    expect(toggleRoleId(["a"], "b", true)).toEqual(["a", "b"]);
    expect(toggleRoleId(["a", "b"], "b", true)).toEqual(["a", "b"]);
    expect(toggleRoleId(["a", "b"], "a", false)).toEqual(["b"]);
  });
  it("payload is de-duplicated", () => {
    expect(setUserRolesPayload(["a", "a", "b"])).toEqual({ roleIds: ["a", "b"] });
    expect(setUserRolesPayload([])).toEqual({ roleIds: [] });
  });
});

describe("owner-role and escalation rules (T-2/T-4)", () => {
  it("recognises only the built-in Owner job", () => {
    expect(isOwnerRole({ name: "Owner" })).toBe(true);
    expect(isOwnerRole({ name: "Manager" })).toBe(false);
    expect(isOwnerRole({ name: "owner" })).toBe(false);
    // B8: the backend flag wins over the name, both ways.
    expect(isOwnerRole({ name: "Owner", isProtected: false })).toBe(false);
    expect(isOwnerRole({ name: "Boss", isProtected: true })).toBe(true);
  });
  it("a job is assignable only when its permissions are a subset of mine", () => {
    expect(canAssignRole(["orders.view"], ["orders.view", "orders.create"])).toBe(true);
    expect(canAssignRole(["orders.view", "subscription.manage"], ["orders.view"])).toBe(false);
    expect(canAssignRole([], [])).toBe(true);
  });
});

describe("audit action labels (T-7)", () => {
  it("maps known codes to plain words", () => {
    expect(auditActionLabel("access.role_created")).toBe("Job created");
    expect(auditActionLabel("access.roles_assigned")).toBe("Jobs given to a person");
    expect(auditActionLabel("tenant.member.ownership_changed")).toBe("Owner changed");
  });
  it("prettifies unknown codes instead of showing them raw", () => {
    expect(auditActionLabel("access.something_new")).toBe("Something new");
  });
});

describe("permission-true can() (T-3)", () => {
  const ownerWithoutRole = { isMember: true, isOwner: true, permissions: [], roles: [] };
  it("isOwner alone grants nothing — matching the backend", () => {
    expect(canAccess(ownerWithoutRole, "orders.view")).toBe(false);
  });
  it("grants exactly the held permissions", () => {
    const access = { ...ownerWithoutRole, permissions: ["orders.view"] };
    expect(canAccess(access, "orders.view")).toBe(true);
    expect(canAccess(access, "subscription.manage")).toBe(false);
    expect(canAccess(null, "orders.view")).toBe(false);
    expect(canAccess(undefined, "orders.view")).toBe(false);
  });
});

describe("role-edit escalation lock", () => {
  it("a job holding permissions I lack cannot be edited or deleted by me", () => {
    expect(canEditRole(["orders.view"], ["orders.view", "access.roles.manage"])).toBe(true);
    expect(canEditRole(["subscription.manage"], ["access.roles.manage"])).toBe(false);
    expect(unheldPermissions(["a", "b", "c"], ["b"])).toEqual(["a", "c"]);
  });
});
