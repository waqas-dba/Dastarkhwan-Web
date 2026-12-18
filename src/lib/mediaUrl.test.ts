import { describe, expect, it, vi } from "vitest";

vi.mock("./env", () => ({ env: { apiBaseUrl: "https://localhost:5000", platformHosts: [] } }));

import { mediaSrcSet, mediaVariantUrl, resolveMediaUrl } from "./mediaUrl";

describe("resolveMediaUrl", () => {
  it("prefixes uploaded media paths with the API base", () => {
    expect(resolveMediaUrl("/media/files/abc/def.jpg")).toBe(
      "https://localhost:5000/media/files/abc/def.jpg",
    );
  });
  it("leaves absolute URLs and empty values alone", () => {
    expect(resolveMediaUrl("https://cdn.example.pk/cover.jpg")).toBe(
      "https://cdn.example.pk/cover.jpg",
    );
    expect(resolveMediaUrl(null)).toBeNull();
    expect(resolveMediaUrl(undefined)).toBeNull();
    expect(resolveMediaUrl("")).toBeNull();
  });
});

describe("mediaSrcSet (Q-15a)", () => {
  const scope = "a".repeat(32);
  const stem = "b".repeat(32);
  it("builds variant candidates for uploaded media", () => {
    expect(mediaSrcSet(`/media/files/${scope}/${stem}.jpg`)).toBe(
      `https://localhost:5000/media/files/${scope}/${stem}-320.webp 320w, ` +
        `https://localhost:5000/media/files/${scope}/${stem}-640.webp 640w, ` +
        `https://localhost:5000/media/files/${scope}/${stem}-1200.webp 1200w`,
    );
    expect(mediaVariantUrl(`/media/files/${scope}/${stem}.png`, 1200)).toBe(
      `https://localhost:5000/media/files/${scope}/${stem}-1200.webp`,
    );
  });
  it("never invents variants for pasted external URLs", () => {
    expect(mediaSrcSet("https://cdn.example.pk/cover.jpg")).toBeUndefined();
    expect(mediaSrcSet(null)).toBeUndefined();
    expect(mediaVariantUrl("https://cdn.example.pk/cover.jpg", 640)).toBe(
      "https://cdn.example.pk/cover.jpg",
    );
  });
});
