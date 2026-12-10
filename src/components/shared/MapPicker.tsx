import { useEffect, useRef } from "react";
import "leaflet/dist/leaflet.css";
import { ringFromLatLngs, type LatLngPair } from "./polygon";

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
}: {
  value: MapValue;
  onChange: (v: MapValue) => void;
  showRadius?: boolean;
  /** Delivery-area mode. Undefined = legacy behaviour (showRadius decides). */
  areaMode?: "radius" | "polygon";
  polygon?: LatLngPair[] | null;
  onPolygonChange?: (ring: LatLngPair[] | null) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<{ map: { remove: () => void } } | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const valueRef = useRef(value);
  valueRef.current = value;
  const polygonRef = useRef(polygon);
  polygonRef.current = polygon;
  const onPolygonChangeRef = useRef(onPolygonChange);
  onPolygonChangeRef.current = onPolygonChange;

  const radiusMode = areaMode === "radius" || (areaMode === undefined && !!showRadius);
  const polygonMode = areaMode === "polygon";

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const L = (await import("leaflet")).default;
      await import("@geoman-io/leaflet-geoman-free");
      await import("@geoman-io/leaflet-geoman-free/dist/leaflet-geoman.css");
      if (cancelled || !containerRef.current || stateRef.current) return;

      const start: [number, number] =
        valueRef.current.latitude != null && valueRef.current.longitude != null
          ? [valueRef.current.latitude, valueRef.current.longitude]
          : [33.7294, 73.0931]; // Islamabad — a sensible Pakistan default view
      const map = L.map(containerRef.current).setView(start, valueRef.current.latitude != null ? 14 : 6);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(map);

      const marker = L.marker(start, { draggable: true }).addTo(map);
      let circle: { remove: () => void } | null = null;
      const drawCircle = () => {
        circle?.remove();
        circle = null;
        const v = valueRef.current;
        if (radiusMode && v.radiusKm != null && v.latitude != null && v.longitude != null) {
          circle = L.circle([v.latitude, v.longitude], {
            radius: v.radiusKm * 1000,
            color: "#145A46",
            fillColor: "#145A46",
            fillOpacity: 0.12,
          }).addTo(map);
        }
      };
      drawCircle();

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
            { color: "#145A46", fillColor: "#145A46", fillOpacity: 0.12 },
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

      marker.on("dragend", () => {
        const ll = (marker as { getLatLng: () => { lat: number; lng: number } }).getLatLng();
        onChangeRef.current({ ...valueRef.current, latitude: ll.lat, longitude: ll.lng });
      });
      map.on("click", (e: { latlng: { lat: number; lng: number } }) => {
        if (drawing) return;
        (marker as { setLatLng: (v: [number, number]) => void }).setLatLng([e.latlng.lat, e.latlng.lng]);
        onChangeRef.current({ ...valueRef.current, latitude: e.latlng.lat, longitude: e.latlng.lng });
      });

      const pm = (
        map as unknown as {
          pm: {
            addControls: (o: object) => void;
            disableDraw: () => void;
          };
        }
      ).pm;

      if (radiusMode) {
        pm.addControls({ position: "topleft", drawCircle: true, drawMarker: false, drawPolygon: false, drawPolyline: false, drawRectangle: false, drawCircleMarker: false, editMode: false, dragMode: false, cutPolygon: false, removalMode: false, rotateMode: false });
        mapEvents.on(
          "pm:create",
          (e: { layer: { getLatLng: () => { lat: number; lng: number }; getRadius: () => number } }) => {
            const c = e.layer.getLatLng();
            const radiusKm = Math.round((e.layer.getRadius() / 1000) * 10) / 10;
            (marker as { setLatLng: (v: [number, number]) => void }).setLatLng([c.lat, c.lng]);
            onChangeRef.current({ latitude: c.lat, longitude: c.lng, radiusKm });
          },
        );
      }

      if (polygonMode) {
        pm.addControls({ position: "topleft", drawCircle: false, drawMarker: false, drawPolygon: true, drawPolyline: false, drawRectangle: false, drawCircleMarker: false, editMode: true, dragMode: false, cutPolygon: false, removalMode: true, rotateMode: false });
        mapEvents.on("pm:create", (e: { shape?: string; layer: LayerLike }) => {
          if (e.shape !== "Polygon") return;
          polygonLayer?.remove();
          polygonLayer = e.layer;
          attachPolygonHandlers(polygonLayer);
          const ring = extractRing(polygonLayer);
          if (ring) onPolygonChangeRef.current?.(ring);
          pm.disableDraw();
        });
        mapEvents.on("pm:remove", (e: { layer: LayerLike }) => {
          if (polygonLayer && e.layer === polygonLayer) {
            polygonLayer = null;
            onPolygonChangeRef.current?.(null);
          }
        });
      }

      stateRef.current = { map: map as unknown as { remove: () => void } };
    })();
    return () => {
      cancelled = true;
      stateRef.current?.map.remove();
      stateRef.current = null;
    };
  }, [radiusMode, polygonMode]);

  return (
    <div>
      <div ref={containerRef} className="dk-map" role="application" aria-label="Map. Tap to place the pin." />
      <p className="mt-1 text-sm text-muted">
        Tap the map or drag the pin to set the place.
        {radiusMode ? " Use the circle tool to draw how far you deliver." : ""}
        {polygonMode
          ? " Use the shape tool to draw around the area you deliver to — tap points around the area, then tap the first point again to finish."
          : ""}
      </p>
    </div>
  );
}
