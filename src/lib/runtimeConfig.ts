import { env, parsePlatformHosts } from "./env";

/**
 * Backend-served PUBLIC runtime config (centralized configuration &
 * secrets program, proposal §4.8 / §6 decision 4 default: platform
 * hosts and map providers move off build-time baking, same pattern as
 * the already backend-served Firebase/captcha public config).
 *
 * ASSUMED CONTRACT — the backend lane owns the endpoint; no contract
 * was discoverable in the proposal/lanes, so this client is defensive
 * and the shape below is what the backend must serve (recorded in
 * lanes/E-fe-implementation.md for the coordinator to reconcile):
 *
 *   GET {apiBaseUrl}/runtime-config        (anonymous, public only)
 *   200 application/json
 *   {
 *     "platformHosts": ["dastarkhwan.pk", "www.dastarkhwan.pk"],
 *     "map": {
 *       "tileUrl": "https://tiles.example.com/{z}/{x}/{y}.png",
 *       "tileAttribution": "&copy; Example Maps contributors",
 *       "geocodingUrl": "https://geocode.example.com/search"
 *     }
 *   }
 *
 * Every field is optional; flat aliases (mapTileUrl /
 * mapTileAttribution / geocodingUrl at top level, platformHosts as a
 * comma-separated string) are also accepted so a small backend naming
 * difference degrades to working config instead of silent fallback.
 * NOTHING secret may ever be added to this payload: it is served to
 * anonymous browsers. Unknown fields are ignored, never stored.
 *
 * Honest states, no fake config: until the endpoint lands it answers
 * 404 / SPA HTML / network failure, and every consumer falls back to
 * the build-time VITE_* values (then the free OSM/Nominatim defaults
 * for maps) exactly as before this client existed. A malformed field
 * is dropped field-by-field; it never blanks a working fallback.
 */

export interface RuntimeConfig {
  /** Validated platform hostnames; empty = not provided by backend. */
  platformHosts: string[];
  mapTileUrl: string;
  mapTileAttribution: string;
  geocodingUrl: string;
}

export const EMPTY_RUNTIME_CONFIG: RuntimeConfig = {
  platformHosts: [],
  mapTileUrl: "",
  mapTileAttribution: "",
  geocodingUrl: "",
};

/** Boot must never hang on config: bounded wait, then build-time fallback. */
export const RUNTIME_CONFIG_TIMEOUT_MS = 2500;
export const RUNTIME_CONFIG_PATH = "/runtime-config";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Public http(s) URL only. Tile templates keep their {z}/{x}/{y}
 *  placeholders (URL parsing tolerates them); anything with embedded
 *  credentials, a non-http scheme, or whitespace is rejected so a bad
 *  backend value cannot smuggle a credentialed or script URL into
 *  tile/geocoding requests. */
function publicHttpUrl(value: unknown): string {
  if (typeof value !== "string") return "";
  const url = value.trim();
  if (!url || /\s/.test(url) || url.length > 2048) return "";
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    if (parsed.username || parsed.password) return "";
  } catch {
    return "";
  }
  return url;
}

/** Attribution is rendered as HTML by Leaflet (same trust as the
 *  build-time env value). Cap it and refuse script/event-handler
 *  shapes so a compromised config value cannot become stored XSS. */
function attribution(value: unknown): string {
  if (typeof value !== "string") return "";
  const text = value.trim();
  if (!text || text.length > 500) return "";
  if (/<\s*script\b/i.test(text) || /\son\w+\s*=/i.test(text) || /javascript:/i.test(text)) {
    return "";
  }
  return text;
}

/** Pure parser: unknown payload in, validated config out. Exported for tests. */
export function parseRuntimeConfig(payload: unknown): RuntimeConfig {
  if (!isRecord(payload)) return { ...EMPTY_RUNTIME_CONFIG };
  const map = isRecord(payload.map) ? payload.map : {};
  return {
    platformHosts: parsePlatformHosts(payload.platformHosts),
    mapTileUrl: publicHttpUrl(map.tileUrl ?? payload.mapTileUrl),
    mapTileAttribution: attribution(map.tileAttribution ?? payload.mapTileAttribution),
    geocodingUrl: publicHttpUrl(map.geocodingUrl ?? payload.geocodingUrl),
  };
}

let snapshot: RuntimeConfig = EMPTY_RUNTIME_CONFIG;
let loadPromise: Promise<RuntimeConfig> | null = null;

/** Last successfully loaded config (empty until/unless the backend answers). */
export function runtimeConfigSnapshot(): RuntimeConfig {
  return snapshot;
}

/**
 * Load once per page load (concurrent callers share the promise).
 * Never rejects: any failure — endpoint not landed yet (404), SPA
 * HTML fallback, non-JSON, timeout, network down — resolves to the
 * empty config and consumers use build-time fallbacks. The failure is
 * not retried within the page load, so a missing endpoint costs one
 * bounded request, not a polling loop.
 */
export function loadRuntimeConfig(
  fetchFn: typeof fetch = (...args) => fetch(...args),
): Promise<RuntimeConfig> {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), RUNTIME_CONFIG_TIMEOUT_MS);
    try {
      const response = await fetchFn(`${env.apiBaseUrl}${RUNTIME_CONFIG_PATH}`, {
        method: "GET",
        headers: { Accept: "application/json" },
        credentials: "same-origin",
        signal: controller.signal,
      });
      if (!response.ok) return snapshot;
      const contentType = response.headers.get("content-type") ?? "";
      if (!contentType.includes("json")) return snapshot;
      snapshot = parseRuntimeConfig(await response.json());
      return snapshot;
    } catch {
      return snapshot;
    } finally {
      clearTimeout(timer);
    }
  })();
  return loadPromise;
}

/** Effective platform hosts: backend list merged over build-time list.
 *  Merge (not replace) so a backend list that omits a host the bundle
 *  was built with cannot silently turn the platform host into an
 *  unknown custom domain; either source naming the host is enough. */
export function effectivePlatformHosts(runtime: RuntimeConfig = snapshot): string[] {
  return [...new Set([...env.platformHosts, ...runtime.platformHosts])];
}

/** Test-only reset of the once-per-page-load cache. */
export function resetRuntimeConfigForTests(): void {
  snapshot = EMPTY_RUNTIME_CONFIG;
  loadPromise = null;
}
