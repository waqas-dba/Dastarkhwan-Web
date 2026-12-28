import { useEffect, useRef } from "react";
import "leaflet/dist/leaflet.css";
import { mapTileConfig } from "@/lib/mapConfig";
import { ringFromLatLngs, type LatLngPair } from "./polygon";

/** Leaflet path colours need a literal (SVG attributes cannot read
 *  CSS variables); this is the --color-brand token value (#145A46).
 *  DOM legend dots use the bg-brand token class instead (DS-09). */
const MAP_BRAND = "#145A46";

/**
 * Map picker built ONLY on free/open-source resources: Leaflet + OpenStreetMap
 * tiles (no API key, no paid service). Used for:
 *  - a branch's location marker (drag the pin),
 *  - the delivery service area as a RADIUS circle, and
 *  - the delivery service area as a drawn POLYGON (Phase 8 contract:
 *    areaType "polygon" + a ring of [lat,lng] pairs, no closing duplicate).
 * Geoman (free, MIT) provides the circle/polygon draw + edit tooling.
 * Leaflet is imported dynamically so map code never lands in other bundles.
 */
export interface MapValue {
  latitude: number | null;
  longitude: number | null;
  radiusKm: number | null;
}

interface LayerLike {
  remove: () => void;
  on: (ev: string, fn: () => void) => void;
  getLatLngs: () => { lat: number; lng: number }[][];
}

export function MapPicker({
  value,
  onChange,
  showRadius,
  areaMode,
  polygon,
  onPolygonChange,
  pinOnly,
  center,
  overlayRadiusKm,
  overlayPolygon,
  overlayZones,
  fixedPin,
  hint,
  readOnly,
}: {
  value: MapValue;
  onChange: (v: MapValue) => void;
  showRadius?: boolean;
  /** Delivery-area mode. Undefined = legacy behaviour (showRadius decides). */
  areaMode?: "radius" | "polygon";
  polygon?: LatLngPair[] | null;
  onPolygonChange?: (ring: LatLngPair[] | null) => void;
  /** Customer checkout pin: tap/drag to place ONE pin, no drawing tools.
   *  The delivery area is shown read-only (overlay*) around `center`
   *  (the branch); no marker is shown until the customer places a pin,
   *  so the branch/default view is never mistaken for their location. */
  pinOnly?: boolean;
  center?: { latitude: number; longitude: number } | null;
  overlayRadiusKm?: number | null;
  overlayPolygon?: LatLngPair[] | null;
  /** All active delivery areas, read-only (checkout coverage / editor
   *  context). Circle zones measure from `center` (the branch pin). */
  overlayZones?: { polygon?: LatLngPair[] | null; radiusKm?: number | null }[] | null;
  /** The pin is the branch place shown for reference only (zone/boundary
   *  editors): not draggable, map taps do not move it. */
  fixedPin?: boolean;
  hint?: string;
  /** Read-only display (A-05): no drag, no tap-to-place, no draw tools.
   *  Defaults false so Delivery/checkout callers are unchanged. */
  readOnly?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<{
    map: { remove: () => void };
    syncValue: (v: MapValue) => void;
  } | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const valueRef = useRef(value);
  valueRef.current = value;
  const polygonRef = useRef(polygon);
  polygonRef.current = polygon;
  const onPolygonChangeRef = useRef(onPolygonChange);
  onPolygonChangeRef.current = onPolygonChange;

  const radiusMode = !readOnly && !pinOnly && (areaMode === "radius" || (areaMode === undefined && !!showRadius));
  const polygonMode = !readOnly && !pinOnly && areaMode === "polygon";
  const centerRef = useRef(center);
  centerRef.current = center;
  const overlayRef = useRef({ overlayRadiusKm, overlayPolygon, overlayZones });
  overlayRef.current = { overlayRadiusKm, overlayPolygon, overlayZones };
  const fixedPinRef = useRef(fixedPin);
  fixedPinRef.current = fixedPin;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const L = (await import("leaflet")).default;
      if (!pinOnly && !readOnly) {
        await import("@geoman-io/leaflet-geoman-free");
        await import("@geoman-io/leaflet-geoman-free/dist/leaflet-geoman.css");
      }
      if (cancelled || !containerRef.current || stateRef.current) return;

      const hasPin = valueRef.current.latitude != null && valueRef.current.longitude != null;
      const start: [number, number] = hasPin
        ? [valueRef.current.latitude as number, valueRef.current.longitude as number]
        : centerRef.current
          ? [centerRef.current.latitude, centerRef.current.longitude]
          : [33.7294, 73.0931]; // Islamabad — a sensible Pakistan default view
      const map = L.map(containerRef.current).setView(start, hasPin || centerRef.current ? 14 : 6);
      // Tiles come from the one configurable provider (mapConfig.ts) —
      // same source as the shared MapEditorDialog.
      const tiles = mapTileConfig();
      L.tileLayer(tiles.url, { maxZoom: 19, attribution: tiles.attribution }).addTo(map);

      // Admin modes always show the branch pin; customer pinOnly shows a
      // marker only once the customer has actually placed one.
      let marker: ReturnType<typeof L.marker> | null =
        !pinOnly || hasPin ? L.marker(start, { draggable: !readOnly && !fixedPinRef.current }).addTo(map) : null;
      const ensureMarker = (lat: number, lng: number) => {
        if (!marker) {
          marker = L.marker([lat, lng], { draggable: !readOnly && !fixedPinRef.current }).addTo(map);
          marker.on("dragend", () => {
            const ll = (marker as { getLatLng: () => { lat: number; lng: number } }).getLatLng();
            onChangeRef.current({ ...valueRef.current, latitude: ll.lat, longitude: ll.lng });
          });
        }
        return marker;
      };
      let circle: { remove: () => void } | null = null;
      const drawCircle = () => {
        circle?.remove();
        circle = null;
        const v = valueRef.current;
        if (radiusMode && v.radiusKm != null && v.latitude != null && v.longitude != null) {
          circle = L.circle([v.latitude, v.longitude], {
            radius: v.radiusKm * 1000,
            color: MAP_BRAND,
            fillColor: MAP_BRAND,
            fillOpacity: 0.12,
          }).addTo(map);
        }
      };
      drawCircle();

      // Read-only delivery-area overlays (all active zones).
      const zonesOverlay = overlayRef.current.overlayZones;
      if (zonesOverlay && zonesOverlay.length > 0) {
        const bounds: [number, number][] = [];
        for (const zone of zonesOverlay) {
          if (zone.polygon && zone.polygon.length >= 3) {
            L.polygon(zone.polygon.map(([lat, lng]) => [lat, lng] as [number, number]), {
              color: MAP_BRAND, fillColor: MAP_BRAND, fillOpacity: 0.1, interactive: false,
            }).addTo(map);
            bounds.push(...zone.polygon.map(([lat, lng]) => [lat, lng] as [number, number]));
          } else if (zone.radiusKm != null && zone.radiusKm > 0 && centerRef.current) {
            L.circle([centerRef.current.latitude, centerRef.current.longitude], {
              radius: zone.radiusKm * 1000, color: MAP_BRAND, fillColor: MAP_BRAND,
              fillOpacity: 0.1, interactive: false,
            }).addTo(map);
            const dLat = zone.radiusKm / 111;
            const dLng = zone.radiusKm / (111 * Math.max(0.2, Math.cos((centerRef.current.latitude * Math.PI) / 180)));
            bounds.push(
              [centerRef.current.latitude - dLat, centerRef.current.longitude - dLng],
              [centerRef.current.latitude + dLat, centerRef.current.longitude + dLng],
            );
          }
        }
        if (pinOnly && !hasPin && bounds.length > 0)
          map.fitBounds(L.latLngBounds(bounds).pad(0.15));
      }

      // Customer pinOnly: read-only delivery-area overlay around the branch.
      if (pinOnly) {
        const { overlayRadiusKm: oRadius, overlayPolygon: oPolygon } = overlayRef.current;
        if (oPolygon && oPolygon.length >= 3) {
          L.polygon(oPolygon.map(([lat, lng]) => [lat, lng] as [number, number]), {
            color: MAP_BRAND, fillColor: MAP_BRAND, fillOpacity: 0.12, interactive: false,
          }).addTo(map);
          if (!hasPin)
            map.fitBounds(L.latLngBounds(oPolygon.map(([lat, lng]) => [lat, lng] as [number, number])).pad(0.1));
        } else if (oRadius != null && oRadius > 0 && centerRef.current) {
          L.circle([centerRef.current.latitude, centerRef.current.longitude], {
            radius: oRadius * 1000, color: MAP_BRAND, fillColor: MAP_BRAND,
            fillOpacity: 0.12, interactive: false,
          }).addTo(map);
          if (!hasPin) map.setZoom(oRadius <= 3 ? 13 : oRadius <= 8 ? 12 : 11);
        }
        if (centerRef.current) {
          L.circleMarker([centerRef.current.latitude, centerRef.current.longitude], {
            radius: 6, color: MAP_BRAND, fillColor: MAP_BRAND, fillOpacity: 1, interactive: false,
          }).addTo(map);
        }
      }

      // --- Polygon state -------------------------------------------------
      let polygonLayer: LayerLike | null = null;
      const extractRing = (layer: LayerLike): LatLngPair[] | null => {
        const rings = layer.getLatLngs();
        const first = rings[0];
        if (!first) return null;
        const ring = ringFromLatLngs(first);
        return ring.length >= 3 ? ring : null;
      };
      const attachPolygonHandlers = (layer: LayerLike) => {
        layer.on("pm:edit", () => {
          const ring = extractRing(layer);
          if (ring) onPolygonChangeRef.current?.(ring);
        });
      };
      if (polygonMode) {
        const initial = polygonRef.current;
        if (initial && initial.length >= 3) {
          polygonLayer = L.polygon(
            initial.map(([lat, lng]) => [lat, lng] as [number, number]),
            { color: MAP_BRAND, fillColor: MAP_BRAND, fillOpacity: 0.12 },
          ).addTo(map) as unknown as LayerLike;
          attachPolygonHandlers(polygonLayer);
          map.fitBounds(L.latLngBounds(initial.map(([lat, lng]) => [lat, lng] as [number, number])).pad(0.1));
        }
      }

      // While the owner is drawing a shape, map clicks belong to the
      // drawing tool — do not move the branch pin.
      let drawing = false;
      const mapEvents = map as unknown as { on: (ev: string, fn: (e: never) => void) => void };
      mapEvents.on("pm:drawstart", () => {
        drawing = true;
      });
      mapEvents.on("pm:drawend", () => {
        drawing = false;
      });

      marker?.on("dragend", () => {
        const ll = (marker as { getLatLng: () => { lat: number; lng: number } }).getLatLng();
        onChangeRef.current({ ...valueRef.current, latitude: ll.lat, longitude: ll.lng });
      });
      map.on("click", (e: { latlng: { lat: number; lng: number } }) => {
        if (drawing || readOnly || fixedPinRef.current) return;
        const m = ensureMarker(e.latlng.lat, e.latlng.lng);
        (m as { setLatLng: (v: [number, number]) => void }).setLatLng([e.latlng.lat, e.latlng.lng]);
        onChangeRef.current({ ...valueRef.current, latitude: e.latlng.lat, longitude: e.latlng.lng });
      });

      const pm = pinOnly || readOnly
        ? null
        : (
            map as unknown as {
              pm: {
                addControls: (o: object) => void;
                disableDraw: () => void;
              };
            }
          ).pm;

      if (radiusMode) {
        pm?.addControls({ position: "topleft", drawCircle: true, drawMarker: false, drawPolygon: false, drawPolyline: false, drawRectangle: false, drawCircleMarker: false, editMode: false, dragMode: false, cutPolygon: false, removalMode: false, rotateMode: false });
        mapEvents.on(
          "pm:create",
          (e: { layer: { getLatLng: () => { lat: number; lng: number }; getRadius: () => number } }) => {
            const c = e.layer.getLatLng();
            const radiusKm = Math.round((e.layer.getRadius() / 1000) * 10) / 10;
            (ensureMarker(c.lat, c.lng) as { setLatLng: (v: [number, number]) => void }).setLatLng([c.lat, c.lng]);
            onChangeRef.current({ latitude: c.lat, longitude: c.lng, radiusKm });
          },
        );
      }

      if (polygonMode) {
        pm?.addControls({ position: "topleft", drawCircle: false, drawMarker: false, drawPolygon: true, drawPolyline: false, drawRectangle: false, drawCircleMarker: false, editMode: true, dragMode: false, cutPolygon: false, removalMode: true, rotateMode: false });
        mapEvents.on("pm:create", (e: { shape?: string; layer: LayerLike }) => {
          if (e.shape !== "Polygon") return;
          polygonLayer?.remove();
          polygonLayer = e.layer;
          attachPolygonHandlers(polygonLayer);
          const ring = extractRing(polygonLayer);
          if (ring) onPolygonChangeRef.current?.(ring);
          pm?.disableDraw();
        });
        mapEvents.on("pm:remove", (e: { layer: LayerLike }) => {
          if (polygonLayer && e.layer === polygonLayer) {
            polygonLayer = null;
            onPolygonChangeRef.current?.(null);
          }
        });
      }

      stateRef.current = {
        map: map as unknown as { remove: () => void },
        // L4: keep the marker honest when the value changes from outside
        // (e.g. checkout "Clear location pin" while the map is open).
        // Cleared value in pinOnly mode removes the marker — no pin is
        // shown until the customer places one again. Admin modes keep
        // their draggable branch marker; a set value moves it.
        syncValue: (v: MapValue) => {
          if (v.latitude != null && v.longitude != null) {
            const m = ensureMarker(v.latitude, v.longitude);
            (m as { setLatLng: (p: [number, number]) => void }).setLatLng([
              v.latitude,
              v.longitude,
            ]);
          } else if (marker) {
            // Cleared value removes the marker in every mode — the map
            // must never show a pin the page says does not exist.
            marker.remove();
            marker = null;
          }
          drawCircle();
        },
      };
    })();
    return () => {
      cancelled = true;
      stateRef.current?.map.remove();
      stateRef.current = null;
    };
  }, [radiusMode, polygonMode, pinOnly, readOnly]);

  // External value changes (clear pin, geolocation, radius edit) sync
  // into the already-open map instead of waiting for a remount.
  useEffect(() => {
    stateRef.current?.syncValue(value);
  }, [value]);

  return (
    <div>
      <div ref={containerRef} className="dk-map" role="application" aria-label={readOnly ? "Map showing the branch place. It cannot be changed here." : "Map. Tap to place the pin."} />
      <p className="mt-1 text-sm text-muted">
        {readOnly ? "This map only shows the place — it cannot be changed here." : (hint ?? "Tap the map or drag the pin to set the place.")}
        {radiusMode ? " Use the circle tool to draw how far you deliver." : ""}
        {polygonMode
          ? " Use the shape tool to draw around the area — tap points around it, then tap the first point again to finish."
          : ""}
      </p>
      {pinOnly && center ? (
        <p className="mt-1 text-sm text-muted">
          <span aria-hidden className="me-1 inline-block h-2.5 w-2.5 rounded-full bg-brand align-middle" />
          The green dot is the shop.
          {overlayRadiusKm != null || (overlayPolygon && overlayPolygon.length >= 3) ||
          (overlayZones && overlayZones.length > 0)
            ? " The shaded part is where the shop delivers."
            : ""}{" "}
          Your pin shows where the food should come.
        </p>
      ) : null}
    </div>
  );
}
