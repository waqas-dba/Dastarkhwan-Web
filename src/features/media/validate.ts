/** Upload rules for POST /media/upload — mirrored on the client so a wrong
 *  file is refused with a plain-words message BEFORE it is sent (saves the
 *  customer's data and time). The server checks again; this is a courtesy. */
export type UploadPurpose = "store-logo" | "store-cover" | "menu-item" | "payment-proof";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

const IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": "JPG",
  "image/png": "PNG",
  "image/webp": "WebP",
};
const IMAGE_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp"];

/** File types a purpose accepts. Payment proof may also be a PDF (bank
 *  receipts are often PDFs); pictures must be images. */
export function acceptedTypes(purpose: UploadPurpose): Record<string, string> {
  if (purpose === "payment-proof") return { ...IMAGE_TYPES, "application/pdf": "PDF" };
  return IMAGE_TYPES;
}

export function acceptAttribute(purpose: UploadPurpose): string {
  const exts = purpose === "payment-proof" ? [...IMAGE_EXTENSIONS, ".pdf"] : IMAGE_EXTENSIONS;
  return [...Object.keys(acceptedTypes(purpose)), ...exts].join(",");
}

export function isImageUpload(contentType: string | null | undefined, url: string | null | undefined): boolean {
  if (contentType) return contentType.startsWith("image/");
  if (!url) return false;
  if (url.startsWith("/media/")) return true;
  return /\.(jpe?g|png|webp)(\?|#|$)/i.test(url);
}

/**
 * A pasted picture/file address, checked before it is saved: a real web
 * address (or one of our own uploaded files), short enough for the
 * backend's 500-character limit. Returns a plain problem or null.
 */
export function validatePastedUrl(value: string, purpose: UploadPurpose): string | null {
  const url = value.trim();
  if (url === "") return null;
  if (url.length > 500) return "That web address is too long. Please paste a shorter one, or choose a picture instead.";
  if (/\s/.test(url)) return "That web address has spaces in it. Please paste the whole address without spaces.";
  if (url.startsWith("/media/")) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return purpose === "payment-proof"
      ? "That does not look like a web address. It should start with https://"
      : "That does not look like a picture's web address. It should start with https://";
  }
  // https only (owner report 2026-12-15: pasted picture link not
  // showing): the backend refuses http branding links and the page
  // security policy blocks http images, so an http link can only ever
  // render as a broken picture. Say so here, before saving.
  if (parsed.protocol === "http:") {
    return "That link starts with http:// — pictures need a secure https:// link. Please use the https version of the link, or choose the picture from your phone instead.";
  }
  if (parsed.protocol !== "https:") {
    return "That web address cannot be used here. It should start with https://";
  }
  return null;
}

/** Returns a plain-language problem, or null when the file can be sent. */
export function validateUploadFile(file: { name: string; type: string; size: number }, purpose: UploadPurpose): string | null {
  if (file.size === 0) return "That file is empty. Please choose another one.";
  if (file.size > MAX_UPLOAD_BYTES) return "That file is too big. Please choose one smaller than 5 MB.";
  const types = acceptedTypes(purpose);
  const byMime = file.type ? types[file.type] : undefined;
  const lower = file.name.toLowerCase();
  const extLabel = lower.endsWith(".jpg") || lower.endsWith(".jpeg")
    ? "JPG"
    : lower.endsWith(".png")
      ? "PNG"
      : lower.endsWith(".webp")
        ? "WebP"
        : lower.endsWith(".pdf")
          ? "PDF"
          : undefined;
  const byExt = extLabel && Object.values(types).includes(extLabel) ? extLabel : undefined;
  // The server checks the file's real contents against its claimed type,
  // so name and type must agree here too — a renamed GIF/SVG is refused
  // before it is sent, not after a wasted upload.
  const mismatch = !!file.type && !!extLabel && byMime !== extLabel;
  if (mismatch || (!byMime && !byExt) || (file.type && !byMime) || (extLabel && !byExt)) {
    return purpose === "payment-proof"
      ? "Please choose a JPG, PNG, WebP picture or a PDF file."
      : "Please choose a JPG, PNG or WebP picture.";
  }
  return null;
}
