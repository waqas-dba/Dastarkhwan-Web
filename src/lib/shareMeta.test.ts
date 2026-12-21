import { describe, expect, it } from "vitest";
import { applyShareMeta, applyShopFavicon } from "./shareMeta";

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

describe("shop favicon from logo", () => {
  it("sets the logo as tab icon and restores the platform icon", () => {
    const restore = applyShopFavicon("https://example.com/logo.png");
    expect(document.head.querySelector('link[rel="icon"]')?.getAttribute("href")).toBe(
      "https://example.com/logo.png",
    );
    restore();
    expect(document.head.querySelector('link[rel="icon"]')?.getAttribute("href")).toBe("/favicon.svg");
  });

  it("uses the 320 variant for an uploaded logo", () => {
    const scope = "a".repeat(32);
    const stem = "b".repeat(32);
    const restore = applyShopFavicon(`/media/files/${scope}/${stem}.png`);
    expect(document.head.querySelector('link[rel="icon"]')?.getAttribute("href")).toContain(
      `/media/files/${scope}/${stem}-320.webp`,
    );
    restore();
  });
});
