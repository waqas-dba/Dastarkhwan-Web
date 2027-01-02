import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { PERM } from "@/lib/permissions";
import { usePermissions } from "@/lib/auth/useSession";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Circle, Layers, Map as MapIcon, MapPin, Pencil, Pentagon, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { Switch } from "@/components/ui/misc";
import { ConfirmDialog, ErrorState, Field, ListCard, SuccessNote, problemMessage, SectionCard } from "@/components/shared";
import { isValidPolygon, polygonProblem, serializePolygon, type LatLngPair } from "@/components/shared/polygon";
import { qk } from "@/lib/api/queryKeys";
import { testAddressVerdict, zoneColour, type LatLng } from "./model";
import { money } from "@/lib/format";
import {
  deliveryApi,
  type DeliveryZone,
  type DeliveryZoneAllowance,
  type DeliveryZoneShape,
} from "./api";

const MapEditorDialog = lazy(() =>
  import("@/components/shared/map-editor/MapEditorDialog").then((m) => ({
    default: m.MapEditorDialog,
  })),
);

/** Plain allowance words: "2 of 3 delivery areas used", unlimited, or
 *  the honest over-limit state after a plan downgrade. */
export function allowanceText(allowance: DeliveryZoneAllowance): string {
  if (allowance.unlimited) return `${allowance.used} delivery area(s) — your plan has no limit.`;
  if (!allowance.configured)
    return "Your plan does not include delivery areas yet — areas already saved keep working.";
  if (allowance.overLimit)
    return `${allowance.used} of ${allowance.limit} delivery area${allowance.limit === 1 ? "" : "s"} used — over your plan limit. Saved areas keep working; delete one or choose a bigger plan for more areas.`;
  if (allowance.limit === 1)
    return `${allowance.used} of 1 delivery area used. More areas need a bigger plan.`;
  return `${allowance.used} of ${allowance.limit} delivery areas used.`;
}

export function canAddZone(allowance: DeliveryZoneAllowance): boolean {
  return allowance.unlimited || (allowance.configured && allowance.used < allowance.limit);
}

/**
 * Delivery areas (zones) for one branch: compact list with on/off,
 * edit and delete, plan allowance, and an add/edit popup with the map
 * (draw/edit corners, clear and redraw, branch pin shown fixed and
 * distinct from the area). Customers are served inside ANY area that
 * is on.
 */
export function DeliveryZones({
  branchId,
  branchName,
  branchLatitude,
  branchLongitude,
  savedFeeAmount = null,
  readOnly = false,
}: {
  branchId: string;
  branchName?: string;
  branchLatitude: number | null;
  branchLongitude: number | null;
  /** The SAVED flat branch fee for every area (never per-zone, and
   *  never the unsaved fee being typed in the settings form above —
   *  customers are charged the saved fee until a save lands). */
  savedFeeAmount?: number | null;
  /** Closed branch/shop: areas are shown, never edited — every write
   *  affordance (on/off, add, edit, delete, map edit) is removed. */
  readOnly?: boolean;
}) {
  const queryClient = useQueryClient();
  const { canTenant } = usePermissions();
  const zonesQuery = useQuery({
    queryKey: qk.deliveryZones(branchId),
    queryFn: () => deliveryApi.listZones(branchId),
  });
  const [editing, setEditing] = useState<DeliveryZone | "new" | null>(null);
  const [showUpgrade, setShowUpgrade] = useState(false);
  const [deleting, setDeleting] = useState<DeliveryZone | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [testPin, setTestPin] = useState<LatLng | null>(null);
  const [testChoice, setTestChoice] = useState("");
  const [serverCheck, setServerCheck] = useState<{ available: boolean; text: string } | null>(null);
  // Generation guard: rapid test taps fire overlapping shop checks;
  // only the newest tap's answer may land, a slower earlier answer
  // must never overwrite the verdict for the place now shown.
  const checkGenRef = useRef(0);
  useEffect(() => () => { checkGenRef.current += 1; }, []);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: qk.deliveryZones(branchId) });
    await queryClient.invalidateQueries({ queryKey: qk.deliverySettings(branchId) });
  };

  if (zonesQuery.isLoading) return <p className="text-muted">Loading delivery areas…</p>;
  if (zonesQuery.isError || !zonesQuery.data)
    return (
      <ErrorState
        message={`Delivery areas could not be loaded. ${problemMessage(zonesQuery.error)}`}
        onRetry={() => void zonesQuery.refetch()}
      />
    );
  const { zones, allowance, maxPolygonPoints, maxZoneRadiusMeters } = zonesQuery.data;
  const addAllowed = canAddZone(allowance);
  // J-04: a one-area plan (Basic) sees a one-area panel, not multi-area
  // management. The entitlement counts areas only, so the one area may
  // be a circle OR a drawn shape — its edit home stays either way.
  // Over-limit saved areas (downgrade) keep the full list: grandfathered
  // data is never hidden or deleted.
  const oneAreaPlan =
    allowance.configured && !allowance.unlimited && allowance.limit === 1 && zones.length <= 1;
  const hasPin = branchLatitude != null && branchLongitude != null;

  const toggle = async (zone: DeliveryZone, isActive: boolean) => {
    setBusy(true);
    setErr(null);
    try {
      await deliveryApi.setZoneActive(branchId, zone.id, isActive);
      setMsg(isActive ? `“${zone.name}” is on.` : `“${zone.name}” is off — customers there cannot order delivery.`);
      await refresh();
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const branchPin = hasPin ? { lat: branchLatitude as number, lng: branchLongitude as number } : null;
  const verdict = testPin ? testAddressVerdict(zones, testPin, branchPin) : null;
  const feeWords = savedFeeAmount != null ? money(savedFeeAmount) : null;
  const setTest = (pin: LatLng | null) => {
    const gen = ++checkGenRef.current;
    setTestPin(pin);
    setServerCheck(null);
    if (!pin) return;
    void deliveryApi.check(branchId, pin.lat, pin.lng)
      .then((r) => {
        if (gen !== checkGenRef.current) return; // stale: a newer tap owns the verdict
        setServerCheck({
          available: r.isAvailable,
          text: r.isAvailable
            ? `Shop check: delivery available · fee ${money(r.deliveryFeeAmount)}${r.distanceKm != null ? ` · ${r.distanceKm.toFixed(1)} km` : ""}.`
            : `Shop check: ${r.message || "delivery not available here."}`,
        });
      })
      .catch(() => {
        // Shop check unreachable: the labelled preview stays, never
        // dressed up as the shop's answer.
        if (gen === checkGenRef.current) setServerCheck(null);
      });
  };
  const testOptions = [
    ...(branchPin ? [{ value: "branch", label: `${branchName ?? "Branch"} place`, pin: branchPin }] : []),
    ...zones.map((z) => {
      let pin: LatLng | null = null;
      if (z.shapeType === "polygon" && z.polygon && z.polygon.length >= 3) {
        pin = {
          lat: z.polygon.reduce((a, pt) => a + pt[0], 0) / z.polygon.length,
          lng: z.polygon.reduce((a, pt) => a + pt[1], 0) / z.polygon.length,
        };
      } else if (branchPin && z.radiusKm) {
        pin = { lat: branchPin.lat + (z.radiusKm / 2) / 111, lng: branchPin.lng };
      }
      return { value: z.id, label: `Inside ${z.name} (sample place)`, pin };
    }).filter((o) => o.pin != null),
  ];

  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 flex-1 text-base font-semibold text-ink">
          {oneAreaPlan ? "Your area" : "Your areas"}
          <span className="ms-2 text-sm font-normal text-muted">
            {allowance.unlimited ? `${zones.length} areas` : `${allowance.used} of ${allowance.limit}`}
          </span>
        </h3>
        {!readOnly ? (
          <Button size="sm" disabled={busy}
            onClick={() => (addAllowed ? setEditing("new") : setShowUpgrade(true))}>
            <Plus className="h-4 w-4" aria-hidden /> Add area
          </Button>
        ) : null}
      </div>
      <p className="mt-1 flex items-start gap-1.5 text-sm text-muted">
        <Layers className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <span>
          Areas can overlap. Customer inside any <strong className="text-ink">ON</strong> area can order
          delivery. Customers pay one fee{feeWords ? <> — the saved fee, <strong className="text-ink">{feeWords}</strong> —</> : ""} even
          inside two areas. {allowanceText(allowance)}
        </span>
      </p>
      {zones.length > 0 && !zones.some((z) => z.isActive) ? (
        <p className="mt-2 rounded-control border border-danger/50 bg-danger/10 px-3 py-2 text-sm font-semibold text-danger" role="alert">
          No area is ON. Delivery orders cannot be placed. Turn an area ON.
        </p>
      ) : null}
      {readOnly ? (
        <p className="mt-2 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          This branch is closed — delivery areas can no longer be changed.
        </p>
      ) : null}
      {msg ? <div className="mt-2"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mt-2"><ErrorState message={err} /></div> : null}
      {!hasPin ? (
        <p className="mt-2 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          Put the pin on your branch first — circle areas and distance are measured from that pin.
        </p>
      ) : null}

      <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(300px,380px)_1fr]">
        <div className="order-2 lg:order-1">
          {zones.length === 0 ? (
            <p className="rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
              Add your first area — a circle around your branch is the easy start — and turn it ON
              before opening the branch for delivery.
            </p>
          ) : (
            <ListCard as="ul">
              {zones.map((zone, idx) => {
                const colour = zoneColour(idx);
                const ShapeIcon = zone.shapeType === "polygon" ? Pentagon : Circle;
                return (
                  <li key={zone.id}
                    className={`flex items-center gap-2 px-3 py-2 ${selectedId === zone.id ? "bg-brand-soft/60" : ""}`}>
                    <button type="button" className="flex min-w-0 flex-1 items-center gap-2.5 text-start"
                      aria-pressed={selectedId === zone.id}
                      onClick={() => setSelectedId(selectedId === zone.id ? null : zone.id)}>
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-control"
                        style={{ backgroundColor: `${colour}1f`, color: colour }} aria-hidden>
                        <ShapeIcon className="h-5 w-5" />
                      </span>
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5 font-medium text-ink">
                          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: colour }} aria-hidden />
                          <span className="truncate">{zone.name}</span>
                          {!zone.isActive ? <span className="text-xs font-semibold text-warning">OFF</span> : null}
                        </span>
                        <span className="block truncate text-sm text-muted">
                          {zone.shapeType === "polygon"
                            ? `Drawn area · ${zone.polygon?.length ?? 0} corners`
                            : `Circle · ${zone.radiusKm} km from branch`}
                        </span>
                      </span>
                    </button>
                    <Switch checked={zone.isActive} disabled={busy || readOnly}
                      onChange={(v) => void toggle(zone, v)}
                      label="" ariaLabel={`${zone.name} area`} layout="track-word"
                      wordAfter={zone.isActive ? "On" : "Off"} />
                    {!readOnly ? (
                      <>
                        <Button variant="ghost" size="icon" disabled={busy} aria-label={`Edit ${zone.name}`} onClick={() => setEditing(zone)}>
                          <Pencil className="h-4 w-4" aria-hidden />
                        </Button>
                        <Button variant="ghost" size="icon" disabled={busy} aria-label={`Delete ${zone.name}`} onClick={() => setDeleting(zone)}>
                          <Trash2 className="h-4 w-4" aria-hidden />
                        </Button>
                      </>
                    ) : null}
                  </li>
                );
              })}
            </ListCard>
          )}
          <div className="mt-3 rounded-card border border-line bg-surface p-3">
            <h4 className="flex items-center gap-2 text-sm font-semibold text-ink">
              <MapPin className="h-4 w-4 text-brand" aria-hidden /> Test address
            </h4>
            <p className="mt-0.5 text-sm text-muted">Pick a sample place, or tap anywhere on the map to test that place.</p>
            <div className="mt-2">
              <Field label="Test place" htmlFor="testAddress">
                <Select id="testAddress" value={testChoice}
                  onChange={(e) => {
                    setTestChoice(e.target.value);
                    const opt = testOptions.find((o) => o.value === e.target.value);
                    setTest(opt?.pin ?? null);
                  }}>
                  <option value="">Choose a place to test</option>
                  {testOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </Select>
              </Field>
            </div>
            {verdict ? (
              <div role="status" className={`mt-1 rounded-control px-3 py-2 text-sm font-medium ${
                serverCheck
                  ? serverCheck.available ? "bg-brand-soft text-brand-deep" : "bg-danger/10 text-danger"
                  : verdict.kind === "inside" ? "bg-brand-soft text-brand-deep"
                  : verdict.kind === "off-only" ? "bg-warning/15 text-ink"
                  : "bg-danger/10 text-danger"}`}>
                {/* The shop (server) check wins outright once it lands:
                    it alone knows delivery on/off, plan and the fee
                    actually charged. Until then — or if it cannot be
                    reached — the words below are only a preview from
                    the saved areas and saved fee, and say so. */}
                {serverCheck ? (
                  <>{serverCheck.text}</>
                ) : verdict.kind === "inside" ? (
                  <>Preview: delivery looks available — inside {verdict.areas.join(" and ")}.{" "}
                    {feeWords ? `Saved fee ${feeWords}` : "One fee"}
                    {verdict.distanceKm != null ? ` · ${verdict.distanceKm.toFixed(1)} km from branch` : ""}.</>
                ) : verdict.kind === "off-only" ? (
                  <>Preview: this place is only inside {verdict.areas.join(", ")}, which is OFF. Turn it ON to deliver here.</>
                ) : (
                  <>Preview: outside your delivery areas — delivery cannot be placed here. The customer keeps
                    their cart and can choose Pickup or call the shop.</>
                )}
              </div>
            ) : null}
          </div>
        </div>
        <div className="order-1 lg:order-2">
          <ZonesMap
            zones={zones}
            branchPin={branchPin}
            branchName={branchName}
            selectedId={selectedId}
            testPin={testPin}
            onTap={(pin) => { setTestChoice(""); setTest(pin); }}
            onSelect={setSelectedId}
          />
          <p className="mt-1 text-sm text-muted">
            Tap an area name to see it on the map. OFF areas are dashed grey. Tap the map to test a place.
          </p>
        </div>
      </div>

      <Dialog open={showUpgrade} onClose={() => setShowUpgrade(false)} title="More areas need a bigger plan" mobileSheet
        footer={
          <div className="flex flex-wrap gap-2">
            {canTenant(PERM.subscriptionView) ? (
              <Link className="inline-flex min-h-touch flex-1 items-center justify-center rounded-control bg-brand px-4 font-semibold text-on-brand lg:min-h-button" to="/app/subscription">
                See plans
              </Link>
            ) : null}
            <Button variant="outline" className="flex-1" onClick={() => setShowUpgrade(false)}>Not now</Button>
          </div>
        }>
        <p className="text-sm text-ink">
          {allowance.configured
            ? allowance.limit === 1
              ? "Your plan includes 1 delivery area for this branch (1 of 1 used). Your saved area keeps working. Delete it, or choose a bigger plan for more areas."
              : `You have used all ${allowance.limit} delivery areas in your plan (${allowance.used} of ${allowance.limit} used). Saved areas keep working. Delete an area, or choose a bigger plan for more.`
            : "Your plan does not include delivery areas yet, so a new area cannot be added — areas already saved keep working."}
          {!canTenant(PERM.subscriptionView) ? " Ask the owner about the plan." : ""}
        </p>
      </Dialog>

      {!readOnly && editing ? (
        <ZoneEditor
          branchId={branchId}
          zone={editing === "new" ? null : editing}
          maxPolygonPoints={maxPolygonPoints}
          maxZoneRadiusMeters={maxZoneRadiusMeters}
          branchLatitude={branchLatitude}
          branchLongitude={branchLongitude}
          hasPin={hasPin}
          otherZones={zones.filter((z) => editing === "new" || z.id !== editing.id)}
          onClose={() => setEditing(null)}
          onSaved={async (text) => {
            setEditing(null);
            setMsg(text);
            await refresh();
          }}
        />
      ) : null}
      <ConfirmDialog
        open={!readOnly && deleting !== null}
        title="Delete this delivery area?"
        body={
          deleting
            ? zones.filter((z) => z.isActive).length === 1 && deleting.isActive
              ? `“${deleting.name}” is your only active delivery area. Deleting it stops delivery orders until you turn on or add another area - it does not make delivery available everywhere. Old orders keep the area name they were placed with.`
              : `“${deleting.name}” will be deleted. Customers there will no longer be able to order delivery unless another active area covers them. Old orders keep the area name they were placed with.`
            : ""
        }
        confirmLabel="Delete area"
        destructive
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          const zone = deleting;
          setDeleting(null);
          if (!zone) return;
          setBusy(true);
          void (async () => {
            try {
              await deliveryApi.deleteZone(branchId, zone.id);
              setMsg(`“${zone.name}” deleted.`);
              await refresh();
            } catch (e) {
              setErr(problemMessage(e));
            } finally {
              setBusy(false);
            }
          })();
        }}
      />
    </div>
  );
}

/** One inline map for every area: colour per area, OFF = dashed grey
 *  with an OFF label, selected area thicker, branch pin, tap = test
 *  place. Leaflet + OSM only, loaded lazily. */
function ZonesMap({
  zones, branchPin, branchName, selectedId, testPin, onTap, onSelect,
}: {
  zones: DeliveryZone[];
  branchPin: LatLng | null;
  branchName?: string;
  selectedId: string | null;
  testPin: LatLng | null;
  onTap: (pin: LatLng) => void;
  onSelect: (id: string | null) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<{ map: { remove: () => void }; layer: { clearLayers: () => void } | null; L: unknown } | null>(null);
  const fitSigRef = useRef<string>("");
  const tapRef = useRef(onTap); tapRef.current = onTap;
  const selectRef = useRef(onSelect); selectRef.current = onSelect;

  useEffect(() => {
    let cancelled = false;
    void (async () => { try {
      const L = (await import("leaflet")).default;
      await import("leaflet/dist/leaflet.css");
      if (cancelled || !containerRef.current?.isConnected || stateRef.current) return;
      const { mapTileConfig } = await import("@/lib/mapConfig");
      const start: [number, number] = branchPin ? [branchPin.lat, branchPin.lng] : [33.7294, 73.0931];
      const map = L.map(containerRef.current).setView(start, branchPin ? 12 : 6);
      const tiles = mapTileConfig();
      L.tileLayer(tiles.url, { maxZoom: 19, attribution: tiles.attribution }).addTo(map);
      const layer = L.layerGroup().addTo(map);
      stateRef.current = { map, layer, L };
      map.on("click", (e: { latlng: { lat: number; lng: number } }) =>
        tapRef.current({ lat: e.latlng.lat, lng: e.latlng.lng }));
      try { draw(); } catch { /* jsdom/no-layout */ }
    } catch { /* map unavailable (jsdom/offline tiles): list + test still work */ } })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const draw = () => {
    const st = stateRef.current;
    if (!st || !containerRef.current?.isConnected) return;
    const L = st.L as typeof import("leaflet");
    const map = st.map as ReturnType<typeof L.map>;
    st.layer?.clearLayers();
    const layer = st.layer as ReturnType<typeof L.layerGroup>;
    const bounds: [number, number][] = [];
    zones.forEach((zone, idx) => {
      const colour = zone.isActive ? zoneColour(idx) : "#6F7D72";
      const opts = {
        color: colour, fillColor: colour,
        fillOpacity: zone.isActive ? 0.14 : 0.05,
        weight: selectedId === zone.id ? 4 : 2,
        dashArray: zone.isActive ? undefined : "6 6",
      };
      let shape: ReturnType<typeof L.polygon> | ReturnType<typeof L.circle> | null = null;
      if (zone.shapeType === "polygon" && zone.polygon && zone.polygon.length >= 3) {
        shape = L.polygon(zone.polygon.map(([lat, lng]) => [lat, lng] as [number, number]), opts);
        bounds.push(...zone.polygon.map(([lat, lng]) => [lat, lng] as [number, number]));
      } else if (branchPin && zone.radiusKm) {
        shape = L.circle([branchPin.lat, branchPin.lng], { ...opts, radius: zone.radiusKm * 1000 });
        const dLat = zone.radiusKm / 111;
        const dLng = zone.radiusKm / (111 * Math.max(0.2, Math.cos((branchPin.lat * Math.PI) / 180)));
        bounds.push([branchPin.lat - dLat, branchPin.lng - dLng], [branchPin.lat + dLat, branchPin.lng + dLng]);
      }
      if (shape) {
        shape.bindTooltip(`${zone.name}${zone.isActive ? "" : " · OFF"}`, { permanent: true, direction: "center", className: "zone-map-label" });
        shape.on("click", () => selectRef.current(zone.id));
        shape.addTo(layer);
      }
    });
    if (branchPin) {
      L.circleMarker([branchPin.lat, branchPin.lng], {
        radius: 7, color: "#145A46", fillColor: "#145A46", fillOpacity: 1,
      }).bindTooltip(branchName ?? "Branch", { permanent: false }).addTo(layer);
      bounds.push([branchPin.lat, branchPin.lng]);
    }
    if (testPin) {
      L.marker([testPin.lat, testPin.lng]).bindTooltip("Test place").addTo(layer);
      bounds.push([testPin.lat, testPin.lng]);
    }
    const sig = JSON.stringify([zones.map((z) => [z.id, z.polygon, z.radiusKm]), branchPin]);
    if (bounds.length > 1 && fitSigRef.current !== sig) {
      fitSigRef.current = sig;
      map.fitBounds(L.latLngBounds(bounds).pad(0.12));
    }
  };
  // Redraw shapes when data/selection/test pin changes (map persists).
  useEffect(() => { try { draw(); } catch { /* map torn down mid-draw (unmount/jsdom) */ } });
  useEffect(() => () => { try { stateRef.current?.map.remove(); } catch { /* already gone */ } stateRef.current = null; }, []);

  return (
    <div ref={containerRef} role="application" aria-label="Delivery areas map. Tap to test a place."
      className="h-64 w-full overflow-hidden rounded-card border border-line lg:h-80" />
  );
}


function ZoneEditor({
  branchId,
  zone,
  maxPolygonPoints,
  maxZoneRadiusMeters,
  branchLatitude,
  branchLongitude,
  hasPin,
  otherZones,
  onClose,
  onSaved,
}: {
  branchId: string;
  zone: DeliveryZone | null;
  maxPolygonPoints: number;
  maxZoneRadiusMeters: number;
  branchLatitude: number | null;
  branchLongitude: number | null;
  hasPin: boolean;
  otherZones: DeliveryZone[];
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const [name, setName] = useState(zone?.name ?? (otherZones.length === 0 ? "Delivery area" : ""));
  // D4e radius-first: a new area starts as a circle around the
  // branch pin; drawing an exact shape is the advanced choice.
  const [shape, setShape] = useState<DeliveryZoneShape>(zone?.shapeType ?? "circle");
  const [polygon, setPolygon] = useState<LatLngPair[] | null>(zone?.polygon ?? null);
  const [radiusKm, setRadiusKm] = useState<number | null>(zone?.radiusKm ?? null);
  const [isActive, setIsActive] = useState(zone?.isActive ?? true);
  const [mapOpen, setMapOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const grandfathered = zone?.polygon?.length ?? 0;
  // Circle cap: the platform cap from the zones API, grandfathered to
  // the stored radius when editing an over-cap circle (keep/shrink
  // allowed, grow past the stored size blocked). The 100 km fallback
  // matches the backend default if an older backend omits the field.
  const storedRadiusMeters = zone?.radiusKm != null ? zone.radiusKm * 1000 : null;
  const effectiveMaxRadiusMeters = Math.max(
    maxZoneRadiusMeters ?? 100_000,
    storedRadiusMeters ?? 0,
  );

  const save = async () => {
    if (!name.trim()) {
      setErr("Give this delivery area a short name, like “City centre”.");
      return;
    }
    if (shape === "polygon") {
      const problem = polygonProblem(polygon, maxPolygonPoints, grandfathered);
      if (problem) {
        setErr(problem);
        return;
      }
    } else {
      if (radiusKm == null || radiusKm <= 0) {
        setErr("Write how far you deliver, in kilometres — for example 5.");
        return;
      }
      if (radiusKm * 1000 > effectiveMaxRadiusMeters) {
        setErr(
          storedRadiusMeters != null && storedRadiusMeters >= effectiveMaxRadiusMeters
            ? `That circle cannot grow past the ${zone?.radiusKm} km you already saved. You can keep that size or make it smaller.`
            : `That circle is too wide — at most ${effectiveMaxRadiusMeters / 1000} km.`,
        );
        return;
      }
      if (!hasPin) {
        setErr("Put the pin on your branch on the map first — a circle area is measured from the branch place.");
        return;
      }
    }
    setBusy(true);
    setErr(null);
    try {
      const body = {
        name: name.trim(),
        shapeType: shape,
        polygon: shape === "polygon" ? serializePolygon(polygon) : null,
        // 2dp floor, matching the backend radiusKm precision: a typed
        // 1.234 km saves as 1.23 km, never rounded up.
        radiusKm:
          shape === "circle" && radiusKm != null
            ? Math.floor(radiusKm * 100 + 1e-6) / 100
            : null,
        isActive,
        expectedConcurrencyStamp: zone?.concurrencyStamp ?? null,
      };
      if (zone) await deliveryApi.updateZone(branchId, zone.id, body);
      else await deliveryApi.createZone(branchId, body);
      await onSaved(zone ? `“${name.trim()}” saved.` : `“${name.trim()}” added.`);
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const shapeProblem =
    shape === "polygon"
      ? polygonProblem(polygon, maxPolygonPoints, grandfathered)
      : radiusKm == null || radiusKm <= 0
        ? "Choose how far you deliver, in kilometres."
        : !hasPin
          ? "Put the pin on your branch first — a circle is measured from the branch place."
          : radiusKm * 1000 > effectiveMaxRadiusMeters
            ? `That circle is too wide — at most ${effectiveMaxRadiusMeters / 1000} km.`
            : null;
  const canSave = !!name.trim() && !shapeProblem && !busy;

  return (
    <Dialog
      open
      onClose={onClose}
      title={zone ? "Edit area" : "Add area"}
      size="lg"
      mobileSheet
      footer={
        <div className="flex flex-wrap gap-2">
          <Button disabled={!canSave} onClick={() => void save()}>
            {busy ? "Please wait…" : zone ? "Save area" : "Add area"}
          </Button>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
        </div>
      }
    >
      {err ? (
        <div className="mb-3">
          <ErrorState message={err} />
        </div>
      ) : null}
      <Field label="Area name" htmlFor="zoneName" helper="Example: City centre, DHA, Near the university.">
        <Input
          id="zoneName"
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
          disabled={busy}
          placeholder="City centre"
        />
      </Field>
      <div className="mb-3 grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Delivery area kind">
        <button
          type="button"
          role="radio"
          aria-checked={shape === "circle"}
          disabled={busy}
          onClick={() => setShape("circle")}
          className={`min-h-touch rounded-card border-2 p-3 text-start disabled:opacity-60 lg:min-h-10 ${shape === "circle" ? "border-brand bg-brand-soft/50" : "border-line bg-surface"}`}
        >
          <span className="flex items-center gap-2 font-semibold text-ink">
            <Circle className="h-5 w-5 text-brand" aria-hidden /> Circle around branch
          </span>
          <span className="mt-0.5 block text-sm text-muted">Easiest. Choose distance in km.</span>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={shape === "polygon"}
          disabled={busy}
          onClick={() => setShape("polygon")}
          className={`min-h-touch rounded-card border-2 p-3 text-start disabled:opacity-60 lg:min-h-10 ${shape === "polygon" ? "border-brand bg-brand-soft/50" : "border-line bg-surface"}`}
        >
          <span className="flex items-center gap-2 font-semibold text-ink">
            <Pentagon className="h-5 w-5 text-brand" aria-hidden /> Draw exact area
          </span>
          <span className="mt-0.5 block text-sm text-muted">Tap corners. Good for roads and rivers.</span>
        </button>
      </div>
      {shape === "circle" ? (
        <Field label="How far you deliver (km)" htmlFor="zoneRadius" helper="Measured from your branch pin, straight line on the map — not by road.">
          <span className="flex items-center gap-3">
            <input
              type="range" min={0.5} max={Math.min(30, effectiveMaxRadiusMeters / 1000)} step={0.5}
              aria-label="Delivery distance in kilometres"
              value={radiusKm ?? 3}
              onChange={(e) => setRadiusKm(Number(e.target.value))}
              disabled={busy || !hasPin}
              className="min-h-touch flex-1 accent-[#145A46] lg:min-h-button"
            />
            <Input
              id="zoneRadius"
              type="number"
              inputMode="decimal"
              min={0.01}
              step="0.01"
              value={radiusKm == null ? "" : String(radiusKm)}
              onChange={(e) => setRadiusKm(e.target.value === "" ? null : Number(e.target.value))}
              disabled={busy}
              className="w-24"
            />
            <span className="text-sm font-medium text-muted">km</span>
          </span>
        </Field>
      ) : null}
      {!hasPin ? (
        <p className="mb-2 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          Put the pin on your branch first — open Address &amp; place for this branch. A circle area is measured from that pin, so it cannot be saved without one.
        </p>
      ) : null}
      <SectionCard variant="stat" className="mb-0">
        <p className="text-sm text-muted" role="status">
          {shape === "polygon"
            ? isValidPolygon(polygon, maxPolygonPoints, grandfathered)
              ? `Your area has ${polygon?.length ?? 0} corners. Open the map to drag corners or tap a line to add one.`
              : polygon && polygon.length >= 3
                ? "Lines cross each other. Move a corner so the line does not cross, then save."
                : "No drawn area yet — open the map and tap corners around where you deliver. Undo corner, Clear and Done are on the map."
            : radiusKm != null && radiusKm > 0
              ? `Circle of ${radiusKm} km around your branch pin. Open the map to change its size.`
              : "Open the map to set how far around your branch you deliver."}
        </p>
        <Button
          variant="outline"
          className="mt-2"
          disabled={busy || (shape === "circle" && !hasPin)}
          onClick={() => setMapOpen(true)}
        >
          <MapIcon className="h-4 w-4" aria-hidden />
          {shape === "polygon"
            ? polygon && polygon.length >= 3
              ? "Edit drawn area on map"
              : "Draw area on map"
            : "Edit circle on map"}
        </Button>
      </SectionCard>
      {mapOpen ? (
        <Suspense fallback={null}>
          <MapEditorDialog
            open
            mode={
              shape === "polygon"
                ? zone
                  ? "polygon-zone-edit"
                  : "polygon-zone-create"
                : zone
                  ? "circle-zone-edit"
                  : "circle-zone-create"
            }
            title={
              shape === "polygon"
                ? zone
                  ? "Edit the drawn delivery area"
                  : "Draw the delivery area"
                : "Delivery circle around your branch"
            }
            initial={{
              polygon,
              center: hasPin
                ? { lat: branchLatitude as number, lng: branchLongitude as number }
                : null,
              radiusMeters: radiusKm != null ? radiusKm * 1000 : null,
            }}
            centerFixed={
              shape === "circle" && hasPin
                ? { lat: branchLatitude as number, lng: branchLongitude as number }
                : null
            }
            saveLabel={shape === "circle" ? "Use this circle" : "Use this area"}
            defaultRadiusMeters={3000}
            maxRadiusMeters={effectiveMaxRadiusMeters}
            grandfatheredRadiusMeters={storedRadiusMeters ?? undefined}
            maxPolygonPoints={maxPolygonPoints}
            grandfatheredPoints={grandfathered}
            referenceItems={[
              ...(hasPin
                ? [
                    {
                      id: "branch",
                      kind: "branch" as const,
                      name: "This branch",
                      point: {
                        lat: branchLatitude as number,
                        lng: branchLongitude as number,
                      },
                    },
                  ]
                : []),
              ...otherZones
                .filter((z) => z.isActive)
                .map((z) => ({
                  id: z.id,
                  kind: "zone" as const,
                  name: z.name,
                  polygon: z.polygon,
                  center: hasPin
                    ? { lat: branchLatitude as number, lng: branchLongitude as number }
                    : null,
                  radiusMeters: z.radiusKm != null ? z.radiusKm * 1000 : null,
                  isActive: z.isActive,
                })),
            ]}
            onClose={() => setMapOpen(false)}
            onSave={(result) => {
              // Geometry returns to this form; the zone itself is
              // still saved by the existing API call below.
              if (result.kind === "polygon") setPolygon(result.polygon);
              else if (result.kind === "circle") setRadiusKm(result.radiusKm);
            }}
          />
        </Suspense>
      ) : null}
      {shape === "polygon" ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={busy || !polygon || polygon.length === 0}
            onClick={() => setPolygon(null)}
          >
            <RotateCcw className="h-4 w-4" aria-hidden /> Clear and draw again
          </Button>
          <span className="text-sm text-muted">
            {(polygon?.length ?? 0) >= maxPolygonPoints
              ? `Corner limit reached (${maxPolygonPoints}). Move or remove a corner instead of adding more.`
              : isValidPolygon(polygon, maxPolygonPoints, grandfathered)
                ? ""
                : "Save stays off until the shape is right."}
          </span>
        </div>
      ) : null}
      <div className="mt-4">
        <Switch checked={isActive} disabled={busy} onChange={setIsActive} label="Area is on — customers here can order delivery" layout="label-track-word" wordAfter={isActive ? "On" : "Off"} />
      </div>
    </Dialog>
  );
}
