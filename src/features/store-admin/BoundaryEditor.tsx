import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CircleDot, Map as MapIcon, RotateCcw, Shapes, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/misc";
import { ConfirmDialog, ErrorState, Field, SuccessNote, problemMessage } from "@/components/shared";
import { isValidPolygon, polygonProblem, serializePolygon, type LatLngPair } from "@/components/shared/polygon";
import { qk } from "@/lib/api/queryKeys";
import { ApiProblem } from "@/lib/api/problem";
import { storeApi } from "./api";

const MapEditorDialog = lazy(() =>
  import("@/components/shared/map-editor/MapEditorDialog").then((m) => ({
    default: m.MapEditorDialog,
  })),
);

/**
 * Plain words for a boundary load/save failure, by cause. A 5xx here
 * most often means the shop-boundary database update has not been
 * applied on this install yet — say that, and that drawing still
 * works, instead of a bare "Something went wrong" that also hid the
 * whole editor (owner live bug 2026-12-16).
 */
export function boundaryFailureMessage(err: unknown, action: "load" | "save"): string {
  const lead =
    action === "load"
      ? "Saved boundary could not be loaded."
      : "Boundary was not saved.";
  const drawNow =
    action === "load"
      ? " You can draw your building boundary now; your drawing stays on this screen."
      : " Your drawing stays on this screen — nothing was lost.";
  if (err instanceof ApiProblem && (err.status === 403 || err.status === 401))
    return `${lead} Your job does not include the shop boundary, so the shop cannot ${action === "load" ? "show" : "save"} it for you. Ask the shop owner or a shop manager.${drawNow}`;
  if (
    err instanceof ApiProblem &&
    (err.status === 0 || err.code.startsWith("network."))
  )
    return `${lead} We could not reach the server — please check the backend is running and your connection, then try again.${drawNow} Saving needs the server back.`;
  if (err instanceof ApiProblem && err.status === 404)
    return `${lead} The shop-boundary update may not be on the backend yet.${drawNow} Saving needs the backend updated and restarted, then press ${action === "load" ? "Try again" : "Save building boundary"} again.`;
  if (err instanceof ApiProblem && err.status >= 500)
    return `${lead} We could not reach the server properly — please make sure the backend is running (and its database updates are applied), then press ${action === "load" ? "Try again" : "Save building boundary"} again.${drawNow} Saving needs the backend running.`;
  return `${lead} ${problemMessage(err)}${drawNow}`;
}

/**
 * Shop/building boundary editor: ONE boundary for the whole shop — a
 * circle around the building or a drawn shape. It is separate from
 * delivery areas (where you deliver) and from the branch pin (where the
 * branch is); the pin is shown on the map for reference and does not
 * move here. Its home is the Shop workspace Building boundary tab
 * (B2); branch pages only point there.
 */
export function BoundaryEditor({
  canManage,
  branchLatitude,
  branchLongitude,
  onDirtyChange,
}: {
  canManage: boolean;
  branchLatitude: number | null;
  branchLongitude: number | null;
  onDirtyChange?: (dirty: boolean) => void;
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
  const [mapOpen, setMapOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const initialized = useRef(false);
  // A drawing made while the saved boundary could not load must never
  // be overwritten when a later retry succeeds.
  const draftTouched = useRef(false);
  const [touched, setTouched] = useState(false);
  const markTouched = () => {
    draftTouched.current = true;
    setTouched(true);
  };
  useEffect(() => {
    onDirtyChange?.(touched);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- report value only
  }, [touched]);

  const saved = boundary.data;
  useEffect(() => {
    if (!boundary.isSuccess || initialized.current) return;
    initialized.current = true;
    if (saved && !draftTouched.current) {
      setShape(saved.shapeType);
      setCenter({
        latitude: saved.centerLatitude ?? branchLatitude,
        longitude: saved.centerLongitude ?? branchLongitude,
        radiusKm: saved.radiusKm,
      });
      setPolygon(saved.polygon);
      setIsActive(saved.isActive);
    }
  }, [boundary.isSuccess, saved, branchLatitude, branchLongitude]);

  if (boundary.isLoading)
    return (
      <div className="mt-3 scroll-mt-28 sm:scroll-mt-4">
        <h3 className="mb-1 text-base font-semibold">Draw your building boundary</h3>
        <p className="text-muted" role="status">Loading shop boundary…</p>
      </div>
    );
  // Load failure NEVER hides the editor (owner live bug): the owner
  // can still draw/edit/clear in draft mode; the banner says plainly
  // why loading failed and what saving needs.
  const loadError = boundary.isError ? boundary.error : null;

  const grandfathered = saved?.polygon?.length ?? 0;
  // Corner cap: the boundary API does not return the platform cap
  // (Delivery:MaxZonePolygonPoints, backend default 100), so the
  // editor assumes the default 100. If the platform configures a
  // different cap, the backend still enforces it and refuses in
  // plain words; only the early client-side hint would be off.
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
        radiusKm:
          shape === "circle" && center.radiusKm != null
            ? Math.floor(center.radiusKm * 100 + 1e-6) / 100
            : null,
        polygon: shape === "polygon" ? serializePolygon(polygon) : null,
        isActive,
        expectedConcurrencyStamp: saved?.concurrencyStamp ?? null,
      });
      setTouched(false);
      setMsg("Building boundary saved.");
      await queryClient.invalidateQueries({ queryKey: qk.storeBoundary });
    } catch (e) {
      setErr(boundaryFailureMessage(e, "save"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 scroll-mt-28 pb-24 sm:scroll-mt-4 sm:pb-0">
      <h3 className="mb-1 text-base font-semibold">Draw your building boundary</h3>
      <p className="mb-3 text-sm text-muted">
        Whole shop — same for every branch. One boundary for your whole shop
        building — it belongs to the shop, not to one branch alone, so every
        branch sees the same boundary. A circle around the
        building or a shape you draw; this is not your delivery area and not
        the branch pin, it only marks your building/site.
        {saved
          ? ""
          : loadError
            ? " We could not check whether a boundary is already saved."
            : " No boundary saved yet — it is optional."}
      </p>
      {loadError ? (
        <div
          role="alert"
          className="mb-3 flex flex-wrap items-start gap-2 rounded-control bg-warning/10 px-3 py-2.5 text-sm font-medium text-ink"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden />
          <span className="min-w-0 flex-1">{boundaryFailureMessage(loadError, "load")}</span>
          <Button
            variant="outline"
            className="shrink-0"
            disabled={boundary.isFetching}
            onClick={() => void boundary.refetch()}
          >
            {boundary.isFetching ? "Trying…" : "Try again"}
          </Button>
        </div>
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
      <div className="mb-3 grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Shop boundary kind">
        <button
          type="button"
          role="radio"
          aria-checked={shape === "circle"}
          disabled={!canManage || busy}
          onClick={() => { markTouched(); setShape("circle"); }}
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
          onClick={() => { markTouched(); setShape("polygon"); }}
          className={`min-h-touch rounded-card border-2 p-3 text-start disabled:opacity-60 sm:min-h-10 ${shape === "polygon" ? "border-brand bg-brand-soft/50" : "border-line bg-surface"}`}
        >
          <span className="flex items-center gap-2 font-semibold text-ink">
            <Shapes className="h-5 w-5 text-brand" aria-hidden /> Draw the building boundary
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
              step="0.01"
              value={center.radiusKm == null ? "" : String(center.radiusKm)}
              onChange={(e) => {
                markTouched();
                setCenter((c) => ({ ...c, radiusKm: e.target.value === "" ? null : Number(e.target.value) }));
              }}
              disabled={!canManage || busy}
            />
          </Field>
        </div>
      ) : null}
      <div className="rounded-card border border-line bg-surface p-3">
        <p className="text-sm text-muted" role="status">
          {shape === "polygon"
            ? isValidPolygon(polygon, 100, grandfathered)
              ? `Boundary has ${polygon?.length ?? 0} corners.`
              : "No drawn boundary yet — open the map and draw around your building."
            : center.latitude != null && center.radiusKm != null
              ? `Circle of ${center.radiusKm} km around your building.`
              : "Open the map, tap your building, and set how wide the circle is."}
        </p>
        <Button variant="outline" className="mt-2" disabled={busy} onClick={() => setMapOpen(true)}>
          <MapIcon className="h-4 w-4" aria-hidden />
          {!canManage
            ? "View building boundary on map"
            : shape === "polygon"
              ? polygon && polygon.length >= 3
                ? "Edit building boundary on map"
                : "Draw your building boundary on map"
              : "Select circle on map"}
        </Button>
      </div>
      {mapOpen ? (
        <Suspense fallback={null}>
          <MapEditorDialog
            open
            mode={
              !canManage
                ? "view-only"
                : shape === "polygon"
                  ? saved?.shapeType === "polygon"
                    ? "polygon-zone-edit"
                    : "polygon-zone-create"
                  : saved?.shapeType === "circle"
                    ? "circle-zone-edit"
                    : "circle-zone-create"
            }
            title={
              shape === "polygon" ? "Draw around your building" : "Circle around your building"
            }
            saveLabel={shape === "circle" ? "Use this circle" : "Use this area"}
            initial={{
              polygon,
              center:
                center.latitude != null && center.longitude != null
                  ? { lat: center.latitude, lng: center.longitude }
                  : branchLatitude != null && branchLongitude != null
                    ? { lat: branchLatitude, lng: branchLongitude }
                    : null,
              radiusMeters: center.radiusKm != null ? center.radiusKm * 1000 : null,
            }}
            defaultRadiusMeters={200}
            maxRadiusMeters={50_000}
            grandfatheredPoints={grandfathered}
            referenceItems={[
              ...(branchLatitude != null && branchLongitude != null
                ? [
                    {
                      id: "branch",
                      kind: "branch" as const,
                      name: "Shop pin",
                      point: { lat: branchLatitude, lng: branchLongitude },
                    },
                  ]
                : []),
              ...(!canManage
                ? [
                    {
                      id: "boundary",
                      kind: "zone" as const,
                      name: "Shop boundary",
                      detail: shape === "polygon" ? "Drawn shape" : `Circle · ${center.radiusKm ?? "—"} km`,
                      polygon: shape === "polygon" ? polygon : null,
                      center:
                        shape === "circle" && center.latitude != null && center.longitude != null
                          ? { lat: center.latitude, lng: center.longitude }
                          : null,
                      radiusMeters:
                        shape === "circle" && center.radiusKm != null
                          ? center.radiusKm * 1000
                          : null,
                      isActive,
                    },
                  ]
                : []),
            ]}
            onClose={() => setMapOpen(false)}
            onSave={(result) => {
              markTouched();
              // Geometry returns to this form; "Save building boundary"
              // below still does the existing API save.
              if (result.kind === "polygon") setPolygon(result.polygon);
              else if (result.kind === "circle")
                setCenter({
                  latitude: result.center.lat,
                  longitude: result.center.lng,
                  radiusKm: result.radiusKm,
                });
            }}
          />
        </Suspense>
      ) : null}
      {shape === "polygon" && canManage ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={busy || !polygon || polygon.length === 0}
            onClick={() => { markTouched(); setPolygon(null); }}
          >
            <RotateCcw className="h-4 w-4" aria-hidden /> Clear and draw again
          </Button>
          <span className="text-sm text-muted">
            {isValidPolygon(polygon, 100, grandfathered)
              ? `Boundary has ${polygon?.length ?? 0} corners.`
              : "Open the map and tap points around your building."}
          </span>
        </div>
      ) : null}
      {canManage ? (
        <>
          <div className="mt-4">
            <Switch
              checked={isActive}
              disabled={busy}
              onChange={(v) => { markTouched(); setIsActive(v); }}
              label="Boundary is on"
            />
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => void save()}>
              {busy ? "Please wait…" : "Save building boundary"}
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
              setTouched(false);
              setMsg("Building boundary removed.");
              await queryClient.invalidateQueries({ queryKey: qk.storeBoundary });
            } catch (e) {
              setErr(boundaryFailureMessage(e, "save"));
            } finally {
              setBusy(false);
            }
          })();
        }}
      />
    </div>
  );
}
