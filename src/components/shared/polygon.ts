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

/** Segment intersection with the SAME touching/collinear rules as the
 *  backend GeoPolygon.Validate: a proper crossing counts, and so does
 *  touching — a vertex lying on a non-neighbour edge, a repeated
 *  non-neighbour vertex, or collinear overlapping edges. (The old
 *  proper-crossing-only check let those rings through to a backend
 *  refusal.) Coordinates are [lat, lng]; the axis order flips cross
 *  signs but never changes zero/intersection verdicts. */
function segmentsIntersect(a: LatLngPair, b: LatLngPair, c: LatLngPair, d: LatLngPair): boolean {
  const cross = (o: LatLngPair, p: LatLngPair, q: LatLngPair) =>
    (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const onSegment = (p: LatLngPair, u: LatLngPair, v: LatLngPair) =>
    Math.min(u[0], v[0]) <= p[0] &&
    p[0] <= Math.max(u[0], v[0]) &&
    Math.min(u[1], v[1]) <= p[1] &&
    p[1] <= Math.max(u[1], v[1]);
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0)))
    return true;
  return (
    (d1 === 0 && onSegment(a, c, d)) ||
    (d2 === 0 && onSegment(b, c, d)) ||
    (d3 === 0 && onSegment(c, a, b)) ||
    (d4 === 0 && onSegment(d, a, b))
  );
}

/** Plain-words problem with a drawn delivery area, mirroring the backend
 *  polygon validator (GeoPolygon.Validate): at least 3 different corners,
 *  distinct-corner cap (grandfathered for a stored ring) plus a total
 *  point cap of distinctCap + 1 (the +1 is the optional closing
 *  duplicate) under a hard 501 ceiling, in-range coordinates, no
 *  repeated neighbouring points, real area, no crossing or touching
 *  edges. */
export function polygonProblem(
  ring: readonly (readonly number[])[] | null | undefined,
  maxPoints: number = MAX_POLYGON_POINTS,
  grandfatheredPoints = 0,
): string | null {
  const points = serializePolygon(ring);
  if (!points) return "Draw your delivery area on the map first — tap points around your area, then tap the first point again to finish.";
  const distinctCap = Math.max(maxPoints, grandfatheredPoints);
  const distinct = new Set(points.map(([lat, lng]) => `${lat},${lng}`)).size;
  // Total-count cap on the RAW ring (before the closing duplicate is
  // dropped): distinctCap + 1, hard ceiling 501 — backend parity, so a
  // ring padded with repeated corners cannot slip past the distinct cap.
  if ((ring?.length ?? 0) > 501 || (ring?.length ?? 0) > distinctCap + 1 || distinct > distinctCap)
    return `That area has too many corners (over ${maxPoints}). Please draw it again with fewer corners.`;
  if (distinct < 3)
    return "That area needs at least 3 different corners. Please draw around your delivery area.";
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
      if (segmentsIntersect(points[i]!, points[(i + 1) % n]!, points[j]!, points[(j + 1) % n]!))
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
