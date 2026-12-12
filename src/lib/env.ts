/** Only VITE_* values exist here, and anything VITE_* is public by definition.
 *  There are no secrets in the SPA, ever. This is intentionally hand-rolled
 *  (no Zod): env parsing sits in the entry bundle of every route, and pulling
 *  a validation library into it would break the storefront size budget. */
const raw = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "";
if (raw !== "" && !/^https?:\/\//.test(raw) && !raw.startsWith("/")) {
  throw new Error(`Invalid VITE_API_BASE_URL: ${raw}`);
}

const platformHostsRaw =
  (import.meta.env.VITE_PLATFORM_HOSTS as string | undefined) ?? "";

export const env = {
  /** Empty = same-origin (production recommendation). No trailing slash. */
  apiBaseUrl: raw.replace(/\/$/, ""),
  /** Hosts that ARE the platform (comma-separated, e.g.
   *  "dastarkhwan.pk,www.dastarkhwan.pk"). On any other host the SPA is
   *  being served on a shop's own custom domain (or an unknown host)
   *  and boot resolves GET /domains/current. Leave unset only in dev:
   *  resolution still runs and a resolved shop still opens, but an
   *  unresolved host then falls back to the platform home page instead
   *  of a plain not-found, because the two cannot be told apart. */
  platformHosts: platformHostsRaw
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean),
};
