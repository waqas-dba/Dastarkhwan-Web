import { describe, expect, it } from "vitest";
import { isPlausiblePhone } from "./validation";

describe("isPlausiblePhone (mirrors the backend plausible-contact rule)", () => {
  it("accepts Pakistani mobile formats", () => {
    expect(isPlausiblePhone("0300 1234567")).toBe(true);
    expect(isPlausiblePhone("03001234567")).toBe(true);
    expect(isPlausiblePhone("+92 300 1234567")).toBe(true);
    expect(isPlausiblePhone("+92-300-1234567")).toBe(true);
  });

  it("rejects empty, too short, too long and non-numeric input", () => {
    expect(isPlausiblePhone("")).toBe(false);
    expect(isPlausiblePhone("   ")).toBe(false);
    expect(isPlausiblePhone("12345")).toBe(false);
    expect(isPlausiblePhone("0300-123456789012345")).toBe(false);
    expect(isPlausiblePhone("call me")).toBe(false);
    expect(isPlausiblePhone("0300 12345a7")).toBe(false);
  });
});
