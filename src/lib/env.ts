/** Only VITE_* values exist here, and anything VITE_* is public by definition.
 *  There are no secrets in the SPA, ever. This is intentionally hand-rolled
 *  (no Zod): env parsing sits in the entry bundle of every route, and pulling
 *  a validation library into it would break the storefront size budget. */
const raw = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "";
if (raw !== "" && !/^https?:\/\//.test(raw) && !raw.startsWith("/")) {
  throw new Error(`Invalid VITE_API_BASE_URL: ${raw}`);
}

export const env = {
  /** Empty = same-origin (production recommendation). No trailing slash. */
  apiBaseUrl: raw.replace(/\/$/, ""),
};
