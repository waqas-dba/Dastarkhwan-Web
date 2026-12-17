/**
 * The ONE browser-geolocation helper (§19). Every surface that asks
 * "where is the customer?" goes through here so permission handling,
 * error wording inputs and distance maths stay identical.
 *
 * Privacy contract: coordinates are returned to the caller for the
 * immediate, visible purpose the customer just asked for — the
 * browser is asked ONLY on the customer's explicit tap (owner
 * 2026-12-16: location permission is optional; city+branch are the
 * mandatory selection, and opening the popup never prompts). This
 * helper never stores coordinates anywhere — no
 * local/session storage, no background fetching, no watch. Frontend
 * coordinates are a display hint only; delivery eligibility and
 * authorization always remain the backend's verdict.
 */

export interface LatLng {
  lat: number;
  lng: number;
}

export type GeolocationResult =
  | {
      status: "ok";
      coords: LatLng;
      /** Browser-reported accuracy radius in metres, or null when the
       *  browser did not report a usable one. Dine-in verification
       *  sends this to the backend, which judges exactness — the
       *  frontend never decides inside/outside itself. */
      accuracyMeters: number | null;
      /** When the fix was taken (epoch ms), when reported. */
      timestamp: number | null;
    }
  | { status: "denied" }
  | { status: "unavailable" }
  | { status: "timeout" }
  /** This browser has no geolocation API at all (distinct from a
   *  device that has one but cannot get a fix right now). */
  | { status: "unsupported" };

/** A coordinate pair we may do maths with: finite, in range, and not
 *  the (0, 0) "never set" sentinel some payloads carry. */
export function isValidLatLng(
  lat: number | null | undefined,
  lng: number | null | undefined,
): lat is number {
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

/**
 * Ask the browser for the current position once. Never throws.
 * Callers ask ONLY from an explicit customer tap ("Use My Current
 * Location") — never automatically on open — and must not retry
 * in a loop after a denial. City-level accuracy is enough for nearest-branch display,
 * so high accuracy (slower, more battery) stays off by default.
 */
/** True when this browser can be asked at all. Surfaces hide the
 *  location action when false; manual selection is unaffected. */
export function isGeolocationSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    "geolocation" in navigator &&
    typeof navigator.geolocation?.getCurrentPosition === "function"
  );
}

export function requestCurrentPosition(options?: {
  /** Milliseconds to wait for a fix (default 10s). */
  timeout?: number;
  /** Ask for the most exact fix the device can give. Off by default
   *  (city-level display); dine-in verification turns it on. */
  highAccuracy?: boolean;
  /** Legacy spellings kept working for existing callers. */
  timeoutMs?: number;
  enableHighAccuracy?: boolean;
}): Promise<GeolocationResult> {
  if (!isGeolocationSupported()) {
    return Promise.resolve({ status: "unsupported" });
  }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude: lat, longitude: lng, accuracy } = pos.coords;
        // Both coordinates or neither — a half/invalid location is
        // never handed to callers as if it were real.
        resolve(
          isValidLatLng(lat, lng)
            ? {
                status: "ok",
                coords: { lat, lng },
                accuracyMeters:
                  typeof accuracy === "number" &&
                  Number.isFinite(accuracy) &&
                  accuracy >= 0
                    ? accuracy
                    : null,
                timestamp:
                  typeof pos.timestamp === "number" &&
                  Number.isFinite(pos.timestamp)
                    ? pos.timestamp
                    : null,
              }
            : { status: "unavailable" },
        );
      },
      (err) => {
        // GeolocationPositionError codes: 1 denied, 2 unavailable,
        // 3 timeout. Anything unknown is honestly "unavailable".
        resolve({
          status:
            err.code === 1 ? "denied" : err.code === 3 ? "timeout" : "unavailable",
        });
      },
      {
        timeout: options?.timeout ?? options?.timeoutMs ?? 10_000,
        enableHighAccuracy:
          options?.highAccuracy ?? options?.enableHighAccuracy ?? false,
        maximumAge: 0,
      },
    );
  });
}

/** Great-circle distance in kilometres between two points. */
export function haversineKm(a: LatLng, b: LatLng): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Plain distance words for low-literacy customers: metres under a
 * kilometre (rounded to the nearest 50 m, "under 100 m" when very
 * close), one decimal under 10 km ("1.2 km"), whole kilometres
 * beyond that ("12 km"). Never more precision than GPS deserves.
 */
export function formatDistanceKm(km: number): string {
  if (!Number.isFinite(km) || km < 0) return "";
  if (km < 0.1) return "under 100 m";
  if (km < 1) {
    const metres = Math.round((km * 1000) / 50) * 50;
    return metres >= 1000 ? "1.0 km" : `${metres} m`; // never "1000 m"
  }
  if (km < 10) return `${km.toFixed(1)} km`;
  return `${Math.round(km)} km`;
}
