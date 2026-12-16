import { haversineKm, isValidLatLng, type LatLng } from "@/lib/geolocation";
import { polygonProblem, serializePolygon, type LatLngPair } from "../polygon";

/**
 * Pure draft/geometry logic for the shared MapEditorDialog — no Leaflet,
 * no React — so mode rules, undo/redo, radius units and polygon editing
 * are unit-testable without a map. The dialog component is a thin shell
 * over this reducer; Leaflet only renders the draft and reports taps.
 */

export type MapEditorMode =
  | "store-location"
  | "branch-location"
  | "circle-zone-create"
  | "circle-zone-edit"
  | "polygon-zone-create"
  | "polygon-zone-edit"
  | "view-only";

export type MapTool = "pan" | "place" | "draw" | "edit";

export type MapDraft =
  | { kind: "location"; point: LatLng | null }
  | { kind: "circle"; center: LatLng | null; radiusMeters: number | null }
  | { kind: "polygon"; points: LatLngPair[]; finished: boolean }
  | { kind: "view" };

export type MapEditorResult =
  | { kind: "location"; latitude: number; longitude: number }
  | { kind: "circle"; center: LatLng; radiusMeters: number; radiusKm: number }
  | { kind: "polygon"; polygon: LatLngPair[] };

export interface MapEditorInitial {
  point?: LatLng | null;
  center?: LatLng | null;
  radiusMeters?: number | null;
  polygon?: LatLngPair[] | null;
}

export const isLocationMode = (m: MapEditorMode) =>
  m === "store-location" || m === "branch-location";
export const isCircleMode = (m: MapEditorMode) =>
  m === "circle-zone-create" || m === "circle-zone-edit";
export const isPolygonMode = (m: MapEditorMode) =>
  m === "polygon-zone-create" || m === "polygon-zone-edit";

export function defaultTool(mode: MapEditorMode, draft: MapDraft): MapTool {
  if (mode === "view-only") return "pan";
  if (isPolygonMode(mode)) return draft.kind === "polygon" && draft.finished ? "edit" : "draw";
  return "place";
}

export function titleForMode(mode: MapEditorMode): string {
  switch (mode) {
    case "store-location":
      return "Where is your shop?";
    case "branch-location":
      return "Where is this branch?";
    case "circle-zone-create":
      return "Add a circle area";
    case "circle-zone-edit":
      return "Edit the circle area";
    case "polygon-zone-create":
      return "Draw the area";
    case "polygon-zone-edit":
      return "Edit the drawn area";
    case "view-only":
      return "Your places and areas";
  }
}

export function saveLabelForMode(mode: MapEditorMode): string {
  if (isLocationMode(mode)) return "Save Location";
  if (isCircleMode(mode)) return "Save Circle";
  if (isPolygonMode(mode)) return "Save Zone";
  return "Close";
}

export function initialDraft(
  mode: MapEditorMode,
  initial?: MapEditorInitial,
  centerFixed?: LatLng | null,
): MapDraft {
  if (isLocationMode(mode)) return { kind: "location", point: validPoint(initial?.point) };
  if (isCircleMode(mode))
    return {
      kind: "circle",
      // A fixed centre (delivery circle = branch pin) seeds the draft
      // itself, so the dialog never opens centre-less or with a stale
      // centre the caller forgot to repeat in `initial`.
      center: validPoint(centerFixed) ?? validPoint(initial?.center),
      radiusMeters:
        initial?.radiusMeters != null &&
        Number.isFinite(initial.radiusMeters) &&
        initial.radiusMeters > 0
          ? Math.max(MIN_RADIUS_METERS, quantizeRadiusMeters(initial.radiusMeters))
          : null,
    };
  if (isPolygonMode(mode)) {
    const points = cleanDraftPoints(initial?.polygon ?? []);
    return { kind: "polygon", points, finished: points.length >= 3 };
  }
  return { kind: "view" };
}

function validPoint(p: LatLng | null | undefined): LatLng | null {
  return p && isValidLatLng(p.lat, p.lng) ? { lat: round6(p.lat), lng: round6(p.lng) } : null;
}

export const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/* ------------------------------------------------------------------ */
/* Radius units: the editor stores METRES; people may type m or km.    */
/* ------------------------------------------------------------------ */

export type RadiusUnit = "m" | "km";
export const MIN_RADIUS_METERS = 10;
export const DEFAULT_MAX_RADIUS_METERS = 50_000;
/** Radius precision parity with the backend (radiusKm, 2dp): every
 *  radius the editor holds, shows or emits is a whole 10 m step.
 *  Quantizing floors, never rounds up, so a stored radius can only
 *  stay or shrink — it can never grow past a grandfathered cap by
 *  rounding (1234 m -> 1230 m, 1.234 km -> 1.23 km). */
export const RADIUS_STEP_METERS = 10;

export function quantizeRadiusMeters(meters: number): number {
  if (!Number.isFinite(meters)) return meters;
  // The epsilon absorbs float noise (0.29 km * 1000 = 289.999…).
  return Math.floor((meters + 1e-6) / RADIUS_STEP_METERS) * RADIUS_STEP_METERS;
}

export function metersToUnit(meters: number, unit: RadiusUnit): number {
  const quantized = quantizeRadiusMeters(meters);
  return unit === "km" ? Math.round((quantized / 1000) * 100) / 100 : quantized;
}

export function unitToMeters(value: number, unit: RadiusUnit): number {
  return quantizeRadiusMeters(unit === "km" ? value * 1000 : value);
}

/** Which unit reads best for a radius: metres under 1 km, km above. */
export function bestRadiusUnit(meters: number | null): RadiusUnit {
  return meters != null && meters < 1000 ? "m" : "km";
}

export function formatRadius(meters: number | null): string {
  if (meters == null || !Number.isFinite(meters)) return "not set";
  const quantized = quantizeRadiusMeters(meters);
  if (quantized < 1000) return `${quantized} m`;
  const km = quantized / 1000;
  return `${Number.isInteger(km) ? km : km.toFixed(2).replace(/0$/, "")} km`;
}

export function clampRadiusMeters(
  meters: number,
  maxMeters: number = DEFAULT_MAX_RADIUS_METERS,
): number {
  return Math.min(maxMeters, Math.max(MIN_RADIUS_METERS, quantizeRadiusMeters(meters)));
}

/* Log-scale slider: a linear 10 m..100 km slider cannot be set to a
 * small radius by thumb. Position 0..1000 maps logarithmically, so
 * each step is a similar percentage change at any size; the emitted
 * radius is still quantized to 10 m and capped at the effective max. */
export const RADIUS_SLIDER_STEPS = 1000;

export function radiusToSlider(meters: number, maxMeters: number): number {
  const max = Math.max(MIN_RADIUS_METERS + RADIUS_STEP_METERS, maxMeters);
  const clamped = Math.min(max, Math.max(MIN_RADIUS_METERS, meters));
  const ratio = Math.log(clamped / MIN_RADIUS_METERS) / Math.log(max / MIN_RADIUS_METERS);
  return Math.round(ratio * RADIUS_SLIDER_STEPS);
}

export function sliderToRadius(position: number, maxMeters: number): number {
  const max = Math.max(MIN_RADIUS_METERS + RADIUS_STEP_METERS, maxMeters);
  const ratio = Math.min(1, Math.max(0, position / RADIUS_SLIDER_STEPS));
  const meters = MIN_RADIUS_METERS * Math.pow(max / MIN_RADIUS_METERS, ratio);
  return clampRadiusMeters(meters, maxMeters);
}

/* ------------------------------------------------------------------ */
/* Polygon draft editing                                               */
/* ------------------------------------------------------------------ */

/** Drop duplicate neighbouring points and a duplicate closing point —
 *  the two artefacts double-taps and Geoman-style drawing produce. */
export function cleanDraftPoints(points: readonly LatLngPair[]): LatLngPair[] {
  const out: LatLngPair[] = [];
  for (const [lat, lng] of points) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const p: LatLngPair = [round6(lat), round6(lng)];
    const prev = out[out.length - 1];
    if (prev && prev[0] === p[0] && prev[1] === p[1]) continue;
    out.push(p);
  }
  while (out.length > 1) {
    const first = out[0] as LatLngPair;
    const last = out[out.length - 1] as LatLngPair;
    if (first[0] === last[0] && first[1] === last[1]) out.pop();
    else break;
  }
  return out;
}

const near = (a: LatLngPair, b: LatLngPair, eps = 1e-9) =>
  Math.abs(a[0] - b[0]) <= eps && Math.abs(a[1] - b[1]) <= eps;

/**
 * Add one tapped corner while drawing. Returns the next draft, or null
 * when the tap changed nothing (same point again). Tapping the first
 * corner with 3+ corners finishes the shape instead of adding a
 * duplicate closing point.
 */
export function addPolygonVertex(
  draft: Extract<MapDraft, { kind: "polygon" }>,
  point: LatLng,
): Extract<MapDraft, { kind: "polygon" }> | null {
  const p: LatLngPair = [round6(point.lat), round6(point.lng)];
  const last = draft.points[draft.points.length - 1];
  if (last && near(last, p)) return null;
  const first = draft.points[0];
  if (first && draft.points.length >= 3 && near(first, p, 1e-7))
    return { ...draft, points: cleanDraftPoints(draft.points), finished: true };
  return { ...draft, points: [...draft.points, p], finished: false };
}

export function finishPolygon(
  draft: Extract<MapDraft, { kind: "polygon" }>,
): Extract<MapDraft, { kind: "polygon" }> {
  return { ...draft, points: cleanDraftPoints(draft.points), finished: true };
}

export function movePolygonVertex(
  points: readonly LatLngPair[],
  index: number,
  point: LatLng,
): LatLngPair[] {
  return points.map((p, i) => (i === index ? [round6(point.lat), round6(point.lng)] : p));
}

export function deletePolygonVertex(points: readonly LatLngPair[], index: number): LatLngPair[] {
  return points.filter((_, i) => i !== index);
}

/** Insert a new corner at the middle of edge `edgeIndex` (edge i runs
 *  from corner i to corner i+1, wrapping). The owner then drags it. */
export function insertPolygonVertex(
  points: readonly LatLngPair[],
  edgeIndex: number,
): LatLngPair[] {
  if (points.length < 2) return [...points];
  const a = points[edgeIndex % points.length] as LatLngPair;
  const b = points[(edgeIndex + 1) % points.length] as LatLngPair;
  const mid: LatLngPair = [round6((a[0] + b[0]) / 2), round6((a[1] + b[1]) / 2)];
  const out = [...points];
  out.splice(edgeIndex + 1, 0, mid);
  return out;
}

/** Move the whole shape by a lat/lng delta (dragging its middle). */
export function movePolygonBy(
  points: readonly LatLngPair[],
  dLat: number,
  dLng: number,
): LatLngPair[] {
  return points.map(([lat, lng]) => [round6(lat + dLat), round6(lng + dLng)] as LatLngPair);
}

/* ------------------------------------------------------------------ */
/* Validation + result                                                 */
/* ------------------------------------------------------------------ */

export interface ValidateOptions {
  maxPolygonPoints?: number;
  grandfatheredPoints?: number;
  maxRadiusMeters?: number;
  /** Stored radius of the circle being edited. When it is the binding
   *  limit (over today's cap), growing past it gets its own plain
   *  message; keeping or shrinking it stays allowed. */
  grandfatheredRadiusMeters?: number;
  /** Circle centre is fixed by the caller (delivery circle measured
   *  from the branch pin) — the centre must exist but cannot move. */
  centerFixed?: boolean;
}

/** Plain-words problem, or null when the draft can be saved. */
export function draftProblem(
  mode: MapEditorMode,
  draft: MapDraft,
  options: ValidateOptions = {},
): string | null {
  if (mode === "view-only") return null;
  if (draft.kind === "location") {
    if (!draft.point)
      return "Tap the map where the place is, search for it, or use your current location.";
    if (!isValidLatLng(draft.point.lat, draft.point.lng))
      return "That pin is not on the map properly. Tap the map where the place is.";
    return null;
  }
  if (draft.kind === "circle") {
    if (draft.center && !isValidLatLng(draft.center.lat, draft.center.lng))
      return "The middle of the circle is not on the map properly. Tap the map where the middle is.";
    if (!draft.center)
      return options.centerFixed
        ? "The branch pin is needed first — a circle area is measured from the branch place."
        : "Tap the map where the middle of the circle is.";
    if (draft.radiusMeters == null || draft.radiusMeters <= 0)
      return "Set how wide the circle is — drag its edge, move the slider, or write the distance.";
    const max = options.maxRadiusMeters ?? DEFAULT_MAX_RADIUS_METERS;
    if (draft.radiusMeters < MIN_RADIUS_METERS)
      return `That circle is too small — at least ${MIN_RADIUS_METERS} m wide.`;
    if (draft.radiusMeters > max) {
      const stored = options.grandfatheredRadiusMeters;
      if (stored != null && stored >= max)
        return `That circle cannot grow past the ${formatRadius(stored)} you already saved. You can keep that size or make it smaller.`;
      return `That circle is too wide — at most ${formatRadius(max)}.`;
    }
    return null;
  }
  if (draft.kind === "polygon") {
    if (!draft.finished)
      return draft.points.length < 3
        ? "Tap points around your area — at least 3 corners — then press Finish Drawing."
        : "Press Finish Drawing when the shape looks right. You can still fix its corners after that.";
    return polygonProblem(draft.points, options.maxPolygonPoints, options.grandfatheredPoints);
  }
  return null;
}

export function draftResult(draft: MapDraft): MapEditorResult | null {
  if (draft.kind === "location" && draft.point)
    return { kind: "location", latitude: draft.point.lat, longitude: draft.point.lng };
  if (draft.kind === "circle" && draft.center && draft.radiusMeters != null) {
    const radiusMeters = Math.max(MIN_RADIUS_METERS, quantizeRadiusMeters(draft.radiusMeters));
    return {
      kind: "circle",
      center: draft.center,
      radiusMeters,
      // 2dp exactly, matching the backend radiusKm contract.
      radiusKm: Math.round((radiusMeters / 1000) * 100) / 100,
    };
  }
  if (draft.kind === "polygon") {
    const polygon = serializePolygon(cleanDraftPoints(draft.points));
    return polygon ? { kind: "polygon", polygon } : null;
  }
  return null;
}

export function draftsEqual(a: MapDraft, b: MapDraft): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Point `meters` east of `center` — where the circle resize handle sits. */
export function eastOf(center: LatLng, meters: number): LatLng {
  const dLng = meters / (111_320 * Math.max(0.2, Math.cos((center.lat * Math.PI) / 180)));
  return { lat: center.lat, lng: round6(center.lng + dLng) };
}

export function distanceMeters(a: LatLng, b: LatLng): number {
  return Math.round(haversineKm(a, b) * 1000);
}

/* ------------------------------------------------------------------ */
/* Undo/redo history                                                   */
/* ------------------------------------------------------------------ */

export interface DraftHistory {
  past: MapDraft[];
  present: MapDraft;
  future: MapDraft[];
}

export type DraftAction =
  /** A finished change (tap, drag end, numeric edit): pushes history. */
  | { type: "set"; draft: MapDraft }
  /** A live change during a drag: no history entry yet. Pair with
   *  `commit` on drag end, passing the pre-drag draft. */
  | { type: "replace"; draft: MapDraft }
  | { type: "commit"; previous: MapDraft }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "reset"; draft: MapDraft };

const HISTORY_CAP = 60;

export function initHistory(draft: MapDraft): DraftHistory {
  return { past: [], present: draft, future: [] };
}

export function draftReducer(state: DraftHistory, action: DraftAction): DraftHistory {
  switch (action.type) {
    case "set": {
      if (draftsEqual(state.present, action.draft)) return state;
      return {
        past: [...state.past, state.present].slice(-HISTORY_CAP),
        present: action.draft,
        future: [],
      };
    }
    case "replace":
      return draftsEqual(state.present, action.draft) ? state : { ...state, present: action.draft };
    case "commit": {
      if (draftsEqual(action.previous, state.present)) return state;
      return {
        past: [...state.past, action.previous].slice(-HISTORY_CAP),
        present: state.present,
        future: [],
      };
    }
    case "undo": {
      const previous = state.past[state.past.length - 1];
      if (!previous) return state;
      return {
        past: state.past.slice(0, -1),
        present: previous,
        future: [state.present, ...state.future],
      };
    }
    case "redo": {
      const next = state.future[0];
      if (!next) return state;
      return {
        past: [...state.past, state.present].slice(-HISTORY_CAP),
        present: next,
        future: state.future.slice(1),
      };
    }
    case "reset":
      return initHistory(action.draft);
  }
}
