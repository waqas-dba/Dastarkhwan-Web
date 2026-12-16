/**
 * Map providers are CONFIGURABLE, never hard-coded in components
 * (Complete Interactive Map Editor, 2026-12-16). Defaults are the free
 * OpenStreetMap tile service and the free Nominatim search endpoint —
 * no API key, no paid service. A deployment can point these at its own
 * tile/geocoding server (recommended before heavy production use:
 * public OSM/Nominatim have fair-use policies) through build-time env:
 *
 *   VITE_MAP_TILE_URL          e.g. https://tiles.example.com/{z}/{x}/{y}.png
 *   VITE_MAP_TILE_ATTRIBUTION  attribution HTML/text for that provider
 *   VITE_GEOCODING_URL         e.g. https://geocode.example.com/search
 *
 * Values are read at call time (not module load) so tests and a future
 * runtime config can override them. Anything VITE_* is public by
 * definition — never put a secret key in these.
 */

export const DEFAULT_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const DEFAULT_TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
export const DEFAULT_GEOCODING_URL = "https://nominatim.openstreetmap.org/search";

function envValue(name: string): string {
  const raw = (import.meta.env as Record<string, unknown>)[name];
  return typeof raw === "string" ? raw.trim() : "";
}

export interface MapTileConfig {
  url: string;
  attribution: string;
}

export function mapTileConfig(): MapTileConfig {
  return {
    url: envValue("VITE_MAP_TILE_URL") || DEFAULT_TILE_URL,
    attribution: envValue("VITE_MAP_TILE_ATTRIBUTION") || DEFAULT_TILE_ATTRIBUTION,
  };
}

export function geocodingUrl(): string {
  return envValue("VITE_GEOCODING_URL") || DEFAULT_GEOCODING_URL;
}

/** True only when the deployment configured its OWN geocoding endpoint.
 *  The public Nominatim default is submit-only search (its fair-use
 *  policy forbids autocomplete-style querying); a self-hosted/custom
 *  endpoint may use debounced search-as-you-type. */
export function hasCustomGeocodingUrl(): boolean {
  const custom = envValue("VITE_GEOCODING_URL");
  return custom !== "" && custom !== DEFAULT_GEOCODING_URL;
}
