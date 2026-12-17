import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Map as MapIcon, MapPin, RotateCcw, Shapes, CircleDot } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { ErrorState, Field, SectionCard, SuccessNote, problemMessage } from "@/components/shared";
import {
  isValidPolygon,
  polygonProblem,
  type LatLngPair,
} from "@/components/shared/polygon";
import { isValidLatLng } from "@/lib/geolocation";
import { qk } from "@/lib/api/queryKeys";
import {
  storeApi,
  type DineInVerificationAreaMode,
  type DineInVerificationDto,
  type DineInVerificationPolicy,
} from "./api";

const MapEditorDialog = lazy(() =>
  import("@/components/shared/map-editor/MapEditorDialog").then((m) => ({
    default: m.MapEditorDialog,
  })),
);

/**
 * Dine-in location verification for ONE branch, set from Tables & QR
 * (the branch is already chosen there and table setup lives there).
 * Three different places are kept apart in plain words: the branch
 * location pin, this verification area, and the delivery area.
 * QR-only is the default and never asks a guest for location.
 */

export interface DineInVerificationForm {
  areaMode: DineInVerificationAreaMode;
  policy: DineInVerificationPolicy;
  centerLatitude: number | null;
  centerLongitude: number | null;
  radiusMeters: string;
  polygon: LatLngPair[] | null;
  maxAccuracyMeters: string;
}

export function formFromDto(dto: DineInVerificationDto): DineInVerificationForm {
  return {
    areaMode: dto.areaMode ?? "disabled",
    policy: dto.policy ?? "qr_only",
    centerLatitude: dto.centerLatitude ?? null,
    centerLongitude: dto.centerLongitude ?? null,
    radiusMeters: dto.radiusMeters != null ? String(dto.radiusMeters) : "",
    polygon: dto.polygon
      ? dto.polygon.map((p) => [p.latitude, p.longitude] as LatLngPair)
      : null,
    maxAccuracyMeters:
      dto.maxAccuracyMeters != null && dto.maxAccuracyMeters > 0
        ? String(dto.maxAccuracyMeters)
        : "100",
  };
}

/** Plain-words problem with the form, or null when it can be saved.
 *  Mirrors what the backend must refuse, so the owner hears it here
 *  first in words they can act on. */
export function dineInVerificationProblem(
  form: DineInVerificationForm,
): string | null {
  const maxAccuracy = Number(form.maxAccuracyMeters);
  if (
    form.maxAccuracyMeters.trim() === "" ||
    !Number.isInteger(maxAccuracy) ||
    maxAccuracy < 10 ||
    maxAccuracy > 1000
  )
    return "Write how exact a guest's location must be, in whole metres from 10 to 1000 — for example 100.";
  if (form.policy !== "qr_only" && form.areaMode === "disabled")
    return "Choose a verification area (Radius or Polygon) before turning on a location check — or keep QR only.";
  if (form.areaMode === "radius") {
    if (!isValidLatLng(form.centerLatitude, form.centerLongitude))
      return "Put the middle of the circle on the map first — open the map and tap where this branch is.";
    const radius = Number(form.radiusMeters);
    if (form.radiusMeters.trim() === "" || !Number.isFinite(radius) || radius < 10 || radius > 5_000)
      return "Write how wide the circle is, in metres from 10 to 5000 — for one restaurant, 50 to 200 metres is usually enough.";
  }
  if (form.areaMode === "polygon") {
    const problem = polygonProblem(form.polygon);
    if (problem) return problem.replace(/delivery area/g, "verification area");
  }
  return null;
}

export function dineInVerificationBody(
  branchId: string,
  form: DineInVerificationForm,
): DineInVerificationDto {
  return {
    branchId,
    areaMode: form.areaMode,
    policy: form.policy,
    centerLatitude: form.areaMode === "radius" ? form.centerLatitude : null,
    centerLongitude: form.areaMode === "radius" ? form.centerLongitude : null,
    radiusMeters:
      form.areaMode === "radius" ? Math.round(Number(form.radiusMeters)) : null,
    polygon:
      form.areaMode === "polygon" && form.polygon
        ? form.polygon.map(([latitude, longitude]) => ({ latitude, longitude }))
        : null,
    maxAccuracyMeters: Number(form.maxAccuracyMeters),
  };
}

const POLICY_WORDS: Record<DineInVerificationPolicy, string> = {
  qr_only:
    "The table QR code is enough. Guests are never asked for location. This is the normal setting.",
  check:
    "Guests are asked to share location once when they send. If they say no, or location does not work, the order still goes through and staff can see it was not checked.",
  strict:
    "Guests must share a location inside the verification area, or the order will not be sent from their phone.",
};

export function DineInVerificationSection({
  branchId,
  branchName,
  branchLatitude,
  branchLongitude,
  canManage,
  onDirtyChange,
}: {
  branchId: string;
  branchName: string;
  branchLatitude: number | null;
  branchLongitude: number | null;
  /** tables.manage OR store.manage — the same people who set up tables. */
  canManage: boolean;
  /** Lets the page's one unsaved-changes guard cover this form too. */
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: qk.dineInVerification(branchId),
    queryFn: () => storeApi.getDineInVerification(branchId),
    retry: false,
  });
  const [form, setForm] = useState<DineInVerificationForm | null>(null);
  const [baseline, setBaseline] = useState<DineInVerificationForm | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const initialized = useRef(false);

  useEffect(() => {
    if (!query.data || initialized.current) return;
    initialized.current = true;
    const loaded = formFromDto(query.data);
    setForm(loaded);
    setBaseline(loaded);
  }, [query.data]);

  const dirty =
    form != null && baseline != null && JSON.stringify(form) !== JSON.stringify(baseline);
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  if (query.isLoading || (query.isSuccess && !form))
    return (
      <SectionCard title="Dine-in location check">
        <p className="text-sm text-muted" role="status">Loading the location check…</p>
      </SectionCard>
    );
  if (query.isError || !form || !baseline)
    return (
      <SectionCard title="Dine-in location check">
        <ErrorState
          message={`The location check could not be loaded. ${problemMessage(query.error)}`}
          onRetry={() => void query.refetch()}
        />
      </SectionCard>
    );

  const set = (patch: Partial<DineInVerificationForm>) => {
    setMsg(null);
    setForm((f) => (f ? { ...f, ...patch } : f));
  };

  const changeAreaMode = (areaMode: DineInVerificationAreaMode) => {
    if (areaMode === "radius") {
      // Start the circle on the branch pin; the owner can move its
      // middle on the map (a big hall's middle is not always the pin).
      set({
        areaMode,
        centerLatitude:
          form.centerLatitude ?? (isValidLatLng(branchLatitude, branchLongitude) ? branchLatitude : null),
        centerLongitude:
          form.centerLongitude ?? (isValidLatLng(branchLatitude, branchLongitude) ? branchLongitude : null),
        radiusMeters: form.radiusMeters === "" ? "150" : form.radiusMeters,
      });
    } else {
      set({ areaMode });
    }
  };

  const save = async () => {
    const problem = dineInVerificationProblem(form);
    if (problem) {
      setErr(problem);
      setMsg(null);
      return;
    }
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const saved = await storeApi.saveDineInVerification(
        branchId,
        dineInVerificationBody(branchId, form),
      );
      const loaded = formFromDto(saved);
      setForm(loaded);
      setBaseline(loaded);
      setMsg("Dine-in location check saved.");
      await queryClient.invalidateQueries({ queryKey: qk.dineInVerification(branchId) });
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const cancel = () => {
    setForm(baseline);
    setErr(null);
    setMsg(null);
  };

  const radiusNumber = Number(form.radiusMeters);
  const centre =
    form.centerLatitude != null && form.centerLongitude != null
      ? { lat: form.centerLatitude, lng: form.centerLongitude }
      : branchLatitude != null && branchLongitude != null && isValidLatLng(branchLatitude, branchLongitude)
        ? { lat: branchLatitude, lng: branchLongitude }
        : null;

  return (
    <SectionCard title="Dine-in location check">
      <p className="mb-3 text-sm text-muted">
        Only for {branchName}. When this check is on, a guest who scans a table
        QR code is asked to share location once, when they send their order.
      </p>

      {/* Three different places, kept apart so nobody edits the wrong one. */}
      <div className="mb-4 grid gap-2 sm:grid-cols-3">
        <div className="rounded-card border border-line bg-surface p-3">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-ink">
            <MapPin className="h-4 w-4 text-brand" aria-hidden /> Branch location
          </p>
          <p className="mt-0.5 text-sm text-muted">The pin that shows where this branch is.</p>
          <Link
            className="inline-flex min-h-touch items-center text-sm font-semibold text-brand sm:min-h-[38px]"
            to={`/app/store/branches/${branchId}/address`}
          >
            Open branch place
          </Link>
        </div>
        <div className="rounded-card border-2 border-brand bg-brand-soft/40 p-3">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-ink">
            <CircleDot className="h-4 w-4 text-brand" aria-hidden /> Dine-in verification area
          </p>
          <p className="mt-0.5 text-sm text-muted">
            The area around this branch where a table guest&apos;s phone must be
            when the check is on.
          </p>
          <p className="inline-flex min-h-touch items-center text-sm font-semibold text-brand-deep sm:min-h-[38px]">
            You are setting this below
          </p>
        </div>
        <div className="rounded-card border border-line bg-surface p-3">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-ink">
            <Shapes className="h-4 w-4 text-brand" aria-hidden /> Delivery area
          </p>
          <p className="mt-0.5 text-sm text-muted">
            Where this branch delivers food. It does not check table guests.
          </p>
          <Link
            className="inline-flex min-h-touch items-center text-sm font-semibold text-brand sm:min-h-[38px]"
            to={`/app/delivery?tab=settings&branchId=${branchId}`}
          >
            Open delivery areas
          </Link>
        </div>
      </div>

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
      {!canManage ? (
        <p className="mb-3 text-sm text-muted" role="note">
          You can see this setting, but changing it needs table or shop managing
          in your job.
        </p>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="When a guest sends a table order"
          htmlFor="dineInPolicy"
          helper={POLICY_WORDS[form.policy]}
        >
          <Select
            id="dineInPolicy"
            value={form.policy}
            disabled={!canManage || busy}
            onChange={(e) => set({ policy: e.target.value as DineInVerificationPolicy })}
          >
            <option value="qr_only">QR only</option>
            <option value="check">QR + location check</option>
            <option value="strict">QR + strict location check</option>
          </Select>
        </Field>
        <Field
          label="Verification area"
          htmlFor="dineInAreaMode"
          helper={
            form.areaMode === "disabled"
              ? "No area is checked. A location check needs an area first."
              : form.areaMode === "radius"
                ? "A circle around this branch. You can move its middle on the map."
                : "A shape you draw around this branch on the map."
          }
        >
          <Select
            id="dineInAreaMode"
            value={form.areaMode}
            disabled={!canManage || busy}
            onChange={(e) => changeAreaMode(e.target.value as DineInVerificationAreaMode)}
          >
            <option value="disabled">Disabled</option>
            <option value="radius">Radius</option>
            <option value="polygon">Polygon</option>
          </Select>
        </Field>
      </div>

      {form.policy === "strict" ? (
        <p
          role="alert"
          className="mb-3 flex items-start gap-2 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden />
          <span>
            Strict means some real guests will not be able to order from their
            phone — location off, or a weak signal indoors. They will need staff
            help. Use it only if table QR codes are being misused.
          </span>
        </p>
      ) : null}

      {form.areaMode === "radius" ? (
        <div className="mb-3 grid gap-3 sm:grid-cols-2">
          <Field
            label="Circle width (metres)"
            htmlFor="dineInRadius"
            helper="For one restaurant, 50 to 200 metres is usually enough."
          >
            <Input
              id="dineInRadius"
              type="number"
              inputMode="numeric"
              min={10}
              max={5000}
              step={10}
              value={form.radiusMeters}
              disabled={!canManage || busy}
              onChange={(e) => set({ radiusMeters: e.target.value })}
              className="max-w-[200px]"
            />
          </Field>
          <div className="rounded-card border border-line bg-surface p-3">
            <p className="text-sm text-muted" role="status">
              {form.centerLatitude != null && form.radiusMeters !== ""
                ? `Circle of ${form.radiusMeters} metres around this branch.`
                : "Open the map, tap where this branch is, and set how wide the circle is."}
            </p>
            <Button
              variant="outline"
              className="mt-2"
              disabled={busy}
              onClick={() => setMapOpen(true)}
            >
              <MapIcon className="h-4 w-4" aria-hidden />
              {canManage ? "Select circle on map" : "View circle on map"}
            </Button>
          </div>
        </div>
      ) : null}

      {form.areaMode === "polygon" ? (
        <div className="mb-3 rounded-card border border-line bg-surface p-3">
          <p className="text-sm text-muted" role="status">
            {isValidPolygon(form.polygon)
              ? `Verification area has ${form.polygon?.length ?? 0} corners.`
              : "No drawn area yet — open the map and draw around this branch."}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button variant="outline" disabled={busy} onClick={() => setMapOpen(true)}>
              <MapIcon className="h-4 w-4" aria-hidden />
              {!canManage
                ? "View area on map"
                : form.polygon && form.polygon.length >= 3
                  ? "Edit area on map"
                  : "Draw area on map"}
            </Button>
            {canManage ? (
              <Button
                variant="outline"
                disabled={busy || !form.polygon || form.polygon.length === 0}
                onClick={() => set({ polygon: null })}
              >
                <RotateCcw className="h-4 w-4" aria-hidden /> Clear and draw again
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      <Field
        label="Location must be exact within (metres)"
        htmlFor="dineInMaxAccuracy"
        helper="If a phone can only guess within more than this, its location is treated as not exact enough. 100 metres is a good start."
      >
        <Input
          id="dineInMaxAccuracy"
          type="number"
          inputMode="numeric"
          min={10}
          max={1000}
          step={10}
          value={form.maxAccuracyMeters}
          disabled={!canManage || busy}
          onChange={(e) => set({ maxAccuracyMeters: e.target.value })}
          className="max-w-[200px]"
        />
      </Field>

      {canManage ? (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button disabled={busy || !dirty} onClick={() => void save()}>
            {busy ? "Saving…" : "Save location check"}
          </Button>
          <Button variant="outline" disabled={busy || !dirty} onClick={cancel}>
            Cancel
          </Button>
          {dirty ? (
            <span className="inline-flex min-h-touch items-center text-sm font-medium text-warning sm:min-h-[38px]" role="status">
              Not saved yet
            </span>
          ) : null}
        </div>
      ) : null}

      {mapOpen && form.areaMode !== "disabled" ? (
        <Suspense fallback={null}>
          <MapEditorDialog
            open
            mode={
              !canManage
                ? "view-only"
                : form.areaMode === "polygon"
                  ? baseline.areaMode === "polygon"
                    ? "polygon-zone-edit"
                    : "polygon-zone-create"
                  : baseline.areaMode === "radius"
                    ? "circle-zone-edit"
                    : "circle-zone-create"
            }
            title={
              form.areaMode === "polygon"
                ? "Draw around this branch"
                : "Circle around this branch"
            }
            saveLabel={form.areaMode === "radius" ? "Use this circle" : "Use this area"}
            initial={{
              polygon: form.polygon,
              center: centre,
              radiusMeters:
                form.radiusMeters !== "" && Number.isFinite(radiusNumber) && radiusNumber > 0
                  ? radiusNumber
                  : null,
            }}
            defaultRadiusMeters={150}
            maxRadiusMeters={5_000}
            referenceItems={[
              ...(branchLatitude != null && branchLongitude != null && isValidLatLng(branchLatitude, branchLongitude)
                ? [
                    {
                      id: "branch",
                      kind: "branch" as const,
                      name: "Branch pin",
                      point: { lat: branchLatitude, lng: branchLongitude },
                    },
                  ]
                : []),
            ]}
            onClose={() => setMapOpen(false)}
            onSave={(result) => {
              // Geometry returns to this form; "Save location check"
              // still does the API save. The circle middle is movable
              // here (no fixed centre) — only the branch pin reference
              // stays put.
              if (result.kind === "polygon") set({ polygon: result.polygon });
              else if (result.kind === "circle")
                set({
                  centerLatitude: result.center.lat,
                  centerLongitude: result.center.lng,
                  radiusMeters: String(result.radiusMeters),
                });
            }}
          />
        </Suspense>
      ) : null}
    </SectionCard>
  );
}
