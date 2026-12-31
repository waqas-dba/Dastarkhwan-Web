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
  /** Full visible count on the server; > items.length only when
   *  the library is larger than the paging cap below. */
  totalCount: number;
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
 *  orphaning against the quota forever. The server pages (take
 *  capped at 200); this walks pages up to a hard cap and reports
 *  totalCount so a larger library is stated, never silently cut.
 *
 *  Malformed rows are dropped whole, never rendered as deletable
 *  guesses (media review): a row missing contentType used to crash
 *  the library render, and a non-string usedWhere / unknown purpose
 *  / mismatched fileName could present a file as unused or pickable
 *  on invented facts. Every field the library acts on is checked,
 *  including purpose/content-type coherence (a PDF is only ever a
 *  payment proof; a public purpose is only ever an image). */
const LIBRARY_PURPOSES = ["store-logo", "store-cover", "menu-item", "payment-proof"];
const LIBRARY_PAGE_TAKE = 200;
const LIBRARY_MAX_PAGES = 10;

function validLibraryItem(raw: unknown): MediaLibraryItem | null {
  const item = raw as Partial<MediaLibraryItem> | null;
  if (!item || typeof item !== "object") return null;
  if (typeof item.url !== "string"
    || !(isOwnMediaUrl(item.url) || isOwnMediaVariantUrl(item.url))) return null;
  const fileName = item.url.split("/").pop();
  if (typeof item.fileName !== "string" || item.fileName !== fileName) return null;
  if (item.purpose !== null && !LIBRARY_PURPOSES.includes(item.purpose as string)) return null;
  if (typeof item.sizeBytes !== "number" || !Number.isInteger(item.sizeBytes)
    || item.sizeBytes < 0) return null;
  if (typeof item.contentType !== "string"
    || !UPLOAD_CONTENT_TYPES.includes(item.contentType)) return null;
  const isPdf = item.url.endsWith(".pdf");
  if (isPdf !== (item.contentType === "application/pdf")) return null;
  if (isPdf && item.purpose !== "payment-proof") return null;
  if (item.purpose !== null && item.purpose !== "payment-proof" && isPdf) return null;
  if (item.uploadedAtUtc !== null
    && (typeof item.uploadedAtUtc !== "string"
      || Number.isNaN(Date.parse(item.uploadedAtUtc)))) return null;
  if (!Array.isArray(item.usedWhere)
    || item.usedWhere.some((w) => typeof w !== "string" || w.trim() === "")) return null;
  return {
    url: item.url,
    fileName: item.fileName,
    purpose: item.purpose ?? null,
    sizeBytes: item.sizeBytes,
    contentType: item.contentType,
    uploadedAtUtc: item.uploadedAtUtc ?? null,
    usedWhere: [...new Set(item.usedWhere)],
  };
}

export async function listMedia(): Promise<MediaLibrary> {
  const items: MediaLibraryItem[] = [];
  const seen = new Set<string>();
  let usage: MediaUsage | null = null;
  let totalCount: number | null = null;
  let fetchedRaw = 0;
  for (let page = 0; page < LIBRARY_MAX_PAGES; page++) {
    const raw = await apiRequest<unknown>(
      `/media/list?skip=${page * LIBRARY_PAGE_TAKE}&take=${LIBRARY_PAGE_TAKE}`);
    const body = raw as (Partial<MediaLibrary> & { totalCount?: unknown }) | null;
    usage = validUsage(body?.usageBytes, body?.quotaBytes);
    if (!body || !Array.isArray(body.items) || !usage)
      throw new Error("Your saved photos could not be loaded just now. Please try again in a moment.");
    if (body.totalCount !== undefined
      && (typeof body.totalCount !== "number" || !Number.isInteger(body.totalCount)
        || body.totalCount < 0))
      throw new Error("Your saved photos could not be loaded just now. Please try again in a moment.");
    // Older API without totalCount: the first page is the whole list.
    totalCount = typeof body.totalCount === "number" ? body.totalCount : body.items.length;
    for (const rawItem of body.items) {
      const item = validLibraryItem(rawItem);
      if (item && !seen.has(item.url)) {
        seen.add(item.url);
        items.push(item);
      }
    }
    fetchedRaw += body.items.length;
    if (body.items.length === 0 || fetchedRaw >= totalCount) break;
    if (typeof body.totalCount !== "number") break;
  }
  return {
    items,
    totalCount: totalCount ?? items.length,
    usageBytes: usage!.usageBytes,
    quotaBytes: usage!.quotaBytes,
  };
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
