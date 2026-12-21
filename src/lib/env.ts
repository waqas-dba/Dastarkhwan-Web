/** Only VITE_* values exist here, and anything VITE_* is public by definition.
 *  There are no secrets in the SPA, ever. This is intentionally hand-rolled
 *  (no Zod): env parsing sits in the entry bundle of every route, and pulling
 *  a validation library into it would break the storefront size budget.
 *  Types for every variable live in src/vite-env.d.ts.
 *
 *  Platform hosts and map providers are build-time FALLBACKS: the
 *  backend-served runtime config (src/lib/runtimeConfig.ts) wins when
 *  it answers, so production can change them without a rebuild. Until
 *  that endpoint lands (or if it fails) these values behave exactly as
 *  before — no fake config is invented. */
const raw = import.meta.env.VITE_API_BASE_URL ?? "";
if (raw !== "" && !/^https?:\/\//.test(raw) && !raw.startsWith("/")) {
  throw new Error(`Invalid VITE_API_BASE_URL: ${raw}`);
}

/** Parse a comma-separated host list (build-time env or runtime config)
 *  into trimmed, lower-cased, de-duplicated hostnames. Entries that are
 *  not plain hostnames (scheme, path, port, spaces, wildcards) are
 *  dropped rather than trusted — a malformed entry must never widen
 *  which hosts count as the platform. */
export function parsePlatformHosts(value: unknown): string[] {
  const entries = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(",")
      : [];
  const hosts: string[] = [];
  for (const entry of entries) {
    if (typeof entry !== "string") continue;
    const host = entry.trim().toLowerCase();
    if (!host || hosts.includes(host)) continue;
    if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(host)) continue;
    hosts.push(host);
  }
  return hosts;
}

export const env = {
  /** Empty = same-origin (production recommendation). No trailing slash. */
  apiBaseUrl: raw.replace(/\/$/, ""),
  /** Build-time fallback platform hosts (comma-separated, e.g.
   *  "dastarkhwan.pk,www.dastarkhwan.pk"). On any other host the SPA is
   *  being served on a shop's own custom domain (or an unknown host)
   *  and boot resolves GET /domains/current. Leave unset only in dev:
   *  resolution still runs and a resolved shop still opens, but an
   *  unresolved host then falls back to the platform home page instead
   *  of a plain not-found, because the two cannot be told apart.
   *  Runtime config platformHosts are merged over this at boot. */
  platformHosts: parsePlatformHosts(import.meta.env.VITE_PLATFORM_HOSTS ?? ""),
};
