import { describe, expect, it } from "vitest";
import { proofMediaPath, proofOpenFailureMessage } from "./ProofLink";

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

describe("proofOpenFailureMessage", () => {
  it("403 says permission plainly; other failures invent no reason", () => {
    expect(proofOpenFailureMessage(403)).toBe("You do not have permission to open this file.");
    expect(proofOpenFailureMessage(404)).toMatch(/could not be opened/);
    expect(proofOpenFailureMessage(404)).not.toMatch(/permission/);
    expect(proofOpenFailureMessage(undefined)).toMatch(/could not be opened/);
  });
});
