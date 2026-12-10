import { describe, expect, it } from "vitest";
import {
  normalizeAccountNumber,
  personLabel,
  roleIdsFromResponse,
  setUserRolesPayload,
  toggleRoleId,
} from "./model";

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
