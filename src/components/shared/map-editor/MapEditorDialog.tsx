import { useEffect, useReducer, useRef, useState } from "react";
import type * as Leaflet from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Expand,
  Hand,
  LocateFixed,
  MapPin,
  Minus,
  Pencil,
  Plus,
  Redo2,
  RotateCcw,
  Search,
  Shapes,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, useModalBehaviour } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import {
  GEOCODING_DEBOUNCE_MS,
  isDebouncedGeocodingEnabled,
  searchPlaces,
  type GeocodeResult,
} from "@/lib/geocoding";
import { requestCurrentPosition, type LatLng } from "@/lib/geolocation";
import { mapTileConfig } from "@/lib/mapConfig";
import type { LatLngPair } from "../polygon";
import {
  addPolygonVertex,
  bestRadiusUnit,
  clampRadiusMeters,
  defaultTool,
  deletePolygonVertex,
  distanceMeters,
  draftProblem,
  draftReducer,
  draftResult,
  draftsEqual,
  eastOf,
  finishPolygon,
  formatRadius,
  initHistory,
  initialDraft,
  insertPolygonVertex,
  isCircleMode,
  isLocationMode,
  isPolygonMode,
  metersToUnit,
  movePolygonBy,
  radiusToSlider,
  sliderToRadius,
  RADIUS_SLIDER_STEPS,
  movePolygonVertex,
  saveLabelForMode,
  titleForMode,
  unitToMeters,
  DEFAULT_MAX_RADIUS_METERS,
  MIN_RADIUS_METERS,
  type MapDraft,
  type MapEditorInitial,
  type MapEditorMode,
  type MapEditorResult,
  type MapTool,
  type RadiusUnit,
} from "./state";

export type { MapEditorMode, MapEditorResult } from "./state";

/** One thing shown around the draft: the shop, a branch, or a saved
 *  area. In view-only mode these are tappable; in edit modes they are
 *  quiet reference so the owner can see what already exists. */
export interface MapOverviewItem {
  id: string;
  kind: "store" | "branch" | "zone";
  name: string;
  detail?: string;
  point?: LatLng | null;
  polygon?: LatLngPair[] | null;
  center?: LatLng | null;
  radiusMeters?: number | null;
  isActive?: boolean;
}

export interface MapEditorDialogProps {
  open: boolean;
  mode: MapEditorMode;
  /** Contextual title; defaults per mode ("Where is this branch?"). */
  title?: string;
  /** Footer save label override (e.g. "Save Boundary"). */
  saveLabel?: string;
  initial?: MapEditorInitial;
  /** Where the map first looks when there is no saved geometry to fit
   *  (onboarding centres on the typed city, UX-006). View only — it
   *  never places a pin or changes the draft. */
  initialCenter?: LatLng | null;
  /** Shop/branches/saved areas shown for context (tappable in view-only). */
  referenceItems?: MapOverviewItem[];
  /** Circle centre fixed by the caller (delivery circle = branch pin). */
  centerFixed?: LatLng | null;
  maxPolygonPoints?: number;
  grandfatheredPoints?: number;
  /** Effective circle cap in metres (callers fold in grandfathering:
   *  max(platform cap, stored radius) when editing). */
  maxRadiusMeters?: number;
  /** Stored radius being edited, for the plain "cannot grow past what
   *  you already saved" message when it is the binding limit. */
  grandfatheredRadiusMeters?: number;
  defaultRadiusMeters?: number;
  onClose: () => void;
  /** Receives the finished geometry. May be async (saving state is
   *  shown, duplicates blocked); throw an Error with plain words to
   *  keep the dialog open and show the problem. Not called in
   *  view-only mode. */
  onSave?: (result: MapEditorResult) => Promise<void> | void;
  onViewItem?: (item: MapOverviewItem) => void;
  onEditItem?: (item: MapOverviewItem) => void;
}

const FALLBACK_CENTER: LatLng = { lat: 33.7294, lng: 73.0931 }; // Islamabad
/** Leaflet literals = --color-brand / muted-grey token values;
 *  DOM dots use bg-brand/bg-accent/bg-muted token classes (DS-09). */
const BRAND = "#145A46";
const GREY = "#8a938e";

type Layers = {
  pin: Leaflet.Marker | null;
  circle: Leaflet.Circle | null;
  handle: Leaflet.Marker | null;
  shape: Leaflet.Polygon | Leaflet.Polyline | null;
  shapeKind: "polygon" | "line" | null;
  vertices: Leaflet.Marker[];
  midpoints: Leaflet.Marker[];
  temp: Leaflet.Marker | null;
  reference: Map<string, Leaflet.Layer>;
};

const emptyLayers = (): Layers => ({
  pin: null,
  circle: null,
  handle: null,
  shape: null,
  shapeKind: null,
  vertices: [],
  midpoints: [],
  temp: null,
  reference: new Map(),
});

function pinIcon(L: typeof Leaflet, kind: "store" | "branch" | "fixed" | "temp", selected = false) {
  const cls =
    kind === "store"
      ? "dk-pin dk-pin--store"
      : kind === "temp"
        ? "dk-pin dk-pin--temp"
        : kind === "fixed"
          ? "dk-pin dk-pin--fixed"
          : "dk-pin dk-pin--branch";
  return L.divIcon({
    className: "dk-pin-wrap",
    html: `<span class="${cls}${selected ? " dk-pin--selected" : ""}"><span></span></span>`,
    iconSize: [36, 44],
    iconAnchor: [18, 40],
  });
}

function handleIcon(L: typeof Leaflet, cls: string) {
  return L.divIcon({
    className: "dk-handle-wrap",
    html: `<span class="${cls}"></span>`,
    iconSize: [36, 36],
    iconAnchor: [18, 18],
  });
}

/** Keep fitted geometry clear of the overlays: the search bar on top,
 *  the bottom panel on phones (up to ~46% of the height), the side
 *  panel on larger screens. Without this a fitted circle hides under
 *  the panel on mobile. */
function fitPadding(): {
  paddingTopLeft: [number, number];
  paddingBottomRight: [number, number];
} {
  if (typeof window !== "undefined" && window.innerWidth < 640)
    return {
      paddingTopLeft: [16, 72],
      paddingBottomRight: [16, Math.round(window.innerHeight * 0.48)],
    };
  return { paddingTopLeft: [16, 72], paddingBottomRight: [304, 16] };
}

/**
 * THE shared map editor (Complete Interactive Map Editor, 2026-12-16):
 * one large dialog for shop/branch place, circle areas, drawn areas
 * and a view-only overview. Leaflet + configurable free tiles
 * (mapConfig.ts); geometry logic lives in ./state.ts. The legacy
 * inline MapPicker stays only for customer pin surfaces (checkout,
 * onboarding, new order) — every management surface uses this dialog.
 */
export function MapEditorDialog(props: MapEditorDialogProps) {
  const { open, mode, onClose } = props;
  const [history, dispatch] = useReducer(draftReducer, undefined, () =>
    initHistory(initialDraft(mode, props.initial, props.centerFixed)),
  );
  const draft = history.present;
  const [tool, setTool] = useState<MapTool>(() => defaultTool(mode, draft));
  const [mapReady, setMapReady] = useState(false);
  const [selectedVertex, setSelectedVertex] = useState<number | null>(null);
  const [selectedItem, setSelectedItem] = useState<MapOverviewItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [locateNote, setLocateNote] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);

  const panelRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<Leaflet.Map | null>(null);
  const lRef = useRef<typeof Leaflet | null>(null);
  const layersRef = useRef<Layers>(emptyLayers());
  const propsRef = useRef(props);
  propsRef.current = props;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const toolRef = useRef(tool);
  toolRef.current = tool;
  const initialDraftRef = useRef<MapDraft>(initialDraft(mode, props.initial, props.centerFixed));
  const initialViewRef = useRef<{ center: LatLng; zoom: number } | null>(null);
  const dragStartRef = useRef<MapDraft | null>(null);
  const savingRef = useRef(false);
  const savedRef = useRef(false);

  const maxRadius = props.maxRadiusMeters ?? DEFAULT_MAX_RADIUS_METERS;
  const dirty = mode !== "view-only" && !draftsEqual(draft, initialDraftRef.current);
  const problem = draftProblem(mode, draft, {
    maxPolygonPoints: props.maxPolygonPoints,
    grandfatheredPoints: props.grandfatheredPoints,
    maxRadiusMeters: maxRadius,
    grandfatheredRadiusMeters: props.grandfatheredRadiusMeters,
    centerFixed: !!props.centerFixed,
  });

  const requestClose = () => {
    if (savingRef.current) return;
    if (dirty && !savedRef.current) setConfirmClose(true);
    else onClose();
  };
  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;
  useModalBehaviour(open, () => requestCloseRef.current(), panelRef, false, true, true);

  /* ---------------- map lifecycle ---------------- */
  useEffect(() => {
    if (!open) return;
    const p = propsRef.current;
    const start = initialDraft(p.mode, p.initial, p.centerFixed);
    initialDraftRef.current = start;
    savedRef.current = false;
    dispatch({ type: "reset", draft: start });
    setTool(defaultTool(p.mode, start));
    setSelectedVertex(null);
    setSelectedItem(null);
    setSaveError(null);
    setLocateNote(null);
    setConfirmClose(false);
    setPanelOpen(true);
    let cancelled = false;
    let resizeTimer: number | undefined;

    void (async () => {
      const L = (await import("leaflet")).default;
      if (cancelled || !containerRef.current) return;
      lRef.current = L;
      const map = L.map(containerRef.current, {
        zoomControl: false,
        attributionControl: false,
        doubleClickZoom: false,
      });
      mapRef.current = map;
      const tiles = mapTileConfig();
      L.tileLayer(tiles.url, { maxZoom: 19, attribution: tiles.attribution }).addTo(map);
      L.control.attribution({ position: "bottomleft", prefix: false }).addTo(map);
      layersRef.current = emptyLayers();
      renderReference(L, map, p.referenceItems ?? [], p.mode === "view-only", (item) =>
        setSelectedItem(item),
      );
      // Initial view: fit the draft + reference, else Pakistan default.
      const bounds = collectBounds(L, start, p.referenceItems ?? []);
      if (bounds) map.fitBounds(bounds.pad(0.15), { maxZoom: 16, ...fitPadding() });
      else if (p.initialCenter)
        // Typed-city centre (UX-006): close enough to tap the street,
        // and no pin is implied — the draft is still empty.
        map.setView([p.initialCenter.lat, p.initialCenter.lng], 13);
      else map.setView([FALLBACK_CENTER.lat, FALLBACK_CENTER.lng], 6);
      initialViewRef.current = {
        center: { lat: map.getCenter().lat, lng: map.getCenter().lng },
        zoom: map.getZoom(),
      };
      map.on("click", (e: Leaflet.LeafletMouseEvent) =>
        onMapClick({ lat: e.latlng.lat, lng: e.latlng.lng }),
      );
      map.on("dblclick", () => onMapDoubleClick());
      const invalidate = () => map.invalidateSize();
      requestAnimationFrame(invalidate);
      resizeTimer = window.setTimeout(invalidate, 300);
      window.addEventListener("resize", invalidate);
      window.addEventListener("orientationchange", invalidate);
      map.once("unload", () => {
        window.removeEventListener("resize", invalidate);
        window.removeEventListener("orientationchange", invalidate);
      });
      setMapReady(true);
    })();

    return () => {
      cancelled = true;
      if (resizeTimer) window.clearTimeout(resizeTimer);
      setMapReady(false);
      mapRef.current?.remove();
      mapRef.current = null;
      layersRef.current = emptyLayers();
    };
  }, [open]);

  /* Double-click zoom only when it cannot fight drawing. */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (tool === "draw") map.doubleClickZoom.disable();
    else map.doubleClickZoom.enable();
  }, [tool, mapReady]);

  /* Undo/redo keys (not while typing). */
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        dispatch({ type: e.shiftKey ? "redo" : "undo" });
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        dispatch({ type: "redo" });
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  /* ---------------- draft -> Leaflet layers ---------------- */
  useEffect(() => {
    const L = lRef.current;
    const map = mapRef.current;
    if (!open || !mapReady || !L || !map) return;
    syncLayers(L, map);
    // syncLayers reads the draft/tool through refs on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mapReady, draft, tool, selectedVertex]);

  /* Reference selection highlight. */
  useEffect(() => {
    const L = lRef.current;
    if (!L || !mapReady) return;
    for (const item of propsRef.current.referenceItems ?? []) {
      const layer = layersRef.current.reference.get(item.id);
      if (!layer) continue;
      const selected = selectedItem?.id === item.id;
      if (item.point && layer instanceof L.Marker)
        layer.setIcon(pinIcon(L, item.kind === "store" ? "store" : "branch", selected));
      else if (layer instanceof L.Path)
        layer.setStyle({ weight: selected ? 4 : 2, fillOpacity: selected ? 0.25 : 0.1 });
    }
  }, [selectedItem, mapReady]);

  function renderReference(
    L: typeof Leaflet,
    map: Leaflet.Map,
    items: MapOverviewItem[],
    interactive: boolean,
    onPick: (item: MapOverviewItem) => void,
  ) {
    for (const item of items) {
      let layer: Leaflet.Layer | null = null;
      if (item.point) {
        layer = L.marker([item.point.lat, item.point.lng], {
          icon: pinIcon(L, item.kind === "store" ? "store" : "branch"),
          interactive,
          keyboard: false,
        });
      } else if (item.polygon && item.polygon.length >= 3) {
        layer = L.polygon(
          item.polygon.map(([lat, lng]) => [lat, lng] as [number, number]),
          {
            color: item.isActive === false ? GREY : BRAND,
            weight: 2,
            dashArray: item.isActive === false ? "6 6" : undefined,
            fillColor: item.isActive === false ? GREY : BRAND,
            fillOpacity: 0.1,
            interactive,
          },
        );
      } else if (item.center && item.radiusMeters) {
        layer = L.circle([item.center.lat, item.center.lng], {
          radius: item.radiusMeters,
          color: item.isActive === false ? GREY : BRAND,
          weight: 2,
          dashArray: item.isActive === false ? "6 6" : undefined,
          fillColor: item.isActive === false ? GREY : BRAND,
          fillOpacity: 0.1,
          interactive,
        });
      }
      if (layer) {
        if (interactive) layer.on("click", () => onPick(item));
        layer.addTo(map);
        layersRef.current.reference.set(item.id, layer);
      }
    }
  }

  function collectBounds(
    L: typeof Leaflet,
    d: MapDraft,
    items: MapOverviewItem[],
  ): Leaflet.LatLngBounds | null {
    const bounds = L.latLngBounds([]);
    const add = (lat: number, lng: number) => bounds.extend([lat, lng]);
    if (d.kind === "location" && d.point) add(d.point.lat, d.point.lng);
    if (d.kind === "circle" && d.center) {
      add(d.center.lat, d.center.lng);
      if (d.radiusMeters)
        bounds.extend(L.latLng(d.center.lat, d.center.lng).toBounds(d.radiusMeters * 2));
    }
    if (d.kind === "polygon") d.points.forEach(([lat, lng]) => add(lat, lng));
    for (const item of items) {
      if (item.point) add(item.point.lat, item.point.lng);
      if (item.polygon) item.polygon.forEach(([lat, lng]) => add(lat, lng));
      if (item.center && item.radiusMeters)
        bounds.extend(L.latLng(item.center.lat, item.center.lng).toBounds(item.radiusMeters * 2));
    }
    return bounds.isValid() ? bounds : null;
  }

  function attachDrag(marker: Leaflet.Marker, onDrag: (point: LatLng) => MapDraft | null) {
    marker.on("dragstart", () => {
      dragStartRef.current = draftRef.current;
    });
    marker.on("drag", () => {
      const ll = marker.getLatLng();
      const next = onDrag({ lat: ll.lat, lng: ll.lng });
      if (next) dispatch({ type: "replace", draft: next });
    });
    marker.on("dragend", () => {
      const ll = marker.getLatLng();
      const next = onDrag({ lat: ll.lat, lng: ll.lng });
      if (next) dispatch({ type: "replace", draft: next });
      if (dragStartRef.current) dispatch({ type: "commit", previous: dragStartRef.current });
      dragStartRef.current = null;
    });
  }

  function syncLayers(L: typeof Leaflet, map: Leaflet.Map) {
    const layers = layersRef.current;
    const d = draftRef.current;
    const p = propsRef.current;
    const activeTool = toolRef.current;

    /* Pin: location point or circle centre. */
    const pinPoint = d.kind === "location" ? d.point : d.kind === "circle" ? d.center : null;
    if (pinPoint) {
      if (!layers.pin) {
        const kind = p.mode === "store-location" ? "store" : p.centerFixed ? "fixed" : "branch";
        layers.pin = L.marker([pinPoint.lat, pinPoint.lng], {
          icon: pinIcon(L, kind),
          draggable: true,
          keyboard: false,
        }).addTo(map);
        attachDrag(layers.pin, (point) => {
          const cur = draftRef.current;
          if (cur.kind === "location") return { kind: "location", point };
          if (cur.kind === "circle" && !propsRef.current.centerFixed)
            return { ...cur, center: point };
          return null;
        });
      } else {
        layers.pin.setLatLng([pinPoint.lat, pinPoint.lng]);
      }
      const canDrag = activeTool === "place" && !(d.kind === "circle" && p.centerFixed);
      if (canDrag) layers.pin.dragging?.enable();
      else layers.pin.dragging?.disable();
    } else if (layers.pin) {
      layers.pin.remove();
      layers.pin = null;
    }

    /* Circle + resize handle. */
    if (d.kind === "circle" && d.center && d.radiusMeters != null) {
      if (!layers.circle) {
        layers.circle = L.circle([d.center.lat, d.center.lng], {
          radius: d.radiusMeters,
          color: BRAND,
          weight: 2,
          fillColor: BRAND,
          fillOpacity: 0.12,
          interactive: false,
        }).addTo(map);
      } else {
        layers.circle.setLatLng([d.center.lat, d.center.lng]);
        layers.circle.setRadius(d.radiusMeters);
      }
      const handlePoint = eastOf(d.center, d.radiusMeters);
      if (!layers.handle) {
        layers.handle = L.marker([handlePoint.lat, handlePoint.lng], {
          icon: handleIcon(L, "dk-resize-handle"),
          draggable: true,
          keyboard: false,
        }).addTo(map);
        attachDrag(layers.handle, (point) => {
          const cur = draftRef.current;
          if (cur.kind !== "circle" || !cur.center) return null;
          const max = propsRef.current.maxRadiusMeters ?? DEFAULT_MAX_RADIUS_METERS;
          return {
            ...cur,
            radiusMeters: clampRadiusMeters(distanceMeters(cur.center, point), max),
          };
        });
      } else {
        layers.handle.setLatLng([handlePoint.lat, handlePoint.lng]);
      }
      if (activeTool === "place") layers.handle.dragging?.enable();
      else layers.handle.dragging?.disable();
    } else {
      layers.circle?.remove();
      layers.circle = null;
      layers.handle?.remove();
      layers.handle = null;
    }

    /* Polygon shape / drawing preview. */
    const points = d.kind === "polygon" ? d.points : [];
    const wantKind: Layers["shapeKind"] =
      d.kind === "polygon" && d.finished && points.length >= 3
        ? "polygon"
        : points.length >= 2
          ? "line"
          : null;
    if (layers.shape && layers.shapeKind !== wantKind) {
      layers.shape.remove();
      layers.shape = null;
      layers.shapeKind = null;
    }
    if (wantKind === "polygon") {
      const latlngs = points.map(([lat, lng]) => [lat, lng] as [number, number]);
      if (!layers.shape) {
        const shape = L.polygon(latlngs, {
          color: BRAND,
          weight: 2,
          fillColor: BRAND,
          fillOpacity: 0.14,
        }).addTo(map);
        layers.shape = shape;
        layers.shapeKind = "polygon";
        attachShapeDrag(L, map, shape);
      } else {
        (layers.shape as Leaflet.Polygon).setLatLngs(latlngs);
      }
    } else if (wantKind === "line") {
      const preview = points.length >= 3 ? [...points, points[0] as LatLngPair] : points;
      const latlngs = preview.map(([lat, lng]) => [lat, lng] as [number, number]);
      if (!layers.shape) {
        layers.shape = L.polyline(latlngs, {
          color: BRAND,
          weight: 2,
          dashArray: "6 6",
          interactive: false,
        }).addTo(map);
        layers.shapeKind = "line";
      } else {
        (layers.shape as Leaflet.Polyline).setLatLngs(latlngs);
      }
    }

    /* Vertex handles (reconciled by index so drags never recreate). */
    while (layers.vertices.length > points.length) layers.vertices.pop()?.remove();
    while (layers.vertices.length < points.length) {
      const index = layers.vertices.length;
      const pt = points[index] as LatLngPair;
      const marker = L.marker([pt[0], pt[1]], {
        icon: handleIcon(L, "dk-vertex"),
        draggable: true,
        keyboard: false,
      }).addTo(map);
      attachDrag(marker, (point) => {
        const cur = draftRef.current;
        if (cur.kind !== "polygon") return null;
        return { ...cur, points: movePolygonVertex(cur.points, index, point) };
      });
      marker.on("click", () => {
        const cur = draftRef.current;
        if (cur.kind !== "polygon") return;
        if (toolRef.current === "draw" && index === 0 && cur.points.length >= 3) {
          dispatch({ type: "set", draft: finishPolygon(cur) });
          setTool("edit");
        } else if (toolRef.current === "edit") {
          setSelectedVertex(index);
        }
      });
      layers.vertices.push(marker);
    }
    layers.vertices.forEach((marker, i) => {
      const pt = points[i] as LatLngPair;
      marker.setLatLng([pt[0], pt[1]]);
      marker.setIcon(
        handleIcon(L, i === selectedVertex ? "dk-vertex dk-vertex--selected" : "dk-vertex"),
      );
      if (activeTool === "edit") marker.dragging?.enable();
      else marker.dragging?.disable();
    });

    /* Midpoint handles: tap to add a corner on that edge. */
    layers.midpoints.forEach((m) => m.remove());
    layers.midpoints = [];
    if (d.kind === "polygon" && d.finished && activeTool === "edit" && points.length >= 3) {
      points.forEach((pt, i) => {
        const next = points[(i + 1) % points.length] as LatLngPair;
        const marker = L.marker([(pt[0] + next[0]) / 2, (pt[1] + next[1]) / 2], {
          icon: handleIcon(L, "dk-midpoint"),
          keyboard: false,
        }).addTo(map);
        marker.on("click", () => {
          const cur = draftRef.current;
          if (cur.kind !== "polygon") return;
          dispatch({
            type: "set",
            draft: { ...cur, points: insertPolygonVertex(cur.points, i) },
          });
          setSelectedVertex(i + 1);
        });
        layers.midpoints.push(marker);
      });
    }
  }

  /** Drag the whole finished shape by its middle (edit tool only). */
  function attachShapeDrag(L: typeof Leaflet, map: Leaflet.Map, shape: Leaflet.Polygon) {
    let start: { at: LatLng; points: LatLngPair[]; draft: MapDraft } | null = null;
    shape.on("mousedown", (e: Leaflet.LeafletMouseEvent) => {
      const cur = draftRef.current;
      if (toolRef.current !== "edit" || cur.kind !== "polygon") return;
      start = {
        at: { lat: e.latlng.lat, lng: e.latlng.lng },
        points: cur.points,
        draft: cur,
      };
      map.dragging.disable();
      const onMove = (ev: Leaflet.LeafletMouseEvent) => {
        if (!start) return;
        dispatch({
          type: "replace",
          draft: {
            kind: "polygon",
            finished: true,
            points: movePolygonBy(
              start.points,
              ev.latlng.lat - start.at.lat,
              ev.latlng.lng - start.at.lng,
            ),
          },
        });
      };
      const onUp = () => {
        map.off("mousemove", onMove);
        map.off("mouseup", onUp);
        map.dragging.enable();
        if (start) dispatch({ type: "commit", previous: start.draft });
        start = null;
      };
      map.on("mousemove", onMove);
      map.on("mouseup", onUp);
      void L;
    });
  }

  /* ---------------- map interactions ---------------- */
  function onMapClick(point: LatLng) {
    const p = propsRef.current;
    const cur = draftRef.current;
    if (p.mode === "view-only" || toolRef.current === "pan") return;
    if (cur.kind === "location" && toolRef.current === "place") {
      dispatch({ type: "set", draft: { kind: "location", point } });
    } else if (cur.kind === "circle" && toolRef.current === "place") {
      if (p.centerFixed) return;
      dispatch({
        type: "set",
        draft: {
          kind: "circle",
          center: point,
          radiusMeters:
            cur.radiusMeters ??
            clampRadiusMeters(p.defaultRadiusMeters ?? 1000, p.maxRadiusMeters ?? DEFAULT_MAX_RADIUS_METERS),
        },
      });
    } else if (cur.kind === "polygon" && toolRef.current === "draw") {
      const next = addPolygonVertex(cur, point);
      if (next) {
        dispatch({ type: "set", draft: next });
        if (next.finished) setTool("edit");
      }
    } else if (cur.kind === "polygon" && toolRef.current === "edit") {
      setSelectedVertex(null);
    }
  }

  function onMapDoubleClick() {
    const cur = draftRef.current;
    if (cur.kind === "polygon" && toolRef.current === "draw" && cur.points.length >= 3) {
      dispatch({ type: "set", draft: finishPolygon(cur) });
      setTool("edit");
    }
  }

  function flyTo(point: LatLng, zoom = 15) {
    const map = mapRef.current;
    if (!map) return;
    map.flyTo([point.lat, point.lng], Math.max(map.getZoom(), zoom), { duration: 0.8 });
  }

  function showTempMarker(point: LatLng) {
    const L = lRef.current;
    const map = mapRef.current;
    if (!L || !map) return;
    if (!layersRef.current.temp) {
      layersRef.current.temp = L.marker([point.lat, point.lng], {
        icon: pinIcon(L, "temp"),
        interactive: false,
        keyboard: false,
      }).addTo(map);
    } else {
      layersRef.current.temp.setLatLng([point.lat, point.lng]);
    }
  }

  function fitToDraft() {
    const L = lRef.current;
    const map = mapRef.current;
    if (!L || !map) return;
    const bounds = collectBounds(L, draftRef.current, propsRef.current.referenceItems ?? []);
    if (bounds) map.fitBounds(bounds.pad(0.15), { maxZoom: 16, ...fitPadding() });
  }

  function fitToItem(item: MapOverviewItem) {
    const L = lRef.current;
    const map = mapRef.current;
    if (!L || !map) return;
    const bounds = collectBounds(L, { kind: "view" }, [item]);
    if (bounds) map.fitBounds(bounds.pad(0.2), { maxZoom: 16, ...fitPadding() });
    else if (item.point) flyTo(item.point);
  }

  async function locateMe() {
    if (locating) return;
    setLocating(true);
    setLocateNote(null);
    const result = await requestCurrentPosition();
    setLocating(false);
    if (result.status === "ok") {
      flyTo(result.coords, 16);
      showTempMarker(result.coords);
      const cur = draftRef.current;
      if (cur.kind === "location") {
        dispatch({ type: "set", draft: { kind: "location", point: result.coords } });
        setLocateNote("Pin put at your place. Drag it if it is not exact, then save.");
      } else {
        // Circle/polygon/view: GPS only moves the view — it never
        // replaces geometry the owner already drew.
        setLocateNote("This is your place. Your drawing was not changed.");
      }
    } else {
      setLocateNote(
        result.status === "denied"
          ? "Location permission was not given. Search for the place or tap the map yourself."
          : result.status === "timeout"
            ? "Finding your place took too long. Search for the place or tap the map yourself."
            : "This device cannot share its location right now. Search or tap the map yourself.",
      );
    }
  }

  async function save() {
    if (mode === "view-only") {
      onClose();
      return;
    }
    if (problem || savingRef.current) return;
    const result = draftResult(draft);
    if (!result) return;
    savingRef.current = true;
    setSaving(true);
    setSaveError(null);
    try {
      await props.onSave?.(result);
      savedRef.current = true;
      onClose();
    } catch (e) {
      setSaveError(
        e instanceof Error && e.message ? e.message : "That could not be saved. Please try again.",
      );
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  if (!open) return null;

  const tools: { key: MapTool; label: string; icon: typeof Hand; disabled?: boolean }[] =
    mode === "view-only"
      ? [{ key: "pan", label: "Move map", icon: Hand }]
      : isPolygonMode(mode)
        ? [
            { key: "pan", label: "Move map", icon: Hand },
            { key: "draw", label: "Draw corners", icon: Shapes },
            {
              key: "edit",
              label: "Fix corners",
              icon: Pencil,
              disabled: draft.kind !== "polygon" || draft.points.length < 3,
            },
          ]
        : [
            { key: "pan", label: "Move map", icon: Hand },
            {
              key: "place",
              label: isCircleMode(mode) ? "Place centre" : "Place pin",
              icon: MapPin,
              disabled: isCircleMode(mode) && !!props.centerFixed,
            },
          ];

  return (
    <div
      className="fixed inset-0 z-popover flex items-center justify-center sm:p-3"
      role="presentation"
    >
      <button
        type="button"
        aria-label="Close map"
        className="absolute inset-0 bg-black/60"
        onClick={requestClose}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={props.title ?? titleForMode(mode)}
        tabIndex={-1}
        className="relative flex h-full w-full flex-col overflow-hidden bg-surface shadow-pop focus:outline-none sm:h-[90dvh] sm:w-[95vw] sm:max-w-[1400px] sm:rounded-dialog lg:w-[92vw]"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center gap-2 px-3 pt-2.5 sm:px-4">
          <h2 className="min-w-0 flex-1 truncate text-base font-extrabold tracking-tight text-ink">
            {props.title ?? titleForMode(mode)}
          </h2>
          {dirty ? (
            <span
              className="inline-flex shrink-0 items-center gap-1.5 rounded-control bg-warning/10 px-2 py-1 text-label text-warning"
              role="status"
            >
              <span aria-hidden className="h-2 w-2 rounded-full bg-warning" />
              Not saved yet
            </span>
          ) : null}
          <button
            type="button"
            onClick={requestClose}
            aria-label="Close"
            data-dialog-close
            className="-me-1.5 flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-control hover:bg-brand-soft lg:min-h-button lg:min-w-9"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>

        {/* Tool row: one explicit tool at a time + undo/redo */}
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 px-3 pb-2 pt-1.5 sm:px-4">
          <div className="flex gap-1" role="group" aria-label="Map tool">
            {tools.map((t) => (
              <button
                key={t.key}
                type="button"
                aria-pressed={tool === t.key}
                disabled={t.disabled}
                onClick={() => setTool(t.key)}
                className={`inline-flex min-h-touch shrink-0 items-center gap-1.5 rounded-control border px-2.5 text-label disabled:opacity-50 lg:min-h-option sm:text-sm ${
                  tool === t.key
                    ? "border-brand bg-brand text-on-brand"
                    : "border-strong bg-surface text-ink hover:bg-brand-soft"
                }`}
              >
                <t.icon className="hidden h-4 w-4 sm:block" aria-hidden />
                {t.label}
              </button>
            ))}
          </div>
          <span className="flex-1" />
          {mode !== "view-only" ? (
            <>
              <button
                type="button"
                aria-label="Undo"
                disabled={history.past.length === 0}
                onClick={() => dispatch({ type: "undo" })}
                className="inline-flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-control border border-strong bg-surface text-ink hover:bg-brand-soft disabled:opacity-40 lg:min-h-option lg:min-w-9"
              >
                <Undo2 className="h-4 w-4" aria-hidden />
              </button>
              <button
                type="button"
                aria-label="Redo"
                disabled={history.future.length === 0}
                onClick={() => dispatch({ type: "redo" })}
                className="inline-flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-control border border-strong bg-surface text-ink hover:bg-brand-soft disabled:opacity-40 lg:min-h-option lg:min-w-9"
              >
                <Redo2 className="h-4 w-4" aria-hidden />
              </button>
            </>
          ) : null}
        </div>

        {/* Map body */}
        <div className="relative min-h-0 flex-1">
          <div
            ref={containerRef}
            className="absolute inset-0 z-0"
            role="application"
            aria-label="Map"
          />
          <PlaceSearch
            onPick={(result) => {
              flyTo(result.coords, 15);
              showTempMarker(result.coords);
              const cur = draftRef.current;
              if (cur.kind === "location" && !cur.point)
                dispatch({ type: "set", draft: { kind: "location", point: result.coords } });
              else if (cur.kind === "circle" && !cur.center && !propsRef.current.centerFixed)
                dispatch({
                  type: "set",
                  draft: {
                    kind: "circle",
                    center: result.coords,
                    radiusMeters:
                    cur.radiusMeters ??
                    clampRadiusMeters(
                      propsRef.current.defaultRadiusMeters ?? 1000,
                      propsRef.current.maxRadiusMeters ?? DEFAULT_MAX_RADIUS_METERS,
                    ),
                  },
                });
            }}
          />
          {/* Floating map controls */}
          <div className="absolute start-2 top-[4.25rem] z-10 flex flex-col gap-1.5">
            <MapControlButton label="Zoom in" onClick={() => mapRef.current?.zoomIn()}>
              <Plus className="h-5 w-5" aria-hidden />
            </MapControlButton>
            <MapControlButton label="Zoom out" onClick={() => mapRef.current?.zoomOut()}>
              <Minus className="h-5 w-5" aria-hidden />
            </MapControlButton>
            <MapControlButton
              label={locating ? "Finding your place…" : "Locate me"}
              onClick={() => void locateMe()}
              disabled={locating}
            >
              <LocateFixed className="h-5 w-5" aria-hidden />
            </MapControlButton>
            <MapControlButton label="Fit to selected" onClick={fitToDraft}>
              <Expand className="h-5 w-5" aria-hidden />
            </MapControlButton>
            <MapControlButton
              label="Reset view"
              onClick={() => {
                const v = initialViewRef.current;
                if (v && mapRef.current)
                  mapRef.current.setView([v.center.lat, v.center.lng], v.zoom);
              }}
            >
              <RotateCcw className="h-5 w-5" aria-hidden />
            </MapControlButton>
          </div>

          {/* Side / bottom panel */}
          <div className="absolute bottom-9 start-2 end-2 z-10 max-h-[46%] overflow-y-auto rounded-card border border-line bg-surface/95 p-3 shadow-pop backdrop-blur sm:bottom-auto sm:start-auto sm:end-2 sm:top-2 sm:max-h-[calc(100%-1rem)] sm:w-72">
            <button
              type="button"
              className="flex min-h-touch w-full items-center justify-between text-start text-sm font-bold text-ink lg:min-h-option"
              aria-expanded={panelOpen}
              onClick={() => setPanelOpen((v) => !v)}
            >
              {mode === "view-only"
                ? "Places and areas"
                : isLocationMode(mode)
                  ? "Pin place"
                  : isCircleMode(mode)
                    ? "Circle size"
                    : "Drawn area"}
              {panelOpen ? (
                <ChevronDown className="h-4 w-4" aria-hidden />
              ) : (
                <ChevronUp className="h-4 w-4" aria-hidden />
              )}
            </button>
            {panelOpen ? (
              <div className="pt-1">
                {locateNote ? (
                  <p
                    className="mb-2 rounded-control bg-brand-soft/60 px-2.5 py-2 text-label font-medium text-ink"
                    role="status"
                  >
                    {locateNote}
                  </p>
                ) : null}
                {draft.kind === "location" ? (
                  <LocationPanel
                    point={draft.point}
                    onUse={(point) => {
                      dispatch({ type: "set", draft: { kind: "location", point } });
                      flyTo(point, 15);
                    }}
                  />
                ) : draft.kind === "circle" ? (
                  <CirclePanel
                    draft={draft}
                    centerFixed={!!props.centerFixed}
                    maxRadius={maxRadius}
                    grandfatheredRadiusMeters={props.grandfatheredRadiusMeters}
                    onRadius={(radiusMeters, commit) =>
                      dispatch({
                        type: commit ? "set" : "replace",
                        draft: { ...draft, radiusMeters },
                      })
                    }
                    onRadiusCommit={(previous) => dispatch({ type: "commit", previous })}
                    currentDraft={() => draftRef.current}
                    onReset={() => dispatch({ type: "set", draft: initialDraftRef.current })}
                    onCenter={(center) => dispatch({ type: "set", draft: { ...draft, center } })}
                  />
                ) : draft.kind === "polygon" ? (
                  <PolygonPanel
                    draft={draft}
                    tool={tool}
                    selectedVertex={selectedVertex}
                    onDeleteVertex={() => {
                      if (selectedVertex == null) return;
                      dispatch({
                        type: "set",
                        draft: {
                          ...draft,
                          points: deletePolygonVertex(draft.points, selectedVertex),
                          finished: draft.points.length - 1 >= 3 ? draft.finished : false,
                        },
                      });
                      setSelectedVertex(null);
                    }}
                    onClear={() => {
                      dispatch({
                        type: "set",
                        draft: { kind: "polygon", points: [], finished: false },
                      });
                      setSelectedVertex(null);
                      setTool("draw");
                    }}
                    onSelectVertex={setSelectedVertex}
                    onMoveVertex={(index, point) =>
                      dispatch({
                        type: "set",
                        draft: { ...draft, points: movePolygonVertex(draft.points, index, point) },
                      })
                    }
                    onAddPoint={(point) => {
                      const next = addPolygonVertex(draft, point);
                      if (next) dispatch({ type: "set", draft: next });
                    }}
                    onDeleteVertexAt={(index) => {
                      dispatch({
                        type: "set",
                        draft: {
                          ...draft,
                          points: deletePolygonVertex(draft.points, index),
                          finished: draft.points.length - 1 >= 3 ? draft.finished : false,
                        },
                      });
                      setSelectedVertex(null);
                    }}
                  />
                ) : (
                  <OverviewPanel
                    items={props.referenceItems ?? []}
                    selected={selectedItem}
                    onSelect={(item) => {
                      setSelectedItem(item);
                      fitToItem(item);
                    }}
                    onFit={fitToItem}
                    onViewItem={props.onViewItem}
                    onEditItem={props.onEditItem}
                  />
                )}
                {problem && mode !== "view-only" ? (
                  <p className="mt-2 text-label font-medium text-warning" role="status">
                    {problem}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>

        {/* Footer */}
        <div className="shrink-0 border-t border-line bg-surface px-3 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] sm:px-4">
          {saveError ? (
            <p
              className="mb-2 rounded-control bg-danger/10 px-3 py-2 text-sm font-medium text-danger"
              role="alert"
            >
              {saveError}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            {mode === "view-only" ? (
              <Button className="ms-auto" onClick={onClose}>
                Close
              </Button>
            ) : (
              <>
                <Button variant="outline" disabled={saving} onClick={requestClose}>
                  Cancel
                </Button>
                <span className="flex-1" />
                {isPolygonMode(mode) && draft.kind === "polygon" && !draft.finished ? (
                  <Button
                    variant="outline"
                    disabled={saving || draft.points.length < 3}
                    onClick={() => {
                      dispatch({ type: "set", draft: finishPolygon(draft) });
                      setTool("edit");
                    }}
                  >
                    <Check className="h-4 w-4" aria-hidden /> Finish Drawing
                  </Button>
                ) : null}
                <Button disabled={saving || !!problem} onClick={() => void save()}>
                  {saving ? "Saving…" : (props.saveLabel ?? saveLabelForMode(mode))}
                </Button>
              </>
            )}
          </div>
        </div>
      </div>

      <Dialog
        open={confirmClose}
        onClose={() => setConfirmClose(false)}
        title="Leave without saving?"
        size="sm"
        footer={
          <div className="flex flex-wrap gap-2">
            <Button className="flex-1" onClick={() => setConfirmClose(false)}>
              Continue Editing
            </Button>
            <Button
              variant="destructive"
              className="flex-1"
              onClick={() => {
                setConfirmClose(false);
                onClose();
              }}
            >
              Discard changes
            </Button>
          </div>
        }
      >
        <p className="text-sm leading-snug text-ink">
          You changed the map but did not save. If you leave now, those changes are lost.
        </p>
      </Dialog>
    </div>
  );
}

function MapControlButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="flex h-11 w-11 items-center justify-center rounded-control border border-strong bg-surface text-ink shadow-card hover:bg-brand-soft disabled:opacity-50 lg:h-9 lg:w-9"
    >
      {children}
    </button>
  );
}

/** Place search: SUBMIT-ONLY with the default public Nominatim
 *  endpoint (Enter / Search button — its fair-use policy forbids
 *  autocomplete-style querying). Debounced 600 ms search-as-you-type
 *  runs only when a custom VITE_GEOCODING_URL is configured. Min 3
 *  chars, max 5 results; shortening below 3 aborts any in-flight
 *  search and clears stale results. */
function PlaceSearch({ onPick }: { onPick: (result: GeocodeResult) => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<GeocodeResult[] | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "empty" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      if (timerRef.current) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const run = async (q: string) => {
    if (q.trim().length < 3) {
      setResults(null);
      setStatus("idle");
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setStatus("loading");
    setError(null);
    try {
      const found = await searchPlaces(q, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setResults(found);
      setStatus(found.length === 0 ? "empty" : "idle");
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      setResults(null);
      setStatus("error");
      setError(e instanceof Error ? e.message : "Place search is not working right now.");
    }
  };

  return (
    <div className="absolute start-2 end-2 top-2 z-10 sm:end-auto sm:w-80">
      <form
        className="flex gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          if (timerRef.current) window.clearTimeout(timerRef.current);
          void run(query);
        }}
      >
        <label className="sr-only" htmlFor="map-place-search">
          Search for a place
        </label>
        <Input
          id="map-place-search"
          value={query}
          placeholder="Search area, street or city…"
          autoComplete="off"
          className="min-w-0 flex-1 bg-surface shadow-card"
          onChange={(e) => {
            const q = e.target.value;
            setQuery(q);
            if (timerRef.current) window.clearTimeout(timerRef.current);
            if (q.trim().length < 3) {
              // Shortened below the minimum: cancel anything in flight
              // and drop stale results so they cannot be picked.
              abortRef.current?.abort();
              abortRef.current = null;
              setResults(null);
              setStatus("idle");
              setError(null);
              return;
            }
            // The query changed: previous results no longer match it.
            setResults(null);
            setStatus("idle");
            setError(null);
            if (isDebouncedGeocodingEnabled())
              timerRef.current = window.setTimeout(() => void run(q), GEOCODING_DEBOUNCE_MS);
          }}
        />
        <Button type="submit" size="icon" aria-label="Search" className="shrink-0 shadow-card">
          <Search className="h-5 w-5" aria-hidden />
        </Button>
      </form>
      {status === "loading" ? (
        <p
          className="mt-1.5 rounded-control bg-surface px-3 py-2 text-sm text-muted shadow-card"
          role="status"
        >
          Searching…
        </p>
      ) : status === "empty" ? (
        <p
          className="mt-1.5 rounded-control bg-surface px-3 py-2 text-sm text-muted shadow-card"
          role="status"
        >
          No place found with that name. Try the city or area name, or tap the map yourself.
        </p>
      ) : status === "error" ? (
        <p
          className="mt-1.5 rounded-control bg-surface px-3 py-2 text-sm font-medium text-danger shadow-card"
          role="alert"
        >
          {error}
        </p>
      ) : results && results.length > 0 ? (
        <ul className="mt-1.5 overflow-hidden rounded-card border border-line bg-surface shadow-pop">
          {results.map((result, i) => (
            <li key={`${result.label}-${i}`}>
              <button
                type="button"
                className="flex min-h-touch w-full items-center gap-2 px-3 py-2 text-start text-sm text-ink hover:bg-brand-soft lg:min-h-control"
                onClick={() => {
                  onPick(result);
                  setResults(null);
                  setStatus("idle");
                }}
              >
                <MapPin className="h-4 w-4 shrink-0 text-brand" aria-hidden />
                <span className="min-w-0">{result.label}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

const NUDGE_STEP = 0.0001;

/** Move a map point without dragging: four plain buttons, keyboard
 *  reachable, 44px below lg. One tap moves about 11 metres. */
function NudgeButtons({
  label,
  point,
  onMove,
}: {
  label: string;
  point: LatLng;
  onMove: (point: LatLng) => void;
}) {
  const btn = "min-h-touch flex-1 px-2 text-sm font-semibold lg:min-h-control";
  return (
    <div className="mt-2">
      <p className="mb-1 text-label text-ink">{label} without dragging</p>
      <div className="flex gap-1.5" role="group" aria-label={label}>
        <Button type="button" variant="outline" size="sm" className={btn} onClick={() => onMove({ lat: point.lat + NUDGE_STEP, lng: point.lng })}>
          North
        </Button>
        <Button type="button" variant="outline" size="sm" className={btn} onClick={() => onMove({ lat: point.lat - NUDGE_STEP, lng: point.lng })}>
          South
        </Button>
        <Button type="button" variant="outline" size="sm" className={btn} onClick={() => onMove({ lat: point.lat, lng: point.lng + NUDGE_STEP })}>
          East
        </Button>
        <Button type="button" variant="outline" size="sm" className={btn} onClick={() => onMove({ lat: point.lat, lng: point.lng - NUDGE_STEP })}>
          West
        </Button>
      </div>
    </div>
  );
}

function LocationPanel({ point, onUse }: { point: LatLng | null; onUse: (point: LatLng) => void }) {
  const [latText, setLatText] = useState(point ? String(point.lat) : "");
  const [lngText, setLngText] = useState(point ? String(point.lng) : "");
  const [error, setError] = useState<string | null>(null);
  const lastPoint = useRef<string>("");
  useEffect(() => {
    const key = point ? `${point.lat},${point.lng}` : "";
    if (key !== lastPoint.current) {
      lastPoint.current = key;
      setLatText(point ? point.lat.toFixed(6) : "");
      setLngText(point ? point.lng.toFixed(6) : "");
    }
  }, [point]);

  return (
    <div>
      <p className="text-label font-normal text-muted">
        Tap the map, drag the pin, write the map numbers, or use the move buttons. Search or “Locate me” can help you find the place.
      </p>
      <p className="mt-1.5 text-sm font-semibold text-ink" role="status">
        {point ? `Pin place: ${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}` : "No pin yet."}
      </p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <div>
          <label htmlFor="map-lat" className="mb-1 block text-label text-ink">
            Latitude
          </label>
          <Input
            id="map-lat"
            inputMode="decimal"
            value={latText}
            onChange={(e) => setLatText(e.target.value)}
            placeholder="31.5204"
          />
        </div>
        <div>
          <label htmlFor="map-lng" className="mb-1 block text-label text-ink">
            Longitude
          </label>
          <Input
            id="map-lng"
            inputMode="decimal"
            value={lngText}
            onChange={(e) => setLngText(e.target.value)}
            placeholder="74.3587"
          />
        </div>
      </div>
      {error ? (
        <p className="mt-1.5 text-label font-medium text-danger" role="alert">
          {error}
        </p>
      ) : null}
      <Button
        variant="outline"
        size="sm"
        className="mt-2"
        onClick={() => {
          const lat = Number(latText);
          const lng = Number(lngText);
          if (
            latText.trim() === "" ||
            lngText.trim() === "" ||
            !Number.isFinite(lat) ||
            !Number.isFinite(lng) ||
            lat < -90 ||
            lat > 90 ||
            lng < -180 ||
            lng > 180 ||
            (lat === 0 && lng === 0)
          ) {
            setError(
              "Write both map numbers properly — latitude between -90 and 90, longitude between -180 and 180.",
            );
            return;
          }
          setError(null);
          onUse({ lat, lng });
        }}
      >
        Use these numbers
      </Button>
      {point ? <NudgeButtons label="Move pin" point={point} onMove={onUse} /> : null}
    </div>
  );
}

function CirclePanel({
  draft,
  centerFixed,
  maxRadius,
  grandfatheredRadiusMeters,
  onRadius,
  onRadiusCommit,
  currentDraft,
  onReset,
  onCenter,
}: {
  draft: Extract<MapDraft, { kind: "circle" }>;
  centerFixed: boolean;
  maxRadius: number;
  grandfatheredRadiusMeters?: number;
  onRadius: (radiusMeters: number, commit: boolean) => void;
  onRadiusCommit: (previous: MapDraft) => void;
  currentDraft: () => MapDraft;
  onReset: () => void;
  onCenter: (center: LatLng) => void;
}) {
  const [unit, setUnit] = useState<RadiusUnit>(() => bestRadiusUnit(draft.radiusMeters));
  const [text, setText] = useState(() =>
    draft.radiusMeters != null
      ? String(metersToUnit(draft.radiusMeters, bestRadiusUnit(draft.radiusMeters)))
      : "",
  );
  const [focused, setFocused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sliderStart = useRef<MapDraft | null>(null);

  useEffect(() => {
    if (!focused && draft.radiusMeters != null)
      setText(String(metersToUnit(draft.radiusMeters, unit)));
  }, [draft.radiusMeters, unit, focused]);

  const commitText = () => {
    const value = Number(text);
    if (text.trim() === "" || !Number.isFinite(value) || value <= 0) {
      setError("Write the distance as a number, like 5 km or 250 m.");
      return;
    }
    const meters = unitToMeters(value, unit);
    if (meters < MIN_RADIUS_METERS || meters > maxRadius) {
      setError(
        grandfatheredRadiusMeters != null &&
          grandfatheredRadiusMeters >= maxRadius &&
          meters > maxRadius
          ? `That circle cannot grow past the ${formatRadius(grandfatheredRadiusMeters)} you already saved. You can keep that size or make it smaller.`
          : `Distance must be between ${formatRadius(MIN_RADIUS_METERS)} and ${formatRadius(maxRadius)}.`,
      );
      return;
    }
    setError(null);
    onRadius(meters, true);
  };

  return (
    <div>
      <p className="text-label font-normal text-muted">
        {centerFixed
          ? "The middle is your branch pin — it does not move here. Drag the circle edge, move the slider, or write the distance."
          : "Tap the map for the middle, drag the pin or use the move buttons, and drag the circle edge or write the distance to change its size."}
      </p>
      <p className="mt-1.5 text-sm font-semibold text-ink" role="status">
        {draft.center
          ? `Middle: ${draft.center.lat.toFixed(5)}, ${draft.center.lng.toFixed(5)} · ${formatRadius(draft.radiusMeters)}`
          : "No middle yet — tap the map."}
      </p>
      <div className="mt-2 flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <label htmlFor="map-radius" className="mb-1 block text-label text-ink">
            Distance
          </label>
          <Input
            id="map-radius"
            inputMode="decimal"
            value={text}
            onFocus={() => setFocused(true)}
            onBlur={() => {
              setFocused(false);
              commitText();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitText();
            }}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        <div className="w-24 shrink-0">
          <label
            htmlFor="map-radius-unit"
            className="mb-1 block text-label text-ink"
          >
            Unit
          </label>
          <Select
            id="map-radius-unit"
            value={unit}
            onChange={(e) => {
              const next = e.target.value as RadiusUnit;
              setUnit(next);
              if (draft.radiusMeters != null)
                setText(String(metersToUnit(draft.radiusMeters, next)));
            }}
          >
            <option value="m">metres</option>
            <option value="km">km</option>
          </Select>
        </div>
      </div>
      {error ? (
        <p className="mt-1.5 text-label font-medium text-danger" role="alert">
          {error}
        </p>
      ) : null}
      <label htmlFor="map-radius-slider" className="mt-2 block text-label text-ink">
        Circle size
      </label>
      <input
        id="map-radius-slider"
        type="range"
        className="min-h-touch w-full accent-brand lg:min-h-option"
        min={0}
        max={RADIUS_SLIDER_STEPS}
        step={1}
        value={radiusToSlider(draft.radiusMeters ?? MIN_RADIUS_METERS, maxRadius)}
        aria-valuetext={formatRadius(draft.radiusMeters)}
        disabled={!draft.center}
        onPointerDown={() => {
          sliderStart.current = currentDraft();
        }}
        onFocus={() => {
          sliderStart.current = currentDraft();
        }}
        onChange={(e) => onRadius(sliderToRadius(Number(e.target.value), maxRadius), false)}
        onPointerUp={() => {
          if (sliderStart.current) onRadiusCommit(sliderStart.current);
          sliderStart.current = null;
        }}
        onBlur={() => {
          if (sliderStart.current) onRadiusCommit(sliderStart.current);
          sliderStart.current = null;
        }}
      />
      {!centerFixed && draft.center ? (
        <NudgeButtons label="Move middle" point={draft.center} onMove={onCenter} />
      ) : null}
      <Button variant="ghost" size="sm" onClick={onReset}>
        <RotateCcw className="h-4 w-4" aria-hidden /> Reset circle
      </Button>
    </div>
  );
}

function PolygonPanel({
  draft,
  tool,
  selectedVertex,
  onDeleteVertex,
  onClear,
  onSelectVertex,
  onMoveVertex,
  onAddPoint,
  onDeleteVertexAt,
}: {
  draft: Extract<MapDraft, { kind: "polygon" }>;
  tool: MapTool;
  selectedVertex: number | null;
  onDeleteVertex: () => void;
  onClear: () => void;
  onSelectVertex: (index: number | null) => void;
  onMoveVertex: (index: number, point: LatLng) => void;
  onAddPoint: (point: LatLng) => void;
  onDeleteVertexAt: (index: number) => void;
}) {
  const [latText, setLatText] = useState("");
  const [lngText, setLngText] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const selectedPoint =
    selectedVertex != null ? draft.points[selectedVertex] : undefined;
  return (
    <div>
      <p className="text-label font-normal text-muted">
        {tool === "draw"
          ? "Tap points around your area. Tap the first point again, double-tap, or press Finish Drawing to close the shape."
          : tool === "edit"
            ? "Drag corners to fix the shape. Tap a small middle point to add a corner. Drag the middle of the shape to move it all."
            : "Move the map to look around. Choose “Draw corners” or “Fix corners” to change the shape."}
      </p>
      <p className="mt-1.5 text-sm font-semibold text-ink" role="status">
        {draft.points.length === 0
          ? "No corners yet."
          : `${draft.points.length} corner${draft.points.length === 1 ? "" : "s"}${draft.finished ? " · shape finished" : " · still drawing"}`}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={selectedVertex == null}
          onClick={onDeleteVertex}
        >
          <Trash2 className="h-4 w-4" aria-hidden /> Delete corner
        </Button>
        <Button variant="ghost" size="sm" disabled={draft.points.length === 0} onClick={onClear}>
          <RotateCcw className="h-4 w-4" aria-hidden /> Clear drawing
        </Button>
      </div>
      {selectedVertex == null && draft.finished ? (
        <p className="mt-1.5 text-label font-normal text-muted">
          Tap a corner first if you want to delete it.
        </p>
      ) : null}
      {draft.points.length > 0 ? (
        <ul className="mt-2 divide-y divide-line" aria-label="Corners">
          {draft.points.map(([lat, lng], i) => (
            <li key={i} className="flex items-center gap-1.5 py-1">
              <button
                type="button"
                aria-pressed={selectedVertex === i}
                onClick={() => onSelectVertex(selectedVertex === i ? null : i)}
                className={`min-h-touch flex-1 rounded-control px-2 text-start text-sm lg:min-h-control ${
                  selectedVertex === i ? "bg-brand-soft font-bold text-ink" : "text-ink"
                }`}
              >
                Corner {i + 1}: {lat.toFixed(5)}, {lng.toFixed(5)}
              </button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="min-h-touch lg:min-h-control"
                aria-label={`Delete corner ${i + 1}`}
                onClick={() => onDeleteVertexAt(i)}
              >
                <Trash2 className="h-4 w-4" aria-hidden /> Delete
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {selectedVertex != null && selectedPoint ? (
        <NudgeButtons
          label={`Move corner ${selectedVertex + 1}`}
          point={{ lat: selectedPoint[0], lng: selectedPoint[1] }}
          onMove={(point) => onMoveVertex(selectedVertex, point)}
        />
      ) : null}
      <div className="mt-3">
        <p className="text-label text-ink">Add a corner by map numbers (no tapping needed)</p>
        <div className="mt-1 grid grid-cols-2 gap-2">
          <div>
            <label htmlFor="map-point-lat" className="mb-1 block text-label text-ink">
              Latitude
            </label>
            <Input
              id="map-point-lat"
              inputMode="decimal"
              value={latText}
              onChange={(e) => setLatText(e.target.value)}
              placeholder="31.5204"
            />
          </div>
          <div>
            <label htmlFor="map-point-lng" className="mb-1 block text-label text-ink">
              Longitude
            </label>
            <Input
              id="map-point-lng"
              inputMode="decimal"
              value={lngText}
              onChange={(e) => setLngText(e.target.value)}
              placeholder="74.3587"
            />
          </div>
        </div>
        {addError ? (
          <p className="mt-1.5 text-label font-medium text-danger" role="alert">
            {addError}
          </p>
        ) : null}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-2 min-h-touch lg:min-h-control"
          onClick={() => {
            const lat = Number(latText);
            const lng = Number(lngText);
            if (
              latText.trim() === "" ||
              lngText.trim() === "" ||
              !Number.isFinite(lat) ||
              !Number.isFinite(lng) ||
              lat < -90 ||
              lat > 90 ||
              lng < -180 ||
              lng > 180 ||
              (lat === 0 && lng === 0)
            ) {
              setAddError(
                "Write both map numbers properly — latitude between -90 and 90, longitude between -180 and 180.",
              );
              return;
            }
            setAddError(null);
            onAddPoint({ lat, lng });
          }}
        >
          Add point
        </Button>
      </div>
    </div>
  );
}

function OverviewPanel({
  items,
  selected,
  onSelect,
  onFit,
  onViewItem,
  onEditItem,
}: {
  items: MapOverviewItem[];
  selected: MapOverviewItem | null;
  onSelect: (item: MapOverviewItem) => void;
  onFit: (item: MapOverviewItem) => void;
  onViewItem?: (item: MapOverviewItem) => void;
  onEditItem?: (item: MapOverviewItem) => void;
}) {
  if (items.length === 0)
    return (
      <p className="text-label font-normal text-muted">
        Nothing to show yet — no shop pin, branch pins or areas are set.
      </p>
    );
  return (
    <div>
      <p className="text-label font-normal text-muted">
        <span
          aria-hidden
          className="me-1 inline-block h-2.5 w-2.5 rounded-full bg-accent align-middle"
        />
        Shop
        <span
          aria-hidden
          className="mx-1 ms-3 inline-block h-2.5 w-2.5 rounded-full bg-brand align-middle"
        />
        Branch / area. Tap one on the map or in this list.
      </p>
      <ul className="mt-2 divide-y divide-line">
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              aria-pressed={selected?.id === item.id}
              onClick={() => onSelect(item)}
              className={`flex min-h-touch w-full items-center gap-2 px-1 py-1.5 text-start lg:min-h-control ${
                selected?.id === item.id ? "bg-brand-soft/60" : "hover:bg-brand-soft/40"
              }`}
            >
              <span
                aria-hidden
                className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                  item.kind === "store"
                    ? "bg-accent"
                    : item.isActive === false
                      ? "bg-muted"
                      : "bg-brand"
                }`}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-ink">{item.name}</span>
                {item.detail ? (
                  <span className="block truncate text-label font-normal text-muted">{item.detail}</span>
                ) : null}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {selected ? (
        <div className="mt-2 rounded-control bg-brand-soft/50 p-2.5">
          <p className="text-sm font-bold text-ink">{selected.name}</p>
          {selected.detail ? <p className="text-label font-normal text-muted">{selected.detail}</p> : null}
          <div className="mt-2 flex flex-wrap gap-2">
            {onViewItem ? (
              <Button variant="outline" size="sm" onClick={() => onViewItem(selected)}>
                View
              </Button>
            ) : null}
            {onEditItem ? (
              <Button variant="outline" size="sm" onClick={() => onEditItem(selected)}>
                Edit
              </Button>
            ) : null}
            <Button variant="ghost" size="sm" onClick={() => onFit(selected)}>
              <Expand className="h-4 w-4" aria-hidden /> Fit
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
