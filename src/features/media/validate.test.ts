import { describe, expect, it } from "vitest";
import { MAX_UPLOAD_BYTES, validateUploadFile } from "./validate";

const file = (name: string, type: string, size = 1024) => ({ name, type, size });

describe("upload validation", () => {
  it("accepts jpg/png/webp pictures for picture purposes", () => {
    expect(validateUploadFile(file("logo.jpg", "image/jpeg"), "store-logo")).toBeNull();
    expect(validateUploadFile(file("cover.png", "image/png"), "store-cover")).toBeNull();
    expect(validateUploadFile(file("dish.webp", "image/webp"), "menu-item")).toBeNull();
  });

  it("accepts a PDF only for payment proof", () => {
    expect(validateUploadFile(file("receipt.pdf", "application/pdf"), "payment-proof")).toBeNull();
    expect(validateUploadFile(file("receipt.pdf", "application/pdf"), "menu-item")).not.toBeNull();
  });

  it("refuses other kinds with a plain message", () => {
    expect(validateUploadFile(file("anim.gif", "image/gif"), "store-logo")).toMatch(/JPG, PNG, WebP/);
    expect(validateUploadFile(file("notes.txt", "text/plain"), "payment-proof")).toMatch(/PDF/);
  });

  it("refuses files over 5 MB and empty files before sending", () => {
    expect(validateUploadFile(file("big.jpg", "image/jpeg", MAX_UPLOAD_BYTES + 1), "store-logo")).toMatch(/too big/);
    expect(validateUploadFile(file("big.jpg", "image/jpeg", MAX_UPLOAD_BYTES), "store-logo")).toBeNull();
    expect(validateUploadFile(file("empty.jpg", "image/jpeg", 0), "store-logo")).toMatch(/empty/);
  });

  it("falls back to the file extension when the browser gives no type", () => {
    expect(validateUploadFile(file("photo.JPG", ""), "menu-item")).toBeNull();
    expect(validateUploadFile(file("photo.bmp", ""), "menu-item")).not.toBeNull();
  });
});

import { MAX_IMPORT_URL_LENGTH, mediaScopeForPurpose, validateImportUrl, validatePastedUrl } from "./validate";

describe("extension and type must agree", () => {
  it("refuses a renamed file before upload", () => {
    expect(validateUploadFile(file("anim.jpg", "image/gif"), "menu-item")).not.toBeNull();
    expect(validateUploadFile(file("logo.jpg", "image/svg+xml"), "store-logo")).not.toBeNull();
    expect(validateUploadFile(file("receipt.jpg", "application/pdf"), "payment-proof")).not.toBeNull();
    expect(validateUploadFile(file("dish.png", "image/jpeg"), "menu-item")).not.toBeNull();
  });
});

describe("validatePastedUrl", () => {
  it("accepts web addresses and our own uploaded files", () => {
    expect(validatePastedUrl("https://example.com/dish", "menu-item")).toBeNull();
    expect(validatePastedUrl("/media/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.jpg", "menu-item")).toBeNull();
    expect(validatePastedUrl("", "menu-item")).toBeNull();
  });
  it("refuses nonsense, other schemes and over-long addresses", () => {
    expect(validatePastedUrl("not a url", "menu-item")).not.toBeNull();
    expect(validatePastedUrl("javascript:alert(1)", "menu-item")).not.toBeNull();
    expect(validatePastedUrl("http://example.com/dish.jpg", "store-cover")).toContain("https");
    expect(validatePastedUrl(`https://example.com/${"a".repeat(500)}`, "menu-item")).not.toBeNull();
  });
});

describe("media lifecycle guards", () => {
  it("refuses loose /media pastes that are not a stored file", () => {
    expect(validatePastedUrl("/media/files/abc", "menu-item")).not.toBeNull();
    expect(validatePastedUrl("/media/anything.jpg", "menu-item")).not.toBeNull();
    expect(validatePastedUrl(`/media/files/${"a".repeat(32)}/${"b".repeat(32)}-320.webp`, "menu-item")).not.toBeNull();
  });
  it("accepts HEIC pictures for conversion, never as proof", () => {
    expect(validateUploadFile(file("IMG_1.HEIC", "image/heic"), "menu-item")).toBeNull();
    expect(validateUploadFile(file("IMG_1.HEIC", "image/heic"), "payment-proof")).not.toBeNull();
  });
  it("oversize photo passes only when downscaling first; proof never", () => {
    const big = file("big.jpg", "image/jpeg", MAX_UPLOAD_BYTES + 1);
    expect(validateUploadFile(big, "menu-item", { downscaleFirst: true })).toBeNull();
    expect(validateUploadFile(big, "payment-proof", { downscaleFirst: true })).toMatch(/too big/);
  });
});

describe("import-copy URL limit vs stored URL limit", () => {
  it("import accepts up to 2048 while stored addresses stay at 500 (CSV/DB rules unchanged)", () => {
    const long = `https://example.com/${"a".repeat(600)}.jpg`;
    expect(long.length).toBeGreaterThan(500);
    expect(long.length).toBeLessThanOrEqual(MAX_IMPORT_URL_LENGTH);
    expect(validateImportUrl(long, "menu-item")).toBeNull();
    expect(validateImportUrl(long, "store-logo")).toBeNull();
    expect(validateImportUrl(long, "store-cover")).toBeNull();
    // The stored-address rule (CSV import rows, saved links) is NOT loosened.
    expect(validatePastedUrl(long, "menu-item")).toMatch(/too long/);
    const tooLong = `https://example.com/${"a".repeat(MAX_IMPORT_URL_LENGTH)}.jpg`;
    expect(validateImportUrl(tooLong, "menu-item")).toMatch(/too long/);
  });

  it("a web-page link gets direct-image guidance; extension-less CDN links pass to the server", () => {
    expect(validateImportUrl("https://example.com/menu.html", "menu-item"))
      .toMatch(/opens a web page, not a picture itself/);
    expect(validateImportUrl("https://cdn.example.com/images/abc123", "menu-item")).toBeNull();
    expect(validateImportUrl("http://example.com/dish.jpg", "store-logo")).toContain("https");
  });

  it("pasted own-media / web PDF is refused on public surfaces, allowed as proof shape", () => {
    const ownPdf = `/media/files/${"a".repeat(32)}/${"b".repeat(32)}.pdf`;
    const ownJpg = `/media/files/${"a".repeat(32)}/${"b".repeat(32)}.jpg`;
    for (const purpose of ["menu-item", "store-logo", "store-cover"] as const) {
      expect(validatePastedUrl(ownPdf, purpose)).toMatch(/PDF, not a picture/);
      expect(validateImportUrl(ownPdf, purpose)).toMatch(/PDF, not a picture/);
      expect(validateImportUrl("https://example.com/receipt.pdf", purpose))
        .toMatch(/PDF file, not a picture/);
      expect(validatePastedUrl(ownJpg, purpose)).toBeNull();
    }
    expect(validatePastedUrl(ownPdf, "payment-proof")).toBeNull();
  });

  it("scope follows purpose: proof private, pictures public", () => {
    expect(mediaScopeForPurpose("payment-proof")).toBe("private");
    expect(mediaScopeForPurpose("store-logo")).toBe("public");
    expect(mediaScopeForPurpose("store-cover")).toBe("public");
    expect(mediaScopeForPurpose("menu-item")).toBe("public");
  });
});
