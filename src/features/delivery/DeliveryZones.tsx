import { lazy, Suspense, useState } from "react";
import { Link } from "react-router-dom";
import { PERM } from "@/lib/permissions";
import { usePermissions } from "@/lib/auth/useSession";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleDot, Map as MapIcon, Pencil, Plus, RotateCcw, Shapes, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/misc";
import { ConfirmDialog, ErrorState, Field, SuccessNote, problemMessage } from "@/components/shared";
import { isValidPolygon, polygonProblem, serializePolygon, type LatLngPair } from "@/components/shared/polygon";
import { qk } from "@/lib/api/queryKeys";
import { storeApi } from "@/features/store-admin/api";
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
  branchLatitude,
  branchLongitude,
  readOnly = false,
}: {
  branchId: string;
  branchLatitude: number | null;
  branchLongitude: number | null;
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
  // Shop pin for the combined overview: the store DTO is already
  // cached app-wide under qk.store, so this is normally free. It is
  // context only — a failure never blocks the areas list or map.
  const storeQuery = useQuery({
    queryKey: qk.store,
    queryFn: storeApi.getStore,
    retry: false,
  });
  const [editing, setEditing] = useState<DeliveryZone | "new" | null>(null);
  const [viewingMap, setViewingMap] = useState(false);
  const [showUpgrade, setShowUpgrade] = useState(false);
  const [deleting, setDeleting] = useState<DeliveryZone | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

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

  return (
    <div className="mt-5">
      <h3 className="mb-1 text-base font-semibold">
        {oneAreaPlan ? "Your delivery area" : "Your delivery areas"}
      </h3>
      <p className="mb-2 text-sm text-muted">
        {oneAreaPlan ? (
          <>
            Your plan includes 1 delivery area for this branch, with one flat delivery fee.
            A simple circle is the easy start — how far you deliver from your branch, measured
            in a straight line on the map, not by road. A drawn shape is fine too if you need
            exact edges. {allowanceText(allowance)}
          </>
        ) : (
          <>
            Customers can order inside any active area. Start with a simple circle — how far
            you deliver from your branch, measured in a straight line on the map, not by road.
            Drawn areas are the advanced way, for exact shapes. {allowanceText(allowance)}
          </>
        )}
      </p>
      {readOnly ? (
        <p className="mb-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          This branch is closed — delivery areas can no longer be changed.
        </p>
      ) : null}
      {msg ? (
        <div className="mb-3">
          <SuccessNote>{msg}</SuccessNote>
        </div>
      ) : null}
      {err ? (
        <div className="mb-3">
          <ErrorState message={err} />
        </div>
      ) : null}
      {zones.length === 0 ? (
        <p className="mb-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          Add your first delivery area — a circle around your branch is the easy start — and
          turn it on before opening the branch for delivery.
        </p>
      ) : (
        <ul className="mb-3 divide-y divide-line rounded-card border border-line">
          {zones.map((zone) => (
            <li key={zone.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-ink">{zone.name}</span>
                <span className="block text-sm text-muted">
                  {zone.shapeType === "polygon"
                    ? `Drawn area · ${zone.polygon?.length ?? 0} corners`
                    : `Within ${zone.radiusKm} km of the branch`}
                  {zone.isActive ? "" : " · Off"}
                </span>
              </span>
              <Switch
                checked={zone.isActive}
                disabled={busy || readOnly}
                onChange={(v) => void toggle(zone, v)}
                label={zone.isActive ? "On" : "Off"}
              />
              {!readOnly ? (
                <>
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => setEditing(zone)}>
                    <Pencil className="h-4 w-4" aria-hidden /> Edit
                  </Button>
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() => setDeleting(zone)}>
                    <Trash2 className="h-4 w-4" aria-hidden /> Delete
                  </Button>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        {!readOnly && addAllowed ? (
          <Button disabled={busy} onClick={() => setEditing("new")}>
            <Plus className="h-4 w-4" aria-hidden /> Add delivery area
          </Button>
        ) : null}
        {!readOnly && !addAllowed && allowance.configured ? (
          <Button
            variant="outline"
            disabled={busy}
            aria-expanded={showUpgrade}
            onClick={() => setShowUpgrade((v) => !v)}
          >
            <Plus className="h-4 w-4" aria-hidden /> Add another area
          </Button>
        ) : null}
        <Button variant="outline" disabled={busy} onClick={() => setViewingMap(true)}>
          <MapIcon className="h-4 w-4" aria-hidden /> {oneAreaPlan ? "View area on map" : "View areas on map"}
        </Button>
      </div>
      {!readOnly && !addAllowed && (!allowance.configured || showUpgrade) ? (
        <p className="mt-2 text-sm font-medium text-warning" role="note">
          {allowance.configured
            ? allowance.limit === 1
              ? "You have used the 1 delivery area in your plan (1 of 1 used). Delete it, or choose a bigger plan for more areas."
              : `You have used all ${allowance.limit} delivery areas in your plan (${allowance.used} of ${allowance.limit} used). Delete an area, or choose a bigger plan for more areas.`
            : "Your plan does not include delivery areas yet, so a new area cannot be added — areas already saved keep working."}{" "}
          {canTenant(PERM.subscriptionView) ? (
            <Link className="font-semibold text-brand underline" to="/app/subscription">
              See plans
            </Link>
          ) : (
            "Ask the owner about the plan."
          )}
        </p>
      ) : null}
      {viewingMap ? (
        <Suspense fallback={null}>
          <MapEditorDialog
            open
            mode="view-only"
            title="Delivery areas on the map"
            referenceItems={[
              ...(storeQuery.data?.latitude != null && storeQuery.data?.longitude != null
                ? [
                    {
                      id: "store",
                      kind: "store" as const,
                      name: storeQuery.data.name,
                      detail: "Shop place",
                      point: {
                        lat: storeQuery.data.latitude,
                        lng: storeQuery.data.longitude,
                      },
                    },
                  ]
                : []),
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
              ...zones.map((zone) => ({
                id: zone.id,
                kind: "zone" as const,
                name: zone.name,
                detail:
                  zone.shapeType === "polygon"
                    ? `Drawn area · ${zone.polygon?.length ?? 0} corners${zone.isActive ? " · On" : " · Off"}`
                    : `Within ${zone.radiusKm} km of the branch${zone.isActive ? " · On" : " · Off"}`,
                polygon: zone.polygon,
                center: hasPin
                  ? { lat: branchLatitude as number, lng: branchLongitude as number }
                  : null,
                radiusMeters: zone.radiusKm != null ? zone.radiusKm * 1000 : null,
                isActive: zone.isActive,
              })),
            ]}
            onClose={() => setViewingMap(false)}
            onEditItem={readOnly ? undefined : (item) => {
              const zone = zones.find((z) => z.id === item.id);
              if (!zone) return;
              setViewingMap(false);
              setEditing(zone);
            }}
          />
        </Suspense>
      ) : null}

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

  return (
    <Dialog
      open
      onClose={onClose}
      title={zone ? "Edit delivery area" : "Add delivery area"}
      size="lg"
      footer={
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy} onClick={() => void save()}>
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
          className={`min-h-touch rounded-card border-2 p-3 text-start disabled:opacity-60 sm:min-h-10 ${shape === "circle" ? "border-brand bg-brand-soft/50" : "border-line bg-surface"}`}
        >
          <span className="flex items-center gap-2 font-semibold text-ink">
            <CircleDot className="h-5 w-5 text-brand" aria-hidden /> Distance from branch (easy start)
          </span>
          <span className="mt-0.5 block text-sm text-muted">A circle around your shop — for example, 5 km.</span>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={shape === "polygon"}
          disabled={busy}
          onClick={() => setShape("polygon")}
          className={`min-h-touch rounded-card border-2 p-3 text-start disabled:opacity-60 sm:min-h-10 ${shape === "polygon" ? "border-brand bg-brand-soft/50" : "border-line bg-surface"}`}
        >
          <span className="flex items-center gap-2 font-semibold text-ink">
            <Shapes className="h-5 w-5 text-brand" aria-hidden /> Draw the area (advanced)
          </span>
          <span className="mt-0.5 block text-sm text-muted">Draw the exact shape on the map.</span>
        </button>
      </div>
      {shape === "circle" ? (
        <Field label="How far you deliver (km)" htmlFor="zoneRadius" helper="Measured from your branch pin.">
          <Input
            id="zoneRadius"
            type="number"
            inputMode="decimal"
            min={0.01}
            step="0.01"
            value={radiusKm == null ? "" : String(radiusKm)}
            onChange={(e) => setRadiusKm(e.target.value === "" ? null : Number(e.target.value))}
            disabled={busy}
          />
        </Field>
      ) : null}
      {!hasPin ? (
        <p className="mb-2 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          Put the pin on your branch first — open Address &amp; place for this branch. A circle area is measured from that pin, so it cannot be saved without one.
        </p>
      ) : null}
      <div className="rounded-card border border-line bg-surface p-3">
        <p className="text-sm text-muted" role="status">
          {shape === "polygon"
            ? isValidPolygon(polygon, maxPolygonPoints, grandfathered)
              ? `Your area has ${polygon?.length ?? 0} corners. Open the map to fix its shape.`
              : "No drawn area yet — open the map and draw around where you deliver."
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
      </div>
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
            {isValidPolygon(polygon, maxPolygonPoints, grandfathered)
              ? ""
              : "Open the map and tap points around your area."}
          </span>
        </div>
      ) : null}
      <div className="mt-4">
        <Switch checked={isActive} disabled={busy} onChange={setIsActive} label="Area is on — customers here can order delivery" />
      </div>
    </Dialog>
  );
}
