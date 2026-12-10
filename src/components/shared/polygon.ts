/**
 * Delivery-area polygon helpers (Phase 8). The wire shape is a ring of
 * [lat, lng] pairs with NO duplicate closing point — the backend closes the
 * ring itself. Pure functions so the serialization is unit-testable without
 * Leaflet.
 */

export type LatLngPair = [number, number];

const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;

function dropClosingPoint(points: LatLngPair[]): LatLngPair[] {
  const out = [...points];
  while (out.length > 1) {
    const first = out[0] as LatLngPair;
    const last = out[out.length - 1] as LatLngPair;
    if (first[0] === last[0] && first[1] === last[1]) out.pop();
    else break;
  }
  return out;
}

/** Leaflet/Geoman layer latlngs → wire ring. */
export function ringFromLatLngs(latlngs: { lat: number; lng: number }[]): LatLngPair[] {
  return dropClosingPoint(
    latlngs
      .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
      .map((p) => [round6(p.lat), round6(p.lng)] as LatLngPair),
  );
}

/** Clean a ring for the wire: valid finite pairs only, closing duplicate
 *  removed, coordinates rounded to 6dp (~0.1 m). Returns null when the ring
 *  cannot be a polygon (fewer than 3 distinct points). */
export function serializePolygon(
  ring: readonly (readonly number[])[] | null | undefined,
): LatLngPair[] | null {
  if (!ring) return null;
  const points: LatLngPair[] = [];
  for (const p of ring) {
    const lat = p[0];
    const lng = p[1];
    if (typeof lat !== "number" || typeof lng !== "number") continue;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    points.push([round6(lat), round6(lng)]);
  }
  const cleaned = dropClosingPoint(points);
  return cleaned.length >= 3 ? cleaned : null;
}

export function isValidPolygon(
  ring: readonly (readonly number[])[] | null | undefined,
): boolean {
  return serializePolygon(ring) !== null;
}
