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

/** One vertex rule both sides: at most 100 different corners (the zones
 *  API returns the platform cap; editors pass it in). Rings saved before
 *  the cap are grandfathered — pass their stored corner count so they
 *  stay editable unchanged or shrunk, never grown. */
export const MAX_POLYGON_POINTS = 100;

function segmentsCross(a: LatLngPair, b: LatLngPair, c: LatLngPair, d: LatLngPair): boolean {
  const orient = (p: LatLngPair, q: LatLngPair, r: LatLngPair) =>
    Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  const o1 = orient(a, b, c), o2 = orient(a, b, d), o3 = orient(c, d, a), o4 = orient(c, d, b);
  return o1 !== 0 && o2 !== 0 && o3 !== 0 && o4 !== 0 && o1 !== o2 && o3 !== o4;
}

/** Plain-words problem with a drawn delivery area, mirroring the backend
 *  polygon validator (D-05): 3–200 points, in-range coordinates, no
 *  repeated neighbouring points, real area, no crossing edges. */
export function polygonProblem(
  ring: readonly (readonly number[])[] | null | undefined,
  maxPoints: number = MAX_POLYGON_POINTS,
  grandfatheredPoints = 0,
): string | null {
  const points = serializePolygon(ring);
  if (!points) return "Draw your delivery area on the map first — tap points around your area, then tap the first point again to finish.";
  const distinct = new Set(points.map(([lat, lng]) => `${lat},${lng}`)).size;
  if (distinct < 3)
    return "That area needs at least 3 different corners. Please draw around your delivery area.";
  if (distinct > Math.max(maxPoints, grandfatheredPoints))
    return `That area has too many corners (over ${maxPoints}). Please draw it again with fewer corners.`;
  for (const [lat, lng] of points) {
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180)
      return "That area is not on the map properly. Please draw it again.";
  }
  for (let i = 1; i < points.length; i++) {
    if (points[i]![0] === points[i - 1]![0] && points[i]![1] === points[i - 1]![1])
      return "That area has the same point twice in a row. Please draw it again.";
  }
  let area2 = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i]!;
    const [x2, y2] = points[(i + 1) % points.length]!;
    area2 += x1 * y2 - x2 * y1;
  }
  if (Math.abs(area2) < 1e-12)
    return "That area is just a line, not a shape. Please draw around your delivery area.";
  const n = points.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsCross(points[i]!, points[(i + 1) % n]!, points[j]!, points[(j + 1) % n]!))
        return "That area crosses over itself. Please draw it again so the line does not cross.";
    }
  }
  return null;
}

export function isValidPolygon(
  ring: readonly (readonly number[])[] | null | undefined,
  maxPoints: number = MAX_POLYGON_POINTS,
  grandfatheredPoints = 0,
): boolean {
  return polygonProblem(ring, maxPoints, grandfatheredPoints) === null;
}
