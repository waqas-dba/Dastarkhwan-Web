/** Upload rules for POST /media/upload — mirrored on the client so a wrong
 *  file is refused with a plain-words message BEFORE it is sent (saves the
 *  customer's data and time). The server checks again; this is a courtesy. */
export type UploadPurpose = "store-logo" | "store-cover" | "menu-item" | "payment-proof";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB stored ceiling
/** A phone photo bigger than the stored ceiling is downscaled in the
 *  browser first, so the source may be larger — but not unbounded
 *  (decoding a huge file can hang a cheap phone). */
export const MAX_SOURCE_IMAGE_BYTES = 25 * 1024 * 1024;

const IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": "JPG",
  "image/png": "PNG",
  "image/webp": "WebP",
};
const IMAGE_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp"];
/** iPhone photos are often HEIC/HEIF. The browser can decode them on
 *  Apple devices (createImageBitmap); we convert to WebP/JPG before
 *  upload, so the server never sees HEIC. Where the browser cannot
 *  decode it, the owner gets a plain message, not a server refusal. */
const HEIC_TYPES: Record<string, string> = { "image/heic": "HEIC", "image/heif": "HEIC" };
const HEIC_EXTENSIONS = [".heic", ".heif"];

export function isHeicFile(file: { name: string; type: string }): boolean {
  return file.type in HEIC_TYPES || HEIC_EXTENSIONS.some((e) => file.name.toLowerCase().endsWith(e));
}

/** File types a purpose accepts. Payment proof may also be a PDF (bank
 *  receipts are often PDFs); pictures must be images. HEIC is accepted
 *  for pictures only because it is converted before upload; a proof
 *  must stay exactly as submitted, so no HEIC there. */
export function acceptedTypes(purpose: UploadPurpose): Record<string, string> {
  if (purpose === "payment-proof") return { ...IMAGE_TYPES, "application/pdf": "PDF" };
  return { ...IMAGE_TYPES, ...HEIC_TYPES };
}

export function acceptAttribute(purpose: UploadPurpose): string {
  const exts = purpose === "payment-proof"
    ? [...IMAGE_EXTENSIONS, ".pdf"]
    : [...IMAGE_EXTENSIONS, ...HEIC_EXTENSIONS];
  return [...Object.keys(acceptedTypes(purpose)), ...exts].join(",");
}

export function isImageUpload(contentType: string | null | undefined, url: string | null | undefined): boolean {
  if (contentType) return contentType.startsWith("image/");
  if (!url) return false;
  if (url.startsWith("/media/")) return true;
  return /\.(jpe?g|png|webp)(\?|#|$)/i.test(url);
}

/** The one canonical shape of our own stored file:
 *  /media/files/{32-hex tenant scope}/{32-hex file}.{jpg|png|webp|pdf}
 *  Anything else under /media/ (a variant name, a truncated paste, a
 *  hand-typed path) is NOT a stored picture and must never be saved
 *  as one. */
const OWN_MEDIA = /^\/media\/files\/([0-9a-f]{32})\/([0-9a-f]{32})\.(jpg|png|webp|pdf)$/;

export function isOwnMediaUrl(value: string | null | undefined): boolean {
  return !!value && OWN_MEDIA.test(value.trim());
}

/** A responsive-variant file ({stem}-{320|640|1200}.webp). Never a
 *  picture value itself, but a variant whose original is gone is a
 *  deletable orphan in the library. */
const OWN_MEDIA_VARIANT = /^\/media\/files\/[0-9a-f]{32}\/[0-9a-f]{32}-(320|640|1200)\.webp$/;

export function isOwnMediaVariantUrl(value: string | null | undefined): boolean {
  return !!value && OWN_MEDIA_VARIANT.test(value.trim());
}

export function ownMediaFileName(value: string): string | null {
  const match = OWN_MEDIA.exec(value.trim());
  return match ? `${match[2]}.${match[3]}` : null;
}

/** Stored picture addresses (CSV import rows, legacy saved links) keep
 *  the backend's 500-character column limit. A link pasted only so the
 *  server can COPY the picture into our storage is never stored as-is,
 *  so import accepts up to 2048 — the two limits must not be conflated:
 *  loosening the stored limit would break unrelated DB URL rules. */
export const MAX_STORED_URL_LENGTH = 500;
export const MAX_IMPORT_URL_LENGTH = 2048;

/**
 * A pasted picture/file address, checked before it is saved: a real web
 * address (or one of our own uploaded files, in the exact stored
 * shape), short enough for the limit that applies to its use (stored:
 * 500 by default; import-copy: see validateImportUrl). Returns a plain
 * problem or null.
 */
export function validatePastedUrl(
  value: string,
  purpose: UploadPurpose,
  options?: { maxLength?: number },
): string | null {
  const url = value.trim();
  if (url === "") return null;
  const maxLength = options?.maxLength ?? MAX_STORED_URL_LENGTH;
  if (url.length > maxLength) return "That web address is too long. Please paste a shorter one, or choose a picture instead.";
  if (/\s/.test(url)) return "That web address has spaces in it. Please paste the whole address without spaces.";
  if (url.startsWith("/media/")) {
    if (!isOwnMediaUrl(url))
      return "That is not a complete picture address from your shop. Please choose the picture from your saved photos instead.";
    // Purpose check the shape allows: a stored PDF is a private
    // payment proof (or legacy private file), never a shop picture.
    // A stored image's purpose cannot be told from its address, so
    // images are not refused here — the library/picker scope and
    // the server remain the authority for those.
    if (url.toLowerCase().endsWith(".pdf") && purpose !== "payment-proof")
      return "That saved file is a PDF, not a picture. PDFs are private payment proofs or old private files, so they cannot be used as a shop picture. Please choose a saved photo instead.";
    return null;
  }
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
  // Same shape check for a web link: a PDF link is not a picture
  // for a public surface (proof surfaces take no pasted link).
  if (purpose !== "payment-proof" && parsed.pathname.toLowerCase().endsWith(".pdf"))
    return "That link is a PDF file, not a picture. Please paste a link to a JPG, PNG or WebP picture, or choose the picture from your phone instead.";
  return null;
}

/** A link pasted for import-copy (POST /media/import-url): the server
 *  fetches and stores its own copy, so the 2048 import limit applies,
 *  not the 500 stored-address limit. Direct-image guidance: a link that
 *  plainly opens a web page (not the picture itself) is refused here in
 *  plain words; extension-less CDN links still go to the server, which
 *  checks the real contents. */
export function validateImportUrl(value: string, purpose: UploadPurpose): string | null {
  const problem = validatePastedUrl(value, purpose, { maxLength: MAX_IMPORT_URL_LENGTH });
  if (problem) return problem;
  const url = value.trim();
  if (url === "" || url.startsWith("/media/")) return null;
  try {
    const path = new URL(url).pathname.toLowerCase();
    if (/\.(html?|php|aspx?|jsp)$/.test(path))
      return "That link opens a web page, not a picture itself. Please paste the link to the picture file (it usually ends in .jpg, .png or .webp), or choose the picture from your phone instead.";
  } catch {
    /* validatePastedUrl already refused unparseable addresses */
  }
  return null;
}

/** Which library a surface may see: payment proofs are private, every
 *  picture purpose is public. The two never mix in one picker. */
export type MediaScope = "public" | "private";
export function mediaScopeForPurpose(purpose: UploadPurpose): MediaScope {
  return purpose === "payment-proof" ? "private" : "public";
}

/** Returns a plain-language problem, or null when the file can be sent.
 *  `downscaleFirst` is for pictures: an oversize photo is shrunk in
 *  the browser before upload, so only the source ceiling applies
 *  here; the shrunk result is checked against MAX_UPLOAD_BYTES. */
export function validateUploadFile(
  file: { name: string; type: string; size: number },
  purpose: UploadPurpose,
  options?: { downscaleFirst?: boolean },
): string | null {
  if (file.size === 0) return "That file is empty. Please choose another one.";
  const ceiling = options?.downscaleFirst && purpose !== "payment-proof"
    ? MAX_SOURCE_IMAGE_BYTES
    : MAX_UPLOAD_BYTES;
  if (file.size > ceiling)
    return ceiling === MAX_UPLOAD_BYTES
      ? "That file is too big. Please choose one smaller than 5 MB."
      : "That photo is too big to prepare here. Please choose a smaller photo.";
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
          : lower.endsWith(".heic") || lower.endsWith(".heif")
            ? "HEIC"
            : undefined;
  const byExt = extLabel && Object.values(types).includes(extLabel) ? extLabel : undefined;
  // The server checks the file's real contents against its claimed type,
  // so name and type must agree here too — a renamed GIF/SVG is refused
  // before it is sent, not after a wasted upload.
  const mismatch = !!file.type && !!extLabel && byMime !== extLabel;
  if (mismatch || (!byMime && !byExt) || (file.type && !byMime) || (extLabel && !byExt)) {
    return purpose === "payment-proof"
      ? "Please choose a JPG, PNG, WebP picture or a PDF file."
      : "Please choose a JPG, PNG, WebP or iPhone (HEIC) picture.";
  }
  return null;
}
