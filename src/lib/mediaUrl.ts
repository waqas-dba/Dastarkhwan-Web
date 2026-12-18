import { env } from "./env";

/**
 * Resolve a stored picture URL for display. Uploaded pictures are stored
 * as relative "/media/files/…" paths (the backend's own media URLs).
 * Used raw as an <img src>, the browser resolves them against the
 * FRONTEND origin — correct only when the SPA and API share an origin
 * (production recommendation / Vite dev proxy). When the API lives on
 * another address (VITE_API_BASE_URL set), every uploaded logo, cover
 * and food photo 404s: preview shows a "File added" chip and the
 * storefront hero shows no picture (owner report 2026-12-15).
 * Prefix our own media paths with the API base; absolute URLs and
 * same-origin setups pass through unchanged.
 */
export function resolveMediaUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (url.startsWith("/media/") && env.apiBaseUrl) return `${env.apiBaseUrl}${url}`;
  return url;
}

/**
 * Q-15a (L10-05): responsive variants generated at upload live beside
 * the original as "{stem}-{320|640|1200}.webp"; the serving endpoint
 * falls back to the original bytes when a variant does not exist
 * (legacy upload), so a srcSet built from the stored URL alone is
 * always safe. Pasted external URLs stay single-size (honest
 * fallback): no srcSet is invented for them.
 */
const UPLOADED_MEDIA = /^\/media\/files\/([0-9a-f]{32})\/([0-9a-f]{32})\.(?:jpg|png|webp)$/i;
export const MEDIA_VARIANT_WIDTHS = [320, 640, 1200] as const;

export function mediaVariantUrl(
  url: string | null | undefined,
  width: (typeof MEDIA_VARIANT_WIDTHS)[number],
): string | null {
  if (!url) return null;
  const match = UPLOADED_MEDIA.exec(url);
  if (!match) return resolveMediaUrl(url);
  return resolveMediaUrl(`/media/files/${match[1]}/${match[2]}-${width}.webp`);
}

export function mediaSrcSet(url: string | null | undefined): string | undefined {
  if (!url || !UPLOADED_MEDIA.test(url)) return undefined;
  return MEDIA_VARIANT_WIDTHS.map((w) => `${mediaVariantUrl(url, w)} ${w}w`).join(", ");
}
