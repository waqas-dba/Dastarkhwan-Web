import * as apiClient from "@/lib/api/client";
import { getSessionTenantId, getTenantSession, subscribeSession } from "@/lib/auth/session";
import { isOwnMediaUrl, isOwnMediaVariantUrl, ownMediaFileName, type MediaScope, type UploadPurpose } from "./validate";

// Namespace import: many test suites mock "@/lib/api/client" with only
// the exports they use; a named import of the newer progress helper
// would break those mocks. Absent helper = honest busy state via
// apiRequest, never a crash. (Vitest's mock namespace THROWS on access
// to an undefined export, so the lookup itself needs the guard.)
const { apiRequest } = apiClient;
function progressUploader(): typeof apiClient.apiUploadWithProgress | undefined {
  try {
    const fn = apiClient.apiUploadWithProgress;
    return typeof fn === "function" ? fn : undefined;
  } catch {
    return undefined;
  }
}

export interface UploadResult {
  url: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  /** MVP-03 photo-space usage after this upload (absent on older API). */
  usageBytes?: number;
  quotaBytes?: number;
  /** Centralized-media descriptive metadata (absent on older API). */
  displayName?: string;
  descriptivePurpose?: string;
  width?: number;
  height?: number;
  uploadedAtUtc?: string;
  isPrivate?: boolean;
  /** BE locked display-name prefix ("{slug}-{purpose}-"), when sent. */
  lockedPrefix?: string | null;
}

/** Descriptive context sent with an upload/import so the stored file
 *  gets a human display name (e.g. the food/deal name, shop logo).
 *  entityKind/entityId only when the food/deal is already saved. */
export interface MediaDescriptiveContext {
  descriptiveName?: string;
  entityKind?: "product" | "deal";
  entityId?: string;
}

function cleanContext(context?: MediaDescriptiveContext): MediaDescriptiveContext {
  const name = context?.descriptiveName?.trim();
  return {
    ...(name ? { descriptiveName: name.slice(0, 200) } : {}),
    ...(context?.entityKind && context?.entityId
      ? { entityKind: context.entityKind, entityId: context.entityId }
      : {}),
  };
}

export interface MediaUsage { usageBytes: number; quotaBytes: number }

/** One stored file in the shop's photo library (GET /media/list). */
export interface MediaLibraryItem {
  url: string;
  fileName: string;
  /** Human display name; falls back to fileName on older API. */
  displayName: string;
  /** Plain descriptive purpose/prefix from the server, when sent. */
  descriptivePurpose: string | null;
  /** store-logo | store-cover | menu-item | payment-proof | null (legacy). */
  purpose: string | null;
  /** Original + its responsive variants, the bytes deleting frees. */
  sizeBytes: number;
  contentType: string;
  width: number | null;
  height: number | null;
  uploadedAtUtc: string | null;
  /** Private = payment proof or legacy unknown-purpose; never shown
   *  in a public picker. */
  isPrivate: boolean;
  /** BE: stored before purposes existed (purpose null). Legacy files
   *  are cleanup-only in the private library, never pickable. */
  isLegacy: boolean;
  /** BE: may be picked in its own library. Legacy (incl. legacy PDF)
   *  is always false, whatever else the row claims. */
  pickable: boolean;
  /** BE locked display-name prefix, or null (parse the name instead). */
  lockedPrefix: string | null;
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
    ...descriptiveFields(r as Record<string, unknown>),
  };
}

/** Descriptive metadata is display-only: a malformed value is dropped,
 *  never a reason to refuse an otherwise valid stored picture. */
function descriptiveFields(r: Record<string, unknown>): Partial<UploadResult> {
  const text = (v: unknown) =>
    typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;
  const dim = (v: unknown) =>
    typeof v === "number" && Number.isInteger(v) && v > 0 ? v : undefined;
  const uploaded = text(r.uploadedAtUtc);
  return {
    ...(text(r.displayName) ? { displayName: text(r.displayName) } : {}),
    ...(text(r.descriptivePurpose) ? { descriptivePurpose: text(r.descriptivePurpose) } : {}),
    ...(dim(r.width) ? { width: dim(r.width) } : {}),
    ...(dim(r.height) ? { height: dim(r.height) } : {}),
    ...(uploaded && !Number.isNaN(Date.parse(uploaded)) ? { uploadedAtUtc: uploaded } : {}),
    ...(typeof r.isPrivate === "boolean" ? { isPrivate: r.isPrivate } : {}),
    ...(text(r.lockedPrefix) ? { lockedPrefix: text(r.lockedPrefix) } : {}),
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
  // business's numbers with this one's. No usage in the response =
  // the cached numbers are now stale, so drop them; the next read
  // refetches instead of showing pre-upload quota.
  if (usageIdentity() === identity) {
    usageCache = result.usageBytes != null && result.quotaBytes != null
      ? {
          identity,
          promise: Promise.resolve({ usageBytes: result.usageBytes, quotaBytes: result.quotaBytes }),
        }
      : null;
  }
  return result;
}

/** Force a fresh photo-space read after an operation that changed
 *  stored bytes (delete/rename/library update, upload without usage
 *  in its response) so no surface keeps a stale quota line. */
export function refreshMediaUsage(): Promise<MediaUsage> {
  usageCache = null;
  return getMediaUsage();
}

/** POST /media/upload — multipart form { file, purpose,
 *  descriptiveName?, entityKind?, entityId? }. With a progress
 *  callback the XHR path reports bytes sent (same auth/refresh
 *  contract); without one, plain apiRequest. */
export function uploadMedia(
  file: File,
  purpose: UploadPurpose,
  context?: MediaDescriptiveContext,
  onProgress?: (fraction: number | null) => void,
): Promise<UploadResult> {
  const clean = cleanContext(context);
  const makeForm = () => {
    const form = new FormData();
    form.append("file", file);
    form.append("purpose", purpose);
    if (clean.descriptiveName) form.append("descriptiveName", clean.descriptiveName);
    if (clean.entityKind) form.append("entityKind", clean.entityKind);
    if (clean.entityId) form.append("entityId", clean.entityId);
    return form;
  };
  const identity = usageIdentity();
  const uploadWithProgress = onProgress ? progressUploader() : undefined;
  const send = onProgress && uploadWithProgress
    ? uploadWithProgress<unknown>("/media/upload", makeForm, onProgress)
    : apiRequest<unknown>("/media/upload", { method: "POST", body: makeForm() });
  return send.then((raw) => rememberUsage(identity, validateUploadResult(raw)));
}

/** POST /media/import-url — the server copies a pasted https picture
 *  link into this shop's own media storage (SSRF-checked fetch:
 *  public addresses only, pinned connection, redirects re-checked,
 *  JPG/PNG/WebP + size cap), so the saved value is our own
 *  /media/files/… URL, never a hotlink. Public purposes only. */
export function importMediaFromUrl(
  url: string,
  purpose: UploadPurpose,
  context?: MediaDescriptiveContext,
): Promise<UploadResult> {
  const identity = usageIdentity();
  return apiRequest<unknown>("/media/import-url", {
    method: "POST",
    body: { url, purpose, ...cleanContext(context) },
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
  // A PDF is a payment proof or a legacy unknown-purpose file kept
  // for cleanup; a known public purpose is only ever an image.
  if (isPdf && item.purpose !== "payment-proof" && item.purpose !== null) return null;
  if (item.uploadedAtUtc !== null
    && (typeof item.uploadedAtUtc !== "string"
      || Number.isNaN(Date.parse(item.uploadedAtUtc)))) return null;
  if (!Array.isArray(item.usedWhere)
    || item.usedWhere.some((w) => typeof w !== "string" || w.trim() === "")) return null;
  const extra = descriptiveFields(item as Record<string, unknown>);
  const displayName = extra.displayName ?? item.fileName;
  const purpose = item.purpose ?? null;
  // BE contract fields, with older-API fallbacks derived from purpose.
  // A legacy row (purpose null, incl. legacy PDF) is private and
  // never pickable, even if a contradictory row claims otherwise.
  const fields = item as Record<string, unknown>;
  const isLegacy = fields.isLegacy === true || purpose === null;
  const pickable = !isLegacy && purpose !== null
    && (typeof fields.pickable === "boolean" ? fields.pickable : true);
  // Only a real prefix of the display name can be the locked chip;
  // anything else falls back to parsing the name (splitDisplayName).
  const lockedPrefix = typeof fields.lockedPrefix === "string"
    && fields.lockedPrefix !== "" && fields.lockedPrefix.length < displayName.length
    && displayName.startsWith(fields.lockedPrefix)
    ? fields.lockedPrefix
    : null;
  return {
    url: item.url,
    fileName: item.fileName,
    displayName,
    descriptivePurpose: extra.descriptivePurpose ?? null,
    purpose,
    sizeBytes: item.sizeBytes,
    contentType: item.contentType,
    width: extra.width ?? null,
    height: extra.height ?? null,
    uploadedAtUtc: item.uploadedAtUtc ?? null,
    // Older API: privacy follows purpose (proof = private); legacy
    // is private by definition.
    isPrivate: isLegacy || (extra.isPrivate ?? purpose === "payment-proof"),
    isLegacy,
    pickable,
    lockedPrefix,
    usedWhere: [...new Set(item.usedWhere)],
  };
}

/** Scope separation, enforced again on the client (the BE scope
 *  filter is the authority; this is the second line): public lists
 *  only known public pictures — legacy unknown-purpose files are
 *  private (isPrivate, purpose null) and NEVER appear in public.
 *  Private lists payment proofs plus those legacy files, so they can
 *  be cleaned up (rename/delete) without ever being pickable as a
 *  proof (see MediaLibrary). */
function inScope(item: MediaLibraryItem, scope?: MediaScope): boolean {
  if (!scope) return true;
  if (scope === "public")
    return !item.isPrivate && !item.isLegacy
      && (item.purpose === "store-logo" || item.purpose === "store-cover"
        || item.purpose === "menu-item");
  return (item.isPrivate || item.isLegacy)
    && (item.purpose === "payment-proof" || item.isLegacy || item.purpose === null);
}

export async function listMedia(scope?: MediaScope): Promise<MediaLibrary> {
  const items: MediaLibraryItem[] = [];
  const seen = new Set<string>();
  let usage: MediaUsage | null = null;
  let totalCount: number | null = null;
  let fetchedRaw = 0;
  for (let page = 0; page < LIBRARY_MAX_PAGES; page++) {
    const raw = await apiRequest<unknown>(
      `/media/list?${scope ? `scope=${scope}&` : ""}skip=${page * LIBRARY_PAGE_TAKE}&take=${LIBRARY_PAGE_TAKE}`);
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
      if (item && inScope(item, scope) && !seen.has(item.url)) {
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
export async function deleteMedia(url: string): Promise<void> {
  if (!isOwnMediaUrl(url) && !isOwnMediaVariantUrl(url))
    throw new Error("That picture cannot be deleted from here.");
  try {
    await apiRequest<unknown>(url, { method: "DELETE" });
  } finally {
    // Any outcome: a partial/refused delete may still have freed
    // variant bytes server-side, so the cached quota line is stale
    // either way and the next read must refetch.
    usageCache = null;
  }
}

/** Plain purpose labels — the raw purpose/descriptivePurpose words
 *  are never shown to the owner. */
export const MEDIA_PURPOSE_LABELS: Record<string, string> = {
  "store-logo": "Logo",
  "store-cover": "Cover",
  "menu-item": "Food photo",
  "payment-proof": "Payment proof",
  logo: "Logo",
  cover: "Cover",
  food: "Food photo",
  product: "Food photo",
  deal: "Deal",
};

/** Purpose words that can sit inside a display name, longest first
 *  so "store-logo" wins over "logo" at the same position. */
const PURPOSE_WORDS = [
  "payment-proof", "store-logo", "store-cover", "menu-item",
  "product", "logo", "cover", "food", "deal",
] as const;

/** Synonym groups: the stored word may be the short form ("logo")
 *  while the purpose is the long form ("store-logo"), or vice versa. */
const PURPOSE_WORD_GROUPS: string[][] = [
  ["store-logo", "logo"],
  ["store-cover", "cover"],
  ["menu-item", "food", "product"],
  ["deal"],
  ["payment-proof"],
];

function purposeWordsFor(hint: string | null | undefined): string[] {
  const h = hint?.trim().toLowerCase() ?? "";
  if (!h) return [...PURPOSE_WORDS];
  const group = PURPOSE_WORD_GROUPS.find((g) => g.includes(h));
  if (group) return group;
  // A plain label hint ("Food photo") or a raw word with punctuation.
  const byLabel = PURPOSE_WORDS.filter((w) => MEDIA_PURPOSE_LABELS[w]?.toLowerCase() === h);
  if (byLabel.length) return byLabel;
  const stripped = h.replace(/[^a-z-]/g, "");
  const strippedGroup = PURPOSE_WORD_GROUPS.find((g) => g.includes(stripped));
  if (strippedGroup) return strippedGroup;
  return [...PURPOSE_WORDS];
}

/** Split a display name into its locked prefix and the editable
 *  descriptive part. Stored names are "{slug}-{purpose}-{descriptive}"
 *  (e.g. "my-shop-food-zinger-burger.jpg"): the prefix up to and
 *  including the known purpose word is parsed from displayName
 *  itself and locked — shown as a chip, never typed over — and only
 *  the descriptive part is editable; saving sends the full
 *  reconstructed name. `beLockedPrefix` is the BE's lockedPrefix
 *  (list/upload/import/rename) and wins over parsing when valid.
 *  `hint` is the item's descriptivePurpose (or
 *  purpose) when known, which pins which purpose word to look for
 *  (a deal photo's purpose is menu-item but its word is "deal").
 *  No known purpose word in the name = whole name editable. */
export function splitDisplayName(
  displayName: string,
  hint?: string | null,
  beLockedPrefix?: string | null,
): { lockedPrefix: string; editable: string; purposeLabel: string | null } {
  // The BE lockedPrefix wins when it is a real prefix of the name;
  // the purpose label still comes from parsing/hint so the chip
  // reads in plain words. A missing/invalid BE prefix falls back
  // to parsing the name (incl. the "product" vocabulary).
  if (beLockedPrefix && beLockedPrefix.length < displayName.length
    && displayName.startsWith(beLockedPrefix)) {
    const parsed = splitDisplayName(displayName, hint);
    return {
      lockedPrefix: beLockedPrefix,
      editable: displayName.slice(beLockedPrefix.length),
      purposeLabel: parsed.purposeLabel
        ?? MEDIA_PURPOSE_LABELS[hint?.trim().toLowerCase() ?? ""]
        ?? null,
    };
  }
  let best: { end: number; word: string } | null = null;
  for (const word of purposeWordsFor(hint)) {
    // "{slug}-{purpose}-…" or a bare "{purpose}-…" name.
    const at = displayName.startsWith(`${word}-`)
      ? 0
      : displayName.indexOf(`-${word}-`);
    if (at < 0) continue;
    const end = at + word.length + (at === 0 ? 1 : 2);
    if (end >= displayName.length) continue;
    if (!best || end < best.end || (end === best.end && word.length > best.word.length))
      best = { end, word };
  }
  if (!best) return { lockedPrefix: "", editable: displayName, purposeLabel: null };
  return {
    lockedPrefix: displayName.slice(0, best.end),
    editable: displayName.slice(best.end),
    purposeLabel: MEDIA_PURPOSE_LABELS[best.word] ?? null,
  };
}

export interface RenameResult {
  displayName: string;
  /** BE locked prefix of the renamed file, when sent. */
  lockedPrefix: string | null;
}

/** POST /media/files/{tenantScope}/{fileName}/rename { displayName }.
 *  Renames the display name only — the stored file and every place
 *  using it keep working. Response shape is read tolerantly: the
 *  renamed displayName + lockedPrefix when the server sends them,
 *  else the name we sent (the caller then reloads the list for the
 *  server's truth). */
export async function renameMedia(url: string, displayName: string): Promise<RenameResult> {
  const name = displayName.trim();
  if (!name) throw new Error("Please write a name for this file.");
  const match = /^\/media\/files\/([0-9a-f]{32})\/([0-9a-f]{32}\.(?:jpg|png|webp|pdf))$/.exec(url.trim());
  if (!match) throw new Error("That file cannot be renamed from here.");
  const raw = await apiRequest<unknown>(
    `/media/files/${match[1]}/${match[2]}/rename`,
    { method: "POST", body: { displayName: name } },
  ).catch((e: unknown) => {
    // A 204/empty success is still a rename that happened; apiRequest
    // surfaces it as server.empty_response. Anything else is a refusal.
    if ((e as { code?: unknown })?.code === "server.empty_response") return null;
    throw e;
  });
  const body = raw as { displayName?: unknown; lockedPrefix?: unknown } | null;
  const sent = body?.displayName;
  const finalName = typeof sent === "string" && sent.trim() !== "" ? sent.trim() : name;
  const locked = body?.lockedPrefix;
  return {
    displayName: finalName,
    lockedPrefix: typeof locked === "string" && locked !== ""
      && locked.length < finalName.length && finalName.startsWith(locked)
      ? locked
      : null,
  };
}
