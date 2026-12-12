import { describe, expect, it } from "vitest";
import { proofMediaPath } from "./ProofLink";

describe("proofMediaPath", () => {
  it("keeps our relative media path", () => {
    expect(proofMediaPath("/media/files/abc/def.jpg")).toBe("/media/files/abc/def.jpg");
  });
  it("extracts the media path from an absolute URL", () => {
    expect(proofMediaPath("https://shop.example/media/files/abc/def.pdf")).toBe("/media/files/abc/def.pdf");
  });
  it("external proof URLs are not our media", () => {
    expect(proofMediaPath("https://example.com/receipt.jpg")).toBeNull();
    expect(proofMediaPath("not a url")).toBeNull();
  });
});
