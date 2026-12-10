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
  return /\.(jpe?g|png|webp)(\?|#|$)/i.test(url);
}

/** Returns a plain-language problem, or null when the file can be sent. */
export function validateUploadFile(file: { name: string; type: string; size: number }, purpose: UploadPurpose): string | null {
  if (file.size === 0) return "That file is empty. Please choose another one.";
  if (file.size > MAX_UPLOAD_BYTES) return "That file is too big. Please choose one smaller than 5 MB.";
  const types = acceptedTypes(purpose);
  const byMime = file.type ? types[file.type] : undefined;
  const lower = file.name.toLowerCase();
  const byExt = Object.entries(types).some(([, label]) => {
    if (label === "JPG") return lower.endsWith(".jpg") || lower.endsWith(".jpeg");
    return lower.endsWith(`.${label.toLowerCase()}`);
  });
  if (!byMime && !byExt) {
    return purpose === "payment-proof"
      ? "Please choose a JPG, PNG, WebP picture or a PDF file."
      : "Please choose a JPG, PNG or WebP picture.";
  }
  return null;
}
