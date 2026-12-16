import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleDot, RotateCcw, Shapes, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/misc";
import { ConfirmDialog, ErrorState, Field, SuccessNote, problemMessage } from "@/components/shared";
import { isValidPolygon, polygonProblem, serializePolygon, type LatLngPair } from "@/components/shared/polygon";
import { qk } from "@/lib/api/queryKeys";
import { storeApi } from "./api";

const MapPicker = lazy(() =>
  import("@/components/shared/MapPicker").then((m) => ({ default: m.MapPicker })),
);

/**
 * Shop/building boundary editor: ONE boundary for the whole shop — a
 * circle around the building or a drawn shape. It is separate from
 * delivery areas (where you deliver) and from the branch pin (where the
 * branch is); the pin is shown on the map for reference and does not
 * move here. Shown in branch setup/detail because that is where owners
 * set the place, labelled as a shop-level setting.
 */
export function BoundaryEditor({
  canManage,
  branchLatitude,
  branchLongitude,
}: {
  canManage: boolean;
  branchLatitude: number | null;
  branchLongitude: number | null;
}) {
  const queryClient = useQueryClient();
  const boundary = useQuery({ queryKey: qk.storeBoundary, queryFn: storeApi.getBoundary });
  const [shape, setShape] = useState<"circle" | "polygon">("circle");
  const [center, setCenter] = useState<{ latitude: number | null; longitude: number | null; radiusKm: number | null }>({
    latitude: branchLatitude,
    longitude: branchLongitude,
    radiusKm: null,
  });
  const [polygon, setPolygon] = useState<LatLngPair[] | null>(null);
  const [isActive, setIsActive] = useState(true);
  const [mapKey, setMapKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const initialized = useRef(false);

  const saved = boundary.data;
  useEffect(() => {
    if (boundary.isLoading || initialized.current) return;
    initialized.current = true;
    if (saved) {
      setShape(saved.shapeType);
      setCenter({
        latitude: saved.centerLatitude ?? branchLatitude,
        longitude: saved.centerLongitude ?? branchLongitude,
        radiusKm: saved.radiusKm,
      });
      setPolygon(saved.polygon);
      setIsActive(saved.isActive);
    }
  }, [boundary.isLoading, saved, branchLatitude, branchLongitude]);

  if (boundary.isLoading) return <p className="text-muted">Loading shop boundary…</p>;
  if (boundary.isError)
    return (
      <ErrorState
        message={`Shop boundary could not be loaded. ${problemMessage(boundary.error)}`}
        onRetry={() => void boundary.refetch()}
      />
    );

  const grandfathered = saved?.polygon?.length ?? 0;
  const save = async () => {
    if (shape === "polygon") {
      const problem = polygonProblem(polygon, 100, grandfathered);
      if (problem) {
        setErr(problem.replace("delivery area", "shop boundary"));
        return;
      }
    } else if (center.latitude == null || center.longitude == null) {
      setErr("Put the circle centre on the map first — tap where your building is.");
      return;
    } else if (center.radiusKm == null || center.radiusKm <= 0 || center.radiusKm > 50) {
      setErr("Write how wide the boundary circle is, in kilometres — for example 0.2 for a building.");
      return;
    }
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await storeApi.saveBoundary({
        shapeType: shape,
        centerLatitude: shape === "circle" ? center.latitude : null,
        centerLongitude: shape === "circle" ? center.longitude : null,
        radiusKm: shape === "circle" ? center.radiusKm : null,
        polygon: shape === "polygon" ? serializePolygon(polygon) : null,
        isActive,
        expectedConcurrencyStamp: saved?.concurrencyStamp ?? null,
      });
      setMsg("Shop boundary saved.");
      await queryClient.invalidateQueries({ queryKey: qk.storeBoundary });
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-8">
      <h3 className="mb-1 text-base font-semibold">Shop boundary</h3>
      <p className="mb-3 text-sm text-muted">
        One boundary for your whole shop building — a circle around it or a shape you draw. This
        is not your delivery area and not the branch pin; it only marks your building/site.
        {saved ? "" : " No boundary saved yet — it is optional."}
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
      <div className="mb-3 grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Shop boundary kind">
        <button
          type="button"
          role="radio"
          aria-checked={shape === "circle"}
          disabled={!canManage || busy}
          onClick={() => setShape("circle")}
          className={`min-h-touch rounded-card border-2 p-3 text-start disabled:opacity-60 sm:min-h-10 ${shape === "circle" ? "border-brand bg-brand-soft/50" : "border-line bg-surface"}`}
        >
          <span className="flex items-center gap-2 font-semibold text-ink">
            <CircleDot className="h-5 w-5 text-brand" aria-hidden /> Circle around the building
          </span>
          <span className="mt-0.5 block text-sm text-muted">Tap the building, then set how wide the circle is.</span>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={shape === "polygon"}
          disabled={!canManage || busy}
          onClick={() => setShape("polygon")}
          className={`min-h-touch rounded-card border-2 p-3 text-start disabled:opacity-60 sm:min-h-10 ${shape === "polygon" ? "border-brand bg-brand-soft/50" : "border-line bg-surface"}`}
        >
          <span className="flex items-center gap-2 font-semibold text-ink">
            <Shapes className="h-5 w-5 text-brand" aria-hidden /> Draw the boundary
          </span>
          <span className="mt-0.5 block text-sm text-muted">Draw around your building or site.</span>
        </button>
      </div>
      {shape === "circle" ? (
        <div className="max-w-sm">
          <Field label="Boundary circle width (km)" htmlFor="boundaryRadius" helper="For one building, 0.1–0.5 km is usually enough.">
            <Input
              id="boundaryRadius"
              type="number"
              inputMode="decimal"
              min={0.01}
              max={50}
              step="0.1"
              value={center.radiusKm == null ? "" : String(center.radiusKm)}
              onChange={(e) =>
                setCenter((c) => ({ ...c, radiusKm: e.target.value === "" ? null : Number(e.target.value) }))
              }
              disabled={!canManage || busy}
            />
          </Field>
        </div>
      ) : null}
      <Suspense fallback={<p className="text-muted">Loading map…</p>}>
        <MapPicker
          key={`${shape}-${mapKey}`}
          value={center}
          onChange={setCenter}
          areaMode={shape === "polygon" ? "polygon" : "radius"}
          polygon={polygon}
          onPolygonChange={setPolygon}
          readOnly={!canManage}
          hint={
            shape === "circle"
              ? "Tap the map where your building is — that is the circle centre."
              : "Draw around your building. The branch pin does not move here."
          }
        />
      </Suspense>
      {shape === "polygon" && canManage ? (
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
            {isValidPolygon(polygon, 100, grandfathered)
              ? `Boundary has ${polygon?.length ?? 0} corners. You can drag its corners to fix it.`
              : "Tap the shape tool, tap points around your building, then tap the first point again to finish."}
          </span>
        </div>
      ) : null}
      {canManage ? (
        <>
          <div className="mt-4">
            <Switch checked={isActive} disabled={busy} onChange={setIsActive} label="Boundary is on" />
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => void save()}>
              {busy ? "Please wait…" : "Save shop boundary"}
            </Button>
            {saved ? (
              <Button variant="ghost" disabled={busy} onClick={() => setConfirmRemove(true)}>
                <Trash2 className="h-4 w-4" aria-hidden /> Remove boundary
              </Button>
            ) : null}
          </div>
        </>
      ) : null}
      <ConfirmDialog
        open={confirmRemove}
        title="Remove the shop boundary?"
        body="The saved building boundary will be deleted. Delivery areas and the branch pin are not changed."
        confirmLabel="Remove boundary"
        destructive
        onClose={() => setConfirmRemove(false)}
        onConfirm={() => {
          setConfirmRemove(false);
          setBusy(true);
          void (async () => {
            try {
              await storeApi.deleteBoundary();
              initialized.current = false;
              setPolygon(null);
              setCenter({ latitude: branchLatitude, longitude: branchLongitude, radiusKm: null });
              setMsg("Shop boundary removed.");
              await queryClient.invalidateQueries({ queryKey: qk.storeBoundary });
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
