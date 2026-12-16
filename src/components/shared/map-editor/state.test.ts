import { describe, expect, it } from "vitest";
import {
  addPolygonVertex,
  bestRadiusUnit,
  clampRadiusMeters,
  cleanDraftPoints,
  defaultTool,
  deletePolygonVertex,
  draftProblem,
  draftReducer,
  draftResult,
  draftsEqual,
  eastOf,
  distanceMeters,
  finishPolygon,
  formatRadius,
  initHistory,
  initialDraft,
  insertPolygonVertex,
  metersToUnit,
  movePolygonBy,
  quantizeRadiusMeters,
  radiusToSlider,
  sliderToRadius,
  movePolygonVertex,
  saveLabelForMode,
  titleForMode,
  unitToMeters,
  type MapDraft,
} from "./state";

const SQUARE: [number, number][] = [
  [31.5, 74.34],
  [31.5, 74.38],
  [31.54, 74.38],
  [31.54, 74.34],
];

describe("mode titles, save labels, default tools", () => {
  it("gives every mode a plain title and footer save label", () => {
    expect(titleForMode("store-location")).toMatch(/shop/i);
    expect(titleForMode("branch-location")).toMatch(/branch/i);
    expect(saveLabelForMode("store-location")).toBe("Save Location");
    expect(saveLabelForMode("circle-zone-edit")).toBe("Save Circle");
    expect(saveLabelForMode("polygon-zone-create")).toBe("Save Zone");
    expect(saveLabelForMode("view-only")).toBe("Close");
  });

  it("picks one explicit tool per mode — no conflicting handlers", () => {
    expect(defaultTool("view-only", { kind: "view" })).toBe("pan");
    expect(defaultTool("branch-location", { kind: "location", point: null })).toBe("place");
    expect(
      defaultTool("polygon-zone-create", { kind: "polygon", points: [], finished: false }),
    ).toBe("draw");
    expect(
      defaultTool("polygon-zone-edit", { kind: "polygon", points: SQUARE, finished: true }),
    ).toBe("edit");
  });
});

describe("radius unit conversion (stored in metres)", () => {
  it("converts m <-> km both ways without drift", () => {
    expect(unitToMeters(5, "km")).toBe(5000);
    expect(unitToMeters(250, "m")).toBe(250);
    expect(unitToMeters(0.2, "km")).toBe(200);
    expect(metersToUnit(5000, "km")).toBe(5);
    expect(metersToUnit(250, "m")).toBe(250);
    // 10 m precision parity with the backend 2dp radiusKm: floor,
    // never round up (1234 m -> 1230 m, 1.234 km -> 1.23 km).
    expect(metersToUnit(1234, "km")).toBe(1.23);
    expect(metersToUnit(1234, "m")).toBe(1230);
    expect(unitToMeters(1.234, "km")).toBe(1230);
    expect(unitToMeters(1234, "m")).toBe(1230);
    expect(unitToMeters(0.29, "km")).toBe(290);
    expect(quantizeRadiusMeters(1239)).toBe(1230);
    expect(formatRadius(1234)).toBe("1.23 km");
    expect(formatRadius(123)).toBe("120 m");
  });

  it("formats and picks the readable unit", () => {
    expect(formatRadius(250)).toBe("250 m");
    expect(formatRadius(5000)).toBe("5 km");
    expect(formatRadius(1500)).toBe("1.5 km");
    expect(formatRadius(null)).toBe("not set");
    expect(bestRadiusUnit(200)).toBe("m");
    expect(bestRadiusUnit(2000)).toBe("km");
    expect(bestRadiusUnit(null)).toBe("km");
  });

  it("clamps to the allowed range", () => {
    expect(clampRadiusMeters(1)).toBe(10);
    expect(clampRadiusMeters(999_999)).toBe(50_000);
    expect(clampRadiusMeters(999_999, 5_000)).toBe(5_000);
    expect(clampRadiusMeters(1234, 5_000)).toBe(1230);
  });

  it("log slider reaches small and large radii, quantized and capped", () => {
    expect(sliderToRadius(0, 100_000)).toBe(10);
    expect(sliderToRadius(1000, 100_000)).toBe(100_000);
    expect(sliderToRadius(1000, 5_000)).toBe(5_000);
    // Small radii get real thumb travel: 200 m and 300 m are far apart
    // on the log scale, unlike a linear 10 m..100 km slider.
    expect(radiusToSlider(300, 100_000) - radiusToSlider(200, 100_000)).toBeGreaterThan(30);
    for (const m of [50, 200, 1230, 5000, 50_000]) {
      const back = sliderToRadius(radiusToSlider(m, 100_000), 100_000);
      expect(back % 10).toBe(0);
      expect(Math.abs(back - m) / m).toBeLessThan(0.06);
    }
  });
});

describe("polygon draft editing", () => {
  const empty: Extract<MapDraft, { kind: "polygon" }> = {
    kind: "polygon",
    points: [],
    finished: false,
  };

  it("adds corners, ignores the same point twice in a row", () => {
    const one = addPolygonVertex(empty, { lat: 31.5, lng: 74.34 });
    expect(one?.points).toHaveLength(1);
    expect(addPolygonVertex(one!, { lat: 31.5, lng: 74.34 })).toBeNull();
  });

  it("tapping the first corner finishes instead of duplicating it", () => {
    let d = empty;
    for (const [lat, lng] of SQUARE) d = addPolygonVertex(d, { lat, lng })!;
    const done = addPolygonVertex(d, { lat: SQUARE[0]![0], lng: SQUARE[0]![1] });
    expect(done?.finished).toBe(true);
    expect(done?.points).toEqual(SQUARE);
  });

  it("cleans duplicate neighbours and closing duplicates", () => {
    expect(cleanDraftPoints([...SQUARE, SQUARE[0]!])).toEqual(SQUARE);
    expect(cleanDraftPoints([SQUARE[0]!, SQUARE[0]!, SQUARE[1]!])).toEqual([SQUARE[0], SQUARE[1]]);
  });

  it("moves, inserts, deletes corners and moves the whole shape", () => {
    expect(movePolygonVertex(SQUARE, 0, { lat: 31.49, lng: 74.33 })[0]).toEqual([31.49, 74.33]);
    const inserted = insertPolygonVertex(SQUARE, 0);
    expect(inserted).toHaveLength(5);
    expect(inserted[1]).toEqual([31.5, 74.36]);
    expect(deletePolygonVertex(SQUARE, 2)).toHaveLength(3);
    expect(movePolygonBy(SQUARE, 0.01, -0.01)[0]).toEqual([31.51, 74.33]);
  });

  it("finishPolygon cleans and marks finished", () => {
    const d = finishPolygon({ kind: "polygon", points: [...SQUARE, SQUARE[0]!], finished: false });
    expect(d).toEqual({ kind: "polygon", points: SQUARE, finished: true });
  });
});

describe("validation and results", () => {
  it("location needs a point", () => {
    expect(draftProblem("branch-location", { kind: "location", point: null })).toMatch(
      /Tap the map/,
    );
    expect(
      draftProblem("branch-location", { kind: "location", point: { lat: 31.5, lng: 74.3 } }),
    ).toBeNull();
  });

  it("circle needs centre and a sane radius; fixed centre is named", () => {
    expect(
      draftProblem("circle-zone-create", { kind: "circle", center: null, radiusMeters: 1000 }),
    ).toMatch(/middle of the circle/);
    expect(
      draftProblem(
        "circle-zone-create",
        { kind: "circle", center: null, radiusMeters: 1000 },
        { centerFixed: true },
      ),
    ).toMatch(/branch pin/);
    expect(
      draftProblem("circle-zone-edit", {
        kind: "circle",
        center: { lat: 31.5, lng: 74.3 },
        radiusMeters: 5,
      }),
    ).toMatch(/too small/);
    expect(
      draftProblem(
        "circle-zone-edit",
        { kind: "circle", center: { lat: 31.5, lng: 74.3 }, radiusMeters: 60_000 },
        { maxRadiusMeters: 50_000 },
      ),
    ).toMatch(/too wide/);
    // Grandfathered stored radius over today's cap: keep/shrink is
    // fine, growing past the stored size is blocked in plain words.
    const stored = { maxRadiusMeters: 12_000, grandfatheredRadiusMeters: 12_000 };
    expect(
      draftProblem(
        "circle-zone-edit",
        { kind: "circle", center: { lat: 31.5, lng: 74.3 }, radiusMeters: 12_000 },
        stored,
      ),
    ).toBeNull();
    expect(
      draftProblem(
        "circle-zone-edit",
        { kind: "circle", center: { lat: 31.5, lng: 74.3 }, radiusMeters: 11_000 },
        stored,
      ),
    ).toBeNull();
    expect(
      draftProblem(
        "circle-zone-edit",
        { kind: "circle", center: { lat: 31.5, lng: 74.3 }, radiusMeters: 12_010 },
        stored,
      ),
    ).toMatch(/cannot grow past the 12 km you already saved/);
  });

  it("rejects (0,0) and out-of-range points and centres", () => {
    expect(
      draftProblem("store-location", { kind: "location", point: { lat: 0, lng: 0 } }),
    ).toMatch(/not on the map properly/);
    expect(
      draftProblem("branch-location", { kind: "location", point: { lat: 91, lng: 74.3 } }),
    ).toMatch(/not on the map properly/);
    expect(
      draftProblem("circle-zone-edit", {
        kind: "circle",
        center: { lat: 0, lng: 0 },
        radiusMeters: 1000,
      }),
    ).toMatch(/middle of the circle is not on the map properly/);
    expect(
      draftProblem("circle-zone-edit", {
        kind: "circle",
        center: { lat: 31.5, lng: 181 },
        radiusMeters: 1000,
      }),
    ).toMatch(/not on the map properly/);
  });

  it("polygon must be finished, then polygon.ts rules apply", () => {
    expect(
      draftProblem("polygon-zone-create", { kind: "polygon", points: SQUARE, finished: false }),
    ).toMatch(/Finish Drawing/);
    expect(
      draftProblem("polygon-zone-edit", { kind: "polygon", points: SQUARE, finished: true }),
    ).toBeNull();
    // Crossing (bow-tie) shape is refused in plain words.
    const bowTie: [number, number][] = [
      [31.5, 74.34],
      [31.54, 74.38],
      [31.5, 74.38],
      [31.53, 74.34],
    ];
    expect(
      draftProblem("polygon-zone-edit", { kind: "polygon", points: bowTie, finished: true }),
    ).toMatch(/crosses over itself/);
  });

  it("results carry metres + km for circles and a clean ring for polygons", () => {
    expect(
      draftResult({ kind: "circle", center: { lat: 31.5, lng: 74.3 }, radiusMeters: 2500 }),
    ).toEqual({
      kind: "circle",
      center: { lat: 31.5, lng: 74.3 },
      radiusMeters: 2500,
      radiusKm: 2.5,
    });
    expect(
      draftResult({ kind: "polygon", points: [...SQUARE, SQUARE[0]!], finished: true }),
    ).toEqual({ kind: "polygon", polygon: SQUARE });
    expect(draftResult({ kind: "location", point: null })).toBeNull();
    // Emitted radius is quantized: metres a whole 10 m step, km 2dp.
    expect(
      draftResult({ kind: "circle", center: { lat: 31.5, lng: 74.3 }, radiusMeters: 1234 }),
    ).toEqual({
      kind: "circle",
      center: { lat: 31.5, lng: 74.3 },
      radiusMeters: 1230,
      radiusKm: 1.23,
    });
  });

  it("initialDraft seeds each mode and drops invalid points", () => {
    expect(initialDraft("store-location", { point: { lat: 999, lng: 0 } })).toEqual({
      kind: "location",
      point: null,
    });
    expect(initialDraft("polygon-zone-edit", { polygon: SQUARE })).toEqual({
      kind: "polygon",
      points: SQUARE,
      finished: true,
    });
    expect(initialDraft("view-only")).toEqual({ kind: "view" });
    // Fixed centre seeds the draft even when initial omits it, and the
    // stored radius is quantized down (never grown).
    expect(
      initialDraft("circle-zone-edit", { radiusMeters: 1234 }, { lat: 31.52, lng: 74.36 }),
    ).toEqual({ kind: "circle", center: { lat: 31.52, lng: 74.36 }, radiusMeters: 1230 });
  });

  it("eastOf + distanceMeters agree for the resize handle", () => {
    const center = { lat: 31.52, lng: 74.36 };
    expect(distanceMeters(center, eastOf(center, 1000))).toBeGreaterThan(990);
    expect(distanceMeters(center, eastOf(center, 1000))).toBeLessThan(1010);
  });
});

describe("undo/redo history", () => {
  const a: MapDraft = { kind: "location", point: null };
  const b: MapDraft = { kind: "location", point: { lat: 31.5, lng: 74.3 } };
  const c: MapDraft = { kind: "location", point: { lat: 31.6, lng: 74.4 } };

  it("set pushes, undo/redo walk, new set clears the future", () => {
    let h = initHistory(a);
    h = draftReducer(h, { type: "set", draft: b });
    h = draftReducer(h, { type: "set", draft: c });
    h = draftReducer(h, { type: "undo" });
    expect(h.present).toEqual(b);
    h = draftReducer(h, { type: "undo" });
    expect(h.present).toEqual(a);
    h = draftReducer(h, { type: "undo" }); // nothing left — no-op
    expect(h.present).toEqual(a);
    h = draftReducer(h, { type: "redo" });
    expect(h.present).toEqual(b);
    h = draftReducer(h, { type: "set", draft: c });
    expect(h.future).toEqual([]);
  });

  it("drag replace + commit makes ONE undo step for the whole drag", () => {
    let h = initHistory(b);
    h = draftReducer(h, {
      type: "replace",
      draft: { kind: "location", point: { lat: 31.55, lng: 74.35 } },
    });
    h = draftReducer(h, { type: "replace", draft: c });
    expect(h.past).toHaveLength(0);
    h = draftReducer(h, { type: "commit", previous: b });
    expect(h.past).toEqual([b]);
    h = draftReducer(h, { type: "undo" });
    expect(h.present).toEqual(b);
  });

  it("identical drafts do not create history or dirty state", () => {
    const h = initHistory(b);
    expect(draftReducer(h, { type: "set", draft: { ...b } })).toBe(h);
    expect(draftsEqual(b, { kind: "location", point: { lat: 31.5, lng: 74.3 } })).toBe(true);
    expect(draftsEqual(b, c)).toBe(false);
  });
});
