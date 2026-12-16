import { lazy, Suspense, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleDot, Pencil, Plus, RotateCcw, Shapes, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/misc";
import { ConfirmDialog, ErrorState, Field, SuccessNote, problemMessage } from "@/components/shared";
import { isValidPolygon, polygonProblem, serializePolygon, type LatLngPair } from "@/components/shared/polygon";
import { qk } from "@/lib/api/queryKeys";
import {
  deliveryApi,
  type DeliveryZone,
  type DeliveryZoneAllowance,
  type DeliveryZoneShape,
} from "./api";

const MapPicker = lazy(() =>
  import("@/components/shared/MapPicker").then((m) => ({ default: m.MapPicker })),
);

/** Plain allowance words: "2 of 3 delivery areas used", unlimited, or
 *  the honest over-limit state after a plan downgrade. */
export function allowanceText(allowance: DeliveryZoneAllowance): string {
  if (allowance.unlimited) return `${allowance.used} delivery area(s) — your plan has no limit.`;
  if (!allowance.configured)
    return "Your plan does not include delivery areas yet — areas already saved keep working.";
  if (allowance.overLimit)
    return `${allowance.used} of ${allowance.limit} delivery areas used — over your plan limit. Saved areas keep working; delete one or upgrade to add more.`;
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
}: {
  branchId: string;
  branchLatitude: number | null;
  branchLongitude: number | null;
}) {
  const queryClient = useQueryClient();
  const zonesQuery = useQuery({
    queryKey: qk.deliveryZones(branchId),
    queryFn: () => deliveryApi.listZones(branchId),
  });
  const [editing, setEditing] = useState<DeliveryZone | "new" | null>(null);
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
  const { zones, allowance, maxPolygonPoints } = zonesQuery.data;
  const addAllowed = canAddZone(allowance);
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
      <h3 className="mb-1 text-base font-semibold">Your delivery areas</h3>
      <p className="mb-2 text-sm text-muted">
        Customers can order delivery when their place is inside any area that is on.{" "}
        {allowanceText(allowance)}
      </p>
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
          No delivery area yet — add one so customers know where you deliver. The branch cannot
          open with delivery on until an area is on.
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
                disabled={busy}
                onChange={(v) => void toggle(zone, v)}
                label={zone.isActive ? "On" : "Off"}
              />
              <Button variant="outline" size="sm" disabled={busy} onClick={() => setEditing(zone)}>
                <Pencil className="h-4 w-4" aria-hidden /> Edit
              </Button>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => setDeleting(zone)}>
                <Trash2 className="h-4 w-4" aria-hidden /> Delete
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Button disabled={busy || !addAllowed} onClick={() => setEditing("new")}>
        <Plus className="h-4 w-4" aria-hidden /> Add delivery area
      </Button>
      {!addAllowed ? (
        <p className="mt-2 text-sm text-muted">
          {allowance.configured
            ? "You have used all the delivery areas in your plan. Delete an area or upgrade your plan to add more."
            : "Your plan does not include delivery areas yet. Upgrade your plan to add one — areas already saved keep working."}
        </p>
      ) : null}

      {editing ? (
        <ZoneEditor
          branchId={branchId}
          zone={editing === "new" ? null : editing}
          maxPolygonPoints={maxPolygonPoints}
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
        open={deleting !== null}
        title="Delete this delivery area?"
        body={
          deleting
            ? `“${deleting.name}” will be deleted. Customers there will no longer be able to order delivery unless another area covers them. Old orders keep the area name they were placed with.`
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
  branchLatitude: number | null;
  branchLongitude: number | null;
  hasPin: boolean;
  otherZones: DeliveryZone[];
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const [name, setName] = useState(zone?.name ?? "");
  const [shape, setShape] = useState<DeliveryZoneShape>(zone?.shapeType ?? "polygon");
  const [polygon, setPolygon] = useState<LatLngPair[] | null>(zone?.polygon ?? null);
  const [radiusKm, setRadiusKm] = useState<number | null>(zone?.radiusKm ?? null);
  const [isActive, setIsActive] = useState(zone?.isActive ?? true);
  const [mapKey, setMapKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const grandfathered = zone?.polygon?.length ?? 0;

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
        radiusKm: shape === "circle" ? radiusKm : null,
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
          aria-checked={shape === "polygon"}
          disabled={busy}
          onClick={() => setShape("polygon")}
          className={`min-h-touch rounded-card border-2 p-3 text-start disabled:opacity-60 sm:min-h-10 ${shape === "polygon" ? "border-brand bg-brand-soft/50" : "border-line bg-surface"}`}
        >
          <span className="flex items-center gap-2 font-semibold text-ink">
            <Shapes className="h-5 w-5 text-brand" aria-hidden /> Draw the area
          </span>
          <span className="mt-0.5 block text-sm text-muted">Draw the exact shape on the map.</span>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={shape === "circle"}
          disabled={busy}
          onClick={() => setShape("circle")}
          className={`min-h-touch rounded-card border-2 p-3 text-start disabled:opacity-60 sm:min-h-10 ${shape === "circle" ? "border-brand bg-brand-soft/50" : "border-line bg-surface"}`}
        >
          <span className="flex items-center gap-2 font-semibold text-ink">
            <CircleDot className="h-5 w-5 text-brand" aria-hidden /> Distance from branch
          </span>
          <span className="mt-0.5 block text-sm text-muted">A circle around your shop — for example, 5 km.</span>
        </button>
      </div>
      {shape === "circle" ? (
        <Field label="How far you deliver (km)" htmlFor="zoneRadius" helper="Measured from your branch pin.">
          <Input
            id="zoneRadius"
            type="number"
            inputMode="decimal"
            min={0.1}
            step="0.5"
            value={radiusKm == null ? "" : String(radiusKm)}
            onChange={(e) => setRadiusKm(e.target.value === "" ? null : Number(e.target.value))}
            disabled={busy}
          />
        </Field>
      ) : null}
      {!hasPin ? (
        <p className="mb-2 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          No pin for this branch yet — set the branch place first (Address &amp; place), then come
          back. The pin shows where your shop is; it is not part of the delivery area.
        </p>
      ) : null}
      <Suspense fallback={<p className="text-muted">Loading map…</p>}>
        <MapPicker
          key={`${shape}-${mapKey}`}
          value={{ latitude: branchLatitude, longitude: branchLongitude, radiusKm: shape === "circle" ? radiusKm : null }}
          onChange={() => undefined}
          areaMode={shape === "polygon" ? "polygon" : "radius"}
          polygon={polygon}
          onPolygonChange={setPolygon}
          fixedPin
          center={hasPin ? { latitude: branchLatitude as number, longitude: branchLongitude as number } : null}
          overlayZones={otherZones
            .filter((z) => z.isActive)
            .map((z) => ({ polygon: z.polygon, radiusKm: z.radiusKm }))}
          hint="The pin is your branch. It does not move here."
        />
      </Suspense>
      {shape === "polygon" ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={busy || !polygon || polygon.length === 0}
            onClick={() => {
              setPolygon(null);
              setMapKey((k) => k + 1);
            }}
          >
            <RotateCcw className="h-4 w-4" aria-hidden /> Clear and draw again
          </Button>
          <span className="text-sm text-muted">
            {isValidPolygon(polygon, maxPolygonPoints, grandfathered)
              ? `Your area has ${polygon?.length ?? 0} corners. You can drag its corners to fix it.`
              : "Tap the shape tool, tap points around your area, then tap the first point again to finish."}
          </span>
        </div>
      ) : null}
      <div className="mt-4">
        <Switch checked={isActive} disabled={busy} onChange={setIsActive} label="Area is on — customers here can order delivery" />
      </div>
    </Dialog>
  );
}
