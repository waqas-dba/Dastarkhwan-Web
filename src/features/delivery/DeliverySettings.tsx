import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleDot, RotateCcw, Shapes } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { SkeletonPage, Switch } from "@/components/ui/misc";
import { Field, ErrorState, SuccessNote, problemMessage } from "@/components/shared";
import { isValidPolygon, type LatLngPair } from "@/components/shared/polygon";
import { qk } from "@/lib/api/queryKeys";
import { storeApi } from "@/features/store-admin/api";
import { usePlanEntitlements } from "@/features/store-admin/planEntitlements";
import { deliveryApi, type DeliveryAreaType } from "./api";
import { deliverySettingsBody, deliverySettingsProblem } from "./model";

const MapPicker = lazy(() =>
  import("@/components/shared/MapPicker").then((m) => ({ default: m.MapPicker })),
);

/**
 * Delivery settings for one branch (store.manage): on/off, fee, and the
 * delivery area — a distance circle around the branch pin, or a drawn
 * shape. This is the ONLY place these are set now; the branch pages
 * link here. One Save, plain words, same rules as the old editor.
 */
export function DeliverySettings({ initialBranchId }: { initialBranchId?: string }) {
  const branches = useQuery({ queryKey: qk.branches, queryFn: storeApi.listBranches });
  const [branchId, setBranchId] = useState(initialBranchId ?? "");
  const items = branches.data?.items ?? [];
  const selectedId = items.some((b) => b.id === branchId) ? branchId : (items[0]?.id ?? "");

  if (branches.isLoading) return <SkeletonPage />;
  if (branches.isError)
    return (
      <ErrorState message={problemMessage(branches.error)} onRetry={() => void branches.refetch()} />
    );
  if (items.length === 0)
    return (
      <p className="rounded-card border border-line bg-surface p-4 text-base text-ink">
        Add a branch first, then set up delivery for it here.{" "}
        <Link className="font-semibold text-brand" to="/app/store/branches">
          Go to branches
        </Link>
      </p>
    );

  return (
    <div>
      <Field label="Branch" htmlFor="deliveryBranch">
        <Select id="deliveryBranch" value={selectedId} onChange={(e) => setBranchId(e.target.value)}>
          {items.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
      </Field>
      {/* Keyed by branch so switching branches never carries one
          branch's half-edited form into another. */}
      <BranchDeliverySettings key={selectedId} branchId={selectedId} />
    </div>
  );
}

function BranchDeliverySettings({ branchId }: { branchId: string }) {
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: qk.deliverySettings(branchId),
    queryFn: () => deliveryApi.getSettings(branchId),
  });
  const plan = usePlanEntitlements();
  const [enabled, setEnabled] = useState(false);
  const [fee, setFee] = useState("0");
  const [areaType, setAreaType] = useState<DeliveryAreaType>("radius");
  const [area, setArea] = useState<{
    latitude: number | null;
    longitude: number | null;
    radiusKm: number | null;
  }>({ latitude: null, longitude: null, radiusKm: null });
  const [polygon, setPolygon] = useState<LatLngPair[] | null>(null);
  const [mapKey, setMapKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const saved = settings.data;
  // Initialize the form ONCE per branch (this component is keyed by
  // branchId). A background refetch — window focus, or the invalidate
  // after Save — returns a new object and must never wipe half-edited
  // values; after the user's own save the form already shows what was
  // saved, so re-initializing from the refetch would only lose edits
  // made since.
  const initializedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!saved || initializedFor.current === branchId) return;
    initializedFor.current = branchId;
    setEnabled(saved.enabled);
    setFee(String(saved.deliveryFeeAmount ?? 0));
    setAreaType(saved.deliveryAreaType === "polygon" ? "polygon" : "radius");
    setArea({
      latitude: saved.branchLatitude ?? null,
      longitude: saved.branchLongitude ?? null,
      radiusKm: saved.deliveryRadiusKm ?? null,
    });
    setPolygon(saved.deliveryPolygon ?? null);
  }, [saved, branchId]);

  if (settings.isLoading) return <SkeletonPage />;
  if (settings.isError || !saved)
    return (
      <ErrorState
        message={`Delivery settings could not be loaded, so they are not shown for editing. ${problemMessage(settings.error)}`}
        onRetry={() => void settings.refetch()}
      />
    );

  // A plan without delivery cannot turn it ON (the save would be
  // refused); turning OFF is always allowed, so never disable an on switch.
  const notInPlan = plan.known && !plan.has("ordering.delivery");
  const polygonReady = isValidPolygon(polygon);
  const hasPin = area.latitude != null && area.longitude != null;
  const pinMoved =
    area.latitude !== (saved.branchLatitude ?? null) ||
    area.longitude !== (saved.branchLongitude ?? null);
  const areaSet = areaType === "polygon" ? polygonReady : area.radiusKm != null && area.radiusKm > 0;

  const save = async () => {
    const form = {
      enabled,
      fee,
      areaType,
      radiusKm: area.radiusKm,
      polygon,
      hasBranchPin: hasPin,
    };
    const problem = deliverySettingsProblem(form);
    if (problem) {
      setErr(problem);
      setMsg(null);
      return;
    }
    setBusy(true);
    setErr(null);
    setMsg(null);
    // Two saves, not one transaction: the moved branch pin first, then
    // the delivery settings. If the second fails, say plainly that the
    // pin WAS saved — never imply nothing was.
    let pinSaved = false;
    try {
      // The map pin is the branch's place: if it was moved here, save it
      // too (the delivery distance is measured from it).
      if (pinMoved) {
        await storeApi.updateLocation(branchId, area.latitude, area.longitude);
        pinSaved = true;
      }
      await deliveryApi.updateSettings(branchId, deliverySettingsBody(form, saved));
      setMsg("Delivery settings saved.");
      await queryClient.invalidateQueries({ queryKey: qk.deliverySettings(branchId) });
      await queryClient.invalidateQueries({ queryKey: qk.branches });
      await queryClient.invalidateQueries({ queryKey: qk.branch(branchId) });
    } catch (e) {
      setErr(
        pinSaved
          ? `Your branch pin on the map was saved, but the delivery settings were not: ${problemMessage(e)} Check the settings above and press Save again.`
          : problemMessage(e),
      );
      if (pinSaved) {
        // Keep the saved pin as the new baseline so a retry does not
        // re-save it and "moved" is judged against the truth.
        await queryClient.invalidateQueries({ queryKey: qk.deliverySettings(branchId) });
        await queryClient.invalidateQueries({ queryKey: qk.branch(branchId) });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-card border border-line bg-surface p-4" aria-label="Delivery settings">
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

      <Switch
        checked={enabled}
        disabled={busy || (notInPlan && !enabled)}
        onChange={setEnabled}
        label="Delivery — you deliver to the customer"
      />
      {notInPlan ? (
        <p className="-mt-1 mb-2 text-sm text-muted">
          Delivery is not in your plan — it cannot be turned on.{" "}
          <Link className="font-semibold text-brand" to="/app/subscription">
            See plans
          </Link>
        </p>
      ) : null}

      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <Field label="Delivery fee (Rs)" htmlFor="deliveryFee" helper="Charged on every delivery order.">
          <Input
            id="deliveryFee"
            type="number"
            inputMode="decimal"
            min={0}
            step="0.01"
            value={fee}
            onChange={(e) => setFee(e.target.value)}
            disabled={busy}
          />
        </Field>
        {areaType === "radius" ? (
          <Field
            label="How far you deliver (km)"
            htmlFor="deliveryRadius"
            optional
            helper="Needed before the branch can open with delivery on. Orders farther than this are refused."
          >
            <Input
              id="deliveryRadius"
              type="number"
              inputMode="decimal"
              min={0.1}
              step="0.5"
              value={area.radiusKm == null ? "" : String(area.radiusKm)}
              onChange={(e) =>
                setArea((a) => ({ ...a, radiusKm: e.target.value === "" ? null : Number(e.target.value) }))
              }
              disabled={busy}
            />
          </Field>
        ) : null}
      </div>

      <h3 className="mb-2 mt-4 text-base font-semibold">Your delivery area</h3>
      <p className="mb-3 text-sm text-muted">
        {areaType === "polygon"
          ? "Delivery orders are accepted only when the customer's place is inside your drawn area."
          : area.radiusKm != null && area.radiusKm > 0
            ? `Delivery orders are accepted only within ${area.radiusKm} km of your branch pin.`
            : "No delivery area is set yet — set a distance or draw your area. The branch cannot open with delivery on until one is set."}
      </p>
      {areaSet ? (
        <p className="mb-3 rounded-control bg-brand-soft/60 px-3 py-2 text-sm font-medium text-ink" role="note">
          Because a delivery area is set, customers ordering delivery must add a location pin at
          checkout so the shop can check they are inside your delivery area. Their written address
          is always required too.
        </p>
      ) : null}
      <div className="mb-3 grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Delivery area kind">
        <button
          type="button"
          role="radio"
          aria-checked={areaType === "radius"}
          disabled={busy}
          onClick={() => setAreaType("radius")}
          className={`min-h-touch sm:min-h-[38px] rounded-card border-2 p-3 text-start disabled:opacity-60 ${areaType === "radius" ? "border-brand bg-brand-soft/50" : "border-line bg-surface"}`}
        >
          <span className="flex items-center gap-2 font-semibold text-ink">
            <CircleDot className="h-5 w-5 text-brand" aria-hidden /> Deliver within a distance
          </span>
          <span className="mt-0.5 block text-sm text-muted">
            A circle around your shop — for example, 5 km in every direction.
          </span>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={areaType === "polygon"}
          disabled={busy}
          onClick={() => setAreaType("polygon")}
          className={`min-h-touch sm:min-h-[38px] rounded-card border-2 p-3 text-start disabled:opacity-60 ${areaType === "polygon" ? "border-brand bg-brand-soft/50" : "border-line bg-surface"}`}
        >
          <span className="flex items-center gap-2 font-semibold text-ink">
            <Shapes className="h-5 w-5 text-brand" aria-hidden /> Draw my delivery area
          </span>
          <span className="mt-0.5 block text-sm text-muted">
            Draw the exact shape of the area you deliver to on the map.
          </span>
        </button>
      </div>

      {!hasPin ? (
        <p className="mb-2 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          No pin for this branch yet — tap the map where your branch is. Delivery distance is
          measured from the pin.
        </p>
      ) : null}
      {areaType === "radius" ? (
        <Suspense fallback={<p className="text-muted">Loading map…</p>}>
          <MapPicker key={`radius-${mapKey}`} value={area} onChange={setArea} areaMode="radius" />
        </Suspense>
      ) : (
        <>
          <p className="mb-2 rounded-control bg-brand-soft/60 px-3 py-2 text-sm font-medium text-ink">
            Only order addresses inside your drawn area will be accepted.
          </p>
          <Suspense fallback={<p className="text-muted">Loading map…</p>}>
            <MapPicker
              key={`polygon-${mapKey}`}
              value={area}
              onChange={setArea}
              areaMode="polygon"
              polygon={polygon}
              onPolygonChange={setPolygon}
            />
          </Suspense>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              disabled={busy || !polygon || polygon.length === 0}
              onClick={() => {
                setPolygon(null);
                setMapKey((k) => k + 1);
              }}
            >
              <RotateCcw className="h-4 w-4" aria-hidden /> Start again
            </Button>
            {!polygonReady ? (
              <span className="text-sm text-muted">
                Draw your area on the map first — tap the shape tool, tap points around your area,
                then tap the first point again to finish.
              </span>
            ) : (
              <span className="text-sm text-muted">
                Your area has {polygon?.length ?? 0} corners. You can drag its corners to fix it.
              </span>
            )}
          </div>
        </>
      )}

      {areaType === "radius" && area.radiusKm != null && area.radiusKm > 0 && !hasPin ? (
        <p className="mt-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          You set a delivery distance but there is no pin for this branch yet — delivery orders
          cannot be checked against the distance. Put the pin on your branch on the map above, then
          save.
        </p>
      ) : null}
      {enabled && !areaSet ? (
        <p className="mt-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          Delivery is on but no delivery area is set — the branch cannot open until you set a
          distance or draw your area.
        </p>
      ) : null}

      <Button className="mt-4 w-full sm:w-auto" size="lg" disabled={busy} onClick={() => void save()}>
        {busy ? "Please wait…" : "Save delivery settings"}
      </Button>
    </section>
  );
}
