import { describe, expect, it } from "vitest";
import { encodeQr, qrSvgPath } from "./qr";

describe("encodeQr", () => {
  it("produces a square matrix with finder patterns", () => {
    const { size, modules } = encodeQr("https://example.com/t/abc");
    expect(modules).toHaveLength(size);
    expect(modules.every((row) => row.length === size)).toBe(true);
    // Finder pattern centres and corners are dark; separators are light.
    expect(modules[3]![3]).toBe(true);
    expect(modules[0]![0]).toBe(true);
    expect(modules[7]![0]).toBe(false);
    expect(modules[3]![size - 4]).toBe(true);
    expect(modules[size - 4]![3]).toBe(true);
    // Dark module
    expect(modules[size - 8]![8]).toBe(true);
  });

  it("grows the version for a real table link", () => {
    const url = `https://shop.example.pk/t/${"A".repeat(43)}`;
    const { size } = encodeQr(url);
    expect(size).toBeGreaterThan(21);
    expect((size - 17) % 4).toBe(0);
  });

  it("is deterministic and differs per link", () => {
    const a = encodeQr("https://example.com/t/one");
    const b = encodeQr("https://example.com/t/one");
    const c = encodeQr("https://example.com/t/two");
    expect(a.modules).toEqual(b.modules);
    expect(a.modules).not.toEqual(c.modules);
  });

  it("builds an SVG path with a quiet zone", () => {
    const { viewBox, path } = qrSvgPath("https://example.com/t/abc");
    const total = Number(viewBox.split(" ")[2]);
    expect(total).toBeGreaterThan(21);
    expect(path.startsWith("M4 4")).toBe(true);
  });
});
