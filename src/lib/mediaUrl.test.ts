import { describe, expect, it, vi } from "vitest";

vi.mock("./env", () => ({ env: { apiBaseUrl: "https://localhost:5000", platformHosts: [] } }));

import { resolveMediaUrl } from "./mediaUrl";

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
