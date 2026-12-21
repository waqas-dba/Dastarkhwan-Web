import { runtimeConfigSnapshot } from "./runtimeConfig";

/**
 * Map providers are CONFIGURABLE, never hard-coded in components
 * (Complete Interactive Map Editor, 2026-12-16). Defaults are the free
 * OpenStreetMap tile service and the free Nominatim search endpoint —
 * no API key, no paid service.
 *
 * Precedence (centralized config program): backend-served runtime
 * config (src/lib/runtimeConfig.ts) wins, then build-time env
 * (VITE_MAP_TILE_URL / VITE_MAP_TILE_ATTRIBUTION / VITE_GEOCODING_URL),
 * then the free defaults. Before the backend endpoint lands — or if
 * it fails — behaviour is exactly the old build-time behaviour.
 * A deployment can point these at its own tile/geocoding server
 * (recommended before heavy production use: public OSM/Nominatim have
 * fair-use policies).
 *
 * Values are read at call time (not module load) so tests and the
 * runtime config can override them. main.tsx starts the runtime
 * fetch at boot, so by the time a map opens it has normally landed;
 * a map opened earlier simply uses the build-time/default provider.
 * Anything VITE_* / runtime-config is public by definition — never
 * put a secret key in these.
 */

export const DEFAULT_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const DEFAULT_TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
export const DEFAULT_GEOCODING_URL = "https://nominatim.openstreetmap.org/search";

function envValue(value: string | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

export interface MapTileConfig {
  url: string;
  attribution: string;
}

export function mapTileConfig(): MapTileConfig {
  const runtime = runtimeConfigSnapshot();
  return {
    url: runtime.mapTileUrl || envValue(import.meta.env.VITE_MAP_TILE_URL) || DEFAULT_TILE_URL,
    attribution:
      runtime.mapTileAttribution ||
      envValue(import.meta.env.VITE_MAP_TILE_ATTRIBUTION) ||
      DEFAULT_TILE_ATTRIBUTION,
  };
}

export function geocodingUrl(): string {
  const runtime = runtimeConfigSnapshot();
  return (
    runtime.geocodingUrl || envValue(import.meta.env.VITE_GEOCODING_URL) || DEFAULT_GEOCODING_URL
  );
}

/** True only when the deployment configured its OWN geocoding endpoint
 *  (runtime config or build-time env). The public Nominatim default is
 *  submit-only search (its fair-use policy forbids autocomplete-style
 *  querying); a self-hosted/custom endpoint may use debounced
 *  search-as-you-type. */
export function hasCustomGeocodingUrl(): boolean {
  const effective = geocodingUrl();
  return effective !== "" && effective !== DEFAULT_GEOCODING_URL;
}
