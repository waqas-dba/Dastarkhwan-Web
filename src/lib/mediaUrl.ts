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
