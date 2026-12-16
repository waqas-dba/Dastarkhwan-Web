import { geocodingUrl, hasCustomGeocodingUrl } from "./mapConfig";
import { isValidLatLng, type LatLng } from "./geolocation";

/**
 * Place search for the map editor (free/open-source only by default:
 * Nominatim, the OpenStreetMap search service; provider URL is
 * configurable via VITE_GEOCODING_URL — see mapConfig.ts).
 *
 * Fair-use contract (Nominatim usage policy): this is NOT an
 * autocomplete firehose. With the default public Nominatim endpoint
 * callers search ONLY on submit (Enter / Search button). Debounced
 * search-as-you-type (at least 600 ms) is allowed only when the
 * deployment configured its own VITE_GEOCODING_URL. Queries need 3+
 * characters and results are capped at 5, enforced here as well so
 * no caller can accidentally break them.
 */

export interface GeocodeResult {
  /** Human-readable place name, e.g. "DHA Phase 2, Lahore, Punjab, Pakistan". */
  label: string;
  coords: LatLng;
}

export const GEOCODING_MIN_QUERY = 3;
export const GEOCODING_MAX_RESULTS = 5;
export const GEOCODING_DEBOUNCE_MS = 600;

/** Debounced search-as-you-type is opt-in via a custom endpoint; the
 *  default Nominatim service is submit-only. Read at call time so the
 *  configured endpoint is always the one judged. */
export function isDebouncedGeocodingEnabled(): boolean {
  return hasCustomGeocodingUrl();
}

/** Plain-words failure the UI can show as-is. */
export class GeocodingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GeocodingError";
  }
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

interface NominatimRow {
  display_name?: unknown;
  lat?: unknown;
  lon?: unknown;
}

/** Parse a Nominatim-shaped JSON payload into safe results. Rows with
 *  missing/out-of-range coordinates or no name are dropped, never
 *  guessed at. Exported for unit tests. */
export function parseGeocodeResults(payload: unknown): GeocodeResult[] {
  if (!Array.isArray(payload)) return [];
  const out: GeocodeResult[] = [];
  for (const row of payload as NominatimRow[]) {
    const label = typeof row?.display_name === "string" ? row.display_name.trim() : "";
    const lat =
      typeof row?.lat === "string" || typeof row?.lat === "number" ? Number(row.lat) : NaN;
    const lng =
      typeof row?.lon === "string" || typeof row?.lon === "number" ? Number(row.lon) : NaN;
    if (!label || !isValidLatLng(lat, lng)) continue;
    out.push({ label, coords: { lat, lng } });
    if (out.length >= GEOCODING_MAX_RESULTS) break;
  }
  return out;
}

/**
 * Search for a place. Short queries return [] without any network
 * call. Network/HTTP failures throw GeocodingError with plain words;
 * an aborted search (caller cancelled) rethrows the abort so the UI
 * can ignore it silently.
 */
export async function searchPlaces(
  query: string,
  options?: { fetchFn?: FetchFn; signal?: AbortSignal; endpoint?: string },
): Promise<GeocodeResult[]> {
  const q = query.trim();
  if (q.length < GEOCODING_MIN_QUERY) return [];
  const endpoint = options?.endpoint ?? geocodingUrl();
  const separator = endpoint.includes("?") ? "&" : "?";
  const url =
    `${endpoint}${separator}q=${encodeURIComponent(q)}` +
    `&format=jsonv2&limit=${GEOCODING_MAX_RESULTS}&addressdetails=0`;
  const fetchFn = options?.fetchFn ?? ((input, init) => fetch(input, init));
  let response: Response;
  try {
    response = await fetchFn(url, {
      signal: options?.signal,
      headers: { Accept: "application/json" },
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new GeocodingError(
      "Place search could not reach the map service. Check your internet and try again, or tap the map yourself.",
    );
  }
  if (!response.ok) {
    throw new GeocodingError(
      "Place search is not working right now. You can still tap the map yourself.",
    );
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new GeocodingError(
      "Place search gave an answer we could not read. You can still tap the map yourself.",
    );
  }
  return parseGeocodeResults(payload);
}
