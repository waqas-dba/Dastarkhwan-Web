import { apiRequest } from "@/lib/api/client";
import { getSessionTenantId, getTenantSession, subscribeSession } from "@/lib/auth/session";
import { isOwnMediaUrl, isOwnMediaVariantUrl, ownMediaFileName, type UploadPurpose } from "./validate";

export interface UploadResult {
  url: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  /** MVP-03 photo-space usage after this upload (absent on older API). */
  usageBytes?: number;
  quotaBytes?: number;
}

export interface MediaUsage { usageBytes: number; quotaBytes: number }

/** One stored file in the shop's photo library (GET /media/list). */
export interface MediaLibraryItem {
  url: string;
  fileName: string;
  /** store-logo | store-cover | menu-item | payment-proof | null (legacy). */
  purpose: string | null;
  /** Original + its responsive variants, the bytes deleting frees. */
  sizeBytes: number;
  contentType: string;
  uploadedAtUtc: string | null;
  /** Plain where-used lines, e.g. "Shop logo", "Food: Zinger Burger".
   *  Empty = not used anywhere; only then may it be deleted. */
  usedWhere: string[];
}

export interface MediaLibrary {
  items: MediaLibraryItem[];
  usageBytes: number;
  quotaBytes: number;
}

const UPLOAD_CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

/** A malformed "success" must never reach the form: saving its empty
 *  or invented URL would clear a working logo/photo while looking
 *  successful. Anything that is not exactly our stored-file shape is
 *  refused here, before onChange can fire. */
export function validateUploadResult(raw: unknown): UploadResult {
  const r = raw as Partial<UploadResult> | null;
  if (
    !r || typeof r !== "object"
    || typeof r.url !== "string" || !isOwnMediaUrl(r.url)
    || typeof r.fileName !== "string" || r.fileName !== ownMediaFileName(r.url)
    || typeof r.contentType !== "string" || !UPLOAD_CONTENT_TYPES.includes(r.contentType)
    || typeof r.sizeBytes !== "number" || !Number.isFinite(r.sizeBytes) || r.sizeBytes <= 0
  ) {
    throw new Error("The picture was not saved properly. Nothing was changed — please try again.");
  }
  const usage = validUsage(r.usageBytes, r.quotaBytes);
  return {
    url: r.url,
    fileName: r.fileName,
    contentType: r.contentType,
    sizeBytes: r.sizeBytes,
    ...(usage ? { usageBytes: usage.usageBytes, quotaBytes: usage.quotaBytes } : {}),
  };
}

function validUsage(usageBytes: unknown, quotaBytes: unknown): MediaUsage | null {
  if (
    typeof usageBytes !== "number" || typeof quotaBytes !== "number"
    || !Number.isFinite(usageBytes) || !Number.isFinite(quotaBytes)
    || usageBytes < 0 || quotaBytes <= 0
  ) return null;
  return { usageBytes, quotaBytes };
}

/** GET /media/usage — this business's photo space used / allowed.
 * Cached per page load: a menu form mounts many upload widgets and
 * they must share one request, not one each. A failed read clears the
 * cache so the next widget can retry; a successful upload refreshes
 * the cached numbers from its own response.
 *
 * P2-1: the cache is keyed by the signed-in identity (user + tenant
 * scope) and cleared whenever that identity changes, so one
 * business's numbers can never show after a tenant switch, sign-out,
 * or sign-in as someone else on a shared phone. A same-scope token
 * rotation keeps the cache. */
let usageCache: { identity: string; promise: Promise<MediaUsage> } | null = null;

function usageIdentity(): string {
  return `${getTenantSession()?.user.id ?? ""}:${getSessionTenantId() ?? ""}`;
}

let lastIdentity = usageIdentity();
subscribeSession(() => {
  const identity = usageIdentity();
  if (identity !== lastIdentity) {
    lastIdentity = identity;
    usageCache = null;
  }
});

export function getMediaUsage(): Promise<MediaUsage> {
  const identity = usageIdentity();
  if (usageCache?.identity !== identity) {
    const promise = apiRequest<unknown>("/media/usage")
      .then((raw) => {
        const usage = validUsage(
          (raw as Partial<MediaUsage> | null)?.usageBytes,
          (raw as Partial<MediaUsage> | null)?.quotaBytes,
        );
        if (!usage) throw new Error("Photo space could not be checked just now.");
        return usage;
      })
      .catch((e: unknown) => {
        if (usageCache?.promise === promise) usageCache = null;
        throw e;
      });
    usageCache = { identity, promise };
  }
  return usageCache.promise;
}

/** Plain-words photo-space line, e.g. "Photo space: 12 MB of 500 MB used." */
export function photoSpaceLine(usageBytes?: number | null, quotaBytes?: number | null): string | null {
  if (usageBytes == null || quotaBytes == null || quotaBytes <= 0) return null;
  const mb = (bytes: number) => Math.round(bytes / (1024 * 1024));
  return `Photo space: ${mb(usageBytes)} MB of ${mb(quotaBytes)} MB used.`;
}

function rememberUsage(identity: string, result: UploadResult): UploadResult {
  // Only refresh the cache if the identity that uploaded is still
  // signed in — a switch mid-upload must not seed the next
  // business's numbers with this one's.
  if (result.usageBytes != null && result.quotaBytes != null && usageIdentity() === identity)
    usageCache = {
      identity,
      promise: Promise.resolve({ usageBytes: result.usageBytes, quotaBytes: result.quotaBytes }),
    };
  return result;
}

/** POST /media/upload — multipart form { file, purpose }. The API client
 *  sends FormData as-is (the browser sets the multipart boundary). */
export function uploadMedia(file: File, purpose: UploadPurpose): Promise<UploadResult> {
  const form = new FormData();
  form.append("file", file);
  form.append("purpose", purpose);
  const identity = usageIdentity();
  return apiRequest<unknown>("/media/upload", { method: "POST", body: form })
    .then((raw) => rememberUsage(identity, validateUploadResult(raw)));
}

/** POST /media/import-url — the server copies a pasted https picture
 *  link into this shop's own media storage (SSRF-checked fetch:
 *  public addresses only, pinned connection, redirects re-checked,
 *  JPG/PNG/WebP + size cap), so the saved value is our own
 *  /media/files/… URL, never a hotlink. Public purposes only. */
export function importMediaFromUrl(url: string, purpose: UploadPurpose): Promise<UploadResult> {
  const identity = usageIdentity();
  return apiRequest<unknown>("/media/import-url", {
    method: "POST",
    body: { url, purpose },
  }).then((raw) => rememberUsage(identity, validateUploadResult(raw)));
}

/** GET /media/list — every stored file of this shop with where it is
 *  used, so unused pictures are discoverable and deletable instead of
 *  orphaning against the quota forever. Malformed rows are dropped,
 *  never rendered as deletable guesses. */
export function listMedia(): Promise<MediaLibrary> {
  return apiRequest<unknown>("/media/list").then((raw) => {
    const body = raw as Partial<MediaLibrary> | null;
    const usage = validUsage(body?.usageBytes, body?.quotaBytes);
    if (!body || !Array.isArray(body.items) || !usage)
      throw new Error("Your saved photos could not be loaded just now. Please try again in a moment.");
    const items = body.items.filter((item): item is MediaLibraryItem =>
      !!item && typeof item === "object"
      && typeof item.url === "string" && (isOwnMediaUrl(item.url) || isOwnMediaVariantUrl(item.url))
      && typeof item.sizeBytes === "number" && Number.isFinite(item.sizeBytes) && item.sizeBytes >= 0
      && Array.isArray(item.usedWhere));
    return { items, usageBytes: usage.usageBytes, quotaBytes: usage.quotaBytes };
  });
}

/** DELETE /media/files/{scope}/{file} — the server refuses (409, plain
 *  words) when the file is still used anywhere; only unused files
 *  delete. Usage cache is dropped so the photo-space line refreshes. */
export function deleteMedia(url: string): Promise<void> {
  if (!isOwnMediaUrl(url) && !isOwnMediaVariantUrl(url))
    return Promise.reject(new Error("That picture cannot be deleted from here."));
  return apiRequest<unknown>(url, { method: "DELETE" }).then(() => {
    usageCache = null;
  });
}
