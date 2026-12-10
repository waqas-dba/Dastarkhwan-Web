import { describe, expect, it } from "vitest";
import { isValidPolygon, ringFromLatLngs, serializePolygon } from "./polygon";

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
