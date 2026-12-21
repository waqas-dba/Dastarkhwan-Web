import { env, parsePlatformHosts } from "./env";
import {
  EMPTY_RUNTIME_CONFIG,
  runtimeConfigSnapshot,
  setRuntimeConfigSnapshot,
  type RuntimeConfig,
} from "./runtimeConfig";

/** Defensive parser + bounded loader for GET /runtime-config.
 *  Lazy-loaded so validation code stays out of the entry bundle.
 *  Every failure resolves to the empty config; consumers fall back
 *  to build-time values. Unknown fields are ignored, never stored. */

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

/** Google's public OAuth client ID shape
 *  (<id>.apps.googleusercontent.com). Anything else — a secret, a URL,
 *  a truncated paste — is dropped and Google stays off, so a bad
 *  backend value can never render a button that cannot work. */
function googleClientId(value: unknown): string {
  if (typeof value !== "string") return "";
  const id = value.trim();
  if (!id || id.length > 255) return "";
  return /^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(id) ? id : "";
}

/** Pure parser: unknown payload in, validated config out. Exported for tests. */
export function parseRuntimeConfig(payload: unknown): RuntimeConfig {
  if (!isRecord(payload)) return { ...EMPTY_RUNTIME_CONFIG };
  const map = isRecord(payload.map) ? payload.map : {};
  const google = isRecord(payload.google) ? payload.google : {};
  const clientId = googleClientId(google.clientId);
  return {
    platformHosts: parsePlatformHosts(payload.platformHosts),
    mapTileUrl: publicHttpUrl(map.tileUrl),
    mapTileAttribution: attribution(map.tileAttribution),
    geocodingUrl: publicHttpUrl(map.geocodingUrl),
    // Enabled only with a usable public client ID: enabled-without-id
    // is a partial config and must fail closed (no fake button).
    googleEnabled: google.enabled === true && clientId !== "",
    googleClientId: clientId,
  };
}

let loadPromise: Promise<RuntimeConfig> | null = null;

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
      if (!response.ok) return runtimeConfigSnapshot();
      const contentType = response.headers.get("content-type") ?? "";
      if (!contentType.includes("json")) return runtimeConfigSnapshot();
      setRuntimeConfigSnapshot(parseRuntimeConfig(await response.json()));
      return runtimeConfigSnapshot();
    } catch {
      return runtimeConfigSnapshot();
    } finally {
      clearTimeout(timer);
    }
  })();
  return loadPromise;
}

export function resetRuntimeConfigLoaderForTests(): void {
  loadPromise = null;
}
