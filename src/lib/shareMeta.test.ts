import { describe, expect, it } from "vitest";
import { applyShareMeta } from "./shareMeta";

describe("applyShareMeta", () => {
  it("sets store title/meta and restores brand on cleanup", () => {
    const restore = applyShareMeta({
      title: "Pizza Hut — order online",
      description: "Hot and fresh.",
      imageUrl: "/media/files/cover.jpg",
    });
    expect(document.title).toBe("Pizza Hut — order online");
    expect(
      document.head.querySelector('meta[property="og:title"]')?.getAttribute("content"),
    ).toBe("Pizza Hut — order online");
    expect(
      document.head.querySelector('meta[property="og:image"]')?.getAttribute("content"),
    ).toContain("/media/files/cover.jpg");

    restore();
    expect(document.title).toBe("Dastarkhwan");
    expect(
      document.head.querySelector('meta[property="og:image"]')?.getAttribute("content"),
    ).toContain("/og-default.png");
  });
});
