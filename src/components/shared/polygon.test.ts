import { describe, expect, it } from "vitest";
import { isValidPolygon, polygonProblem, ringFromLatLngs, serializePolygon } from "./polygon";

const SQUARE: [number, number][] = [
  [33.7294, 73.0931],
  [33.7294, 73.1031],
  [33.7194, 73.1031],
  [33.7194, 73.0931],
];

describe("polygon ring serialization", () => {
  it("keeps a plain ring as [lat,lng] pairs, unchanged", () => {
    expect(serializePolygon(SQUARE)).toEqual(SQUARE);
  });

  it("drops a duplicate closing point — the backend closes the ring", () => {
    const closed = [...SQUARE, SQUARE[0] as [number, number]];
    expect(serializePolygon(closed)).toEqual(SQUARE);
  });

  it("rejects rings that cannot be a polygon", () => {
    expect(serializePolygon(null)).toBeNull();
    expect(serializePolygon(undefined)).toBeNull();
    expect(serializePolygon([])).toBeNull();
    expect(serializePolygon([[33.7, 73.09]])).toBeNull();
    expect(serializePolygon([SQUARE[0]!, SQUARE[1]!])).toBeNull();
    // A "ring" that is just a point repeated closes down to nothing.
    expect(serializePolygon([SQUARE[0]!, SQUARE[0]!, SQUARE[0]!])).toBeNull();
    expect(isValidPolygon(SQUARE)).toBe(true);
    expect(isValidPolygon([[1, 2]])).toBe(false);
  });

  it("drops non-finite points and rounds to 6 decimal places", () => {
    const out = serializePolygon([
      [33.72940001, 73.09310001],
      [Number.NaN, 73.1],
      [33.7294, 73.1031],
      [33.7194, 73.1031],
    ]);
    expect(out).toEqual([
      [33.7294, 73.0931],
      [33.7294, 73.1031],
      [33.7194, 73.1031],
    ]);
  });
});

describe("ringFromLatLngs (Leaflet layer → wire ring)", () => {
  it("maps {lat,lng} objects to pairs and drops the closing duplicate", () => {
    const latlngs = [
      { lat: 33.7294, lng: 73.0931 },
      { lat: 33.7294, lng: 73.1031 },
      { lat: 33.7194, lng: 73.1031 },
      { lat: 33.7294, lng: 73.0931 }, // closing duplicate some tools add
    ];
    expect(ringFromLatLngs(latlngs)).toEqual([
      [33.7294, 73.0931],
      [33.7294, 73.1031],
      [33.7194, 73.1031],
    ]);
  });
});

describe("polygonProblem backend parity (touching/collinear + total cap)", () => {
  it("rejects a vertex lying on a non-neighbour edge", () => {
    // Last corner sits exactly on the first edge.
    const touching: [number, number][] = [
      [31.5, 74.3],
      [31.5, 74.4],
      [31.6, 74.4],
      [31.6, 74.3],
      [31.5, 74.35],
    ];
    expect(polygonProblem(touching)).toMatch(/crosses over itself/);
  });

  it("rejects a repeated non-neighbour vertex", () => {
    const repeated: [number, number][] = [
      [31.5, 74.3],
      [31.5, 74.4],
      [31.6, 74.4],
      [31.5, 74.3],
      [31.6, 74.3],
    ];
    expect(polygonProblem(repeated)).toMatch(/crosses over itself/);
  });

  it("rejects collinear overlapping edges", () => {
    const overlapping: [number, number][] = [
      [31.5, 74.3],
      [31.5, 74.4],
      [31.6, 74.4],
      [31.6, 74.35],
      [31.5, 74.35],
      [31.5, 74.32],
    ];
    expect(polygonProblem(overlapping)).toMatch(/crosses over itself/);
  });

  it("still accepts a plain ring and one with a closing duplicate", () => {
    expect(polygonProblem(SQUARE)).toBeNull();
    expect(polygonProblem([...SQUARE, SQUARE[0] as [number, number]])).toBeNull();
  });

  it("caps TOTAL points at distinctCap + 1, not just distinct corners", () => {
    // 4 distinct corners (cap 4) but 6 raw points: over distinctCap + 1.
    const padded = [...SQUARE, SQUARE[1] as [number, number], SQUARE[2] as [number, number]];
    expect(padded).toHaveLength(6);
    expect(polygonProblem(padded, 4)).toMatch(/too many corners/);
    // The +1 allowance is exactly the closing duplicate.
    expect(polygonProblem([...SQUARE, SQUARE[0] as [number, number]], 4)).toBeNull();
    // Grandfathering raises both caps together.
    expect(polygonProblem(padded, 4, 6)).not.toMatch(/too many corners/);
    const overGrandfathered = [...padded, SQUARE[3] as [number, number], SQUARE[0] as [number, number]];
    expect(polygonProblem(overGrandfathered, 4, 6)).toMatch(/too many corners/);
  });
});
