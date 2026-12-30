import { apiRequest } from "@/lib/api/client";
import { getSessionTenantId, getTenantSession, subscribeSession } from "@/lib/auth/session";
import type { UploadPurpose } from "./validate";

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
    const promise = apiRequest<MediaUsage>("/media/usage").catch((e: unknown) => {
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

/** POST /media/upload — multipart form { file, purpose }. The API client
 *  sends FormData as-is (the browser sets the multipart boundary). */
export function uploadMedia(file: File, purpose: UploadPurpose): Promise<UploadResult> {
  const form = new FormData();
  form.append("file", file);
  form.append("purpose", purpose);
  const identity = usageIdentity();
  return apiRequest<UploadResult>("/media/upload", { method: "POST", body: form })
    .then((result) => {
      // Only refresh the cache if the identity that uploaded is still
      // signed in — a switch mid-upload must not seed the next
      // business's numbers with this one's.
      if (result.usageBytes != null && result.quotaBytes != null && usageIdentity() === identity)
        usageCache = {
          identity,
          promise: Promise.resolve({ usageBytes: result.usageBytes, quotaBytes: result.quotaBytes }),
        };
      return result;
    });
}

/** POST /media/import-url — the server copies a pasted https picture
 *  link into this shop's own media storage (SSRF-checked fetch:
 *  public addresses only, pinned connection, redirects re-checked,
 *  JPG/PNG/WebP + size cap), so the saved value is our own
 *  /media/files/… URL, never a hotlink. Public purposes only. */
export function importMediaFromUrl(url: string, purpose: UploadPurpose): Promise<UploadResult> {
  const identity = usageIdentity();
  return apiRequest<UploadResult>("/media/import-url", {
    method: "POST",
    body: { url, purpose },
  }).then((result) => {
    if (result.usageBytes != null && result.quotaBytes != null && usageIdentity() === identity)
      usageCache = {
        identity,
        promise: Promise.resolve({ usageBytes: result.usageBytes, quotaBytes: result.quotaBytes }),
      };
    return result;
  });
}
