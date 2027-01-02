import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Map as MapIcon, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Switch } from "@/components/ui/misc";
import { ErrorState, Field, SaveStatus, SectionCard, SuccessNote, problemMessage } from "@/components/shared";
import {
  isValidPolygon,
  polygonProblem,
  type LatLngPair,
} from "@/components/shared/polygon";
import { isValidLatLng } from "@/lib/geolocation";
import { qk } from "@/lib/api/queryKeys";
import {
  storeApi,
  type DineInActivationMode,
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
 * Table ordering for ONE branch, set from Tables & QR (the branch is
 * already chosen there and table setup lives there): how ordering
 * starts (E-01 — guests order straight away by default, or a waiter
 * opens the table first) plus the optional dine-in location check
 * under Advanced, OFF by default. QR-only is the normal setting and
 * never asks a guest for location. No building area, no explainer
 * cards — one ordering toggle, one advanced check.
 */

export interface DineInVerificationForm {
  activationMode: DineInActivationMode;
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
    // Absent on older backends = the scan-and-order default.
    activationMode: dto.activationMode ?? "scan_and_order",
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
    return "Choose a check area (circle or drawn shape) before turning on a location check — or keep QR only.";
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
    activationMode: form.activationMode,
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
    "Guests are asked to share location once when they send. It only stops a guest whose phone clearly shows they are far away — if they say no, or location does not work or is not exact, the order still goes through and staff can see it was not checked. It does not prove the guest is here.",
  strict:
    "Guests must share a phone location inside the verification area, or the order will not be sent from their phone. Phone location can be wrong or faked, so this is a strong check, not proof — staff can always take the order themselves.",
};

export function DineInVerificationSection({
  branchId,
  branchName,
  branchLatitude,
  branchLongitude,
  canManage,
  canManageShop: _canManageShop = false,
  canOpenPin: _canOpenPin = false,
  onDirtyChange,
}: {
  branchId: string;
  branchName: string;
  branchLatitude: number | null;
  branchLongitude: number | null;
  /** tables.manage OR store.manage — the same people who set up tables. */
  canManage: boolean;
  /** Whole-business store.manage: may open the boundary/delivery homes
   *  linked from the four-map-places guide (permission-true links). */
  canManageShop?: boolean;
  /** store.view: may open the branch Address & map tab (pin home). */
  canOpenPin?: boolean;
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
      <SectionCard
        title="Table ordering"
        help="Table guests scan the QR code to order. QR-only is the usual way. The optional location check also asks the guest phone to be inside your area — a QR code alone does not prove the guest is at the table."
        helpWord
      >
        <p className="text-sm text-muted" role="status">Loading table ordering…</p>
      </SectionCard>
    );
  if (query.isError || !form || !baseline)
    return (
      <SectionCard
        title="Table ordering"
        help="Table guests scan the QR code to order. QR-only is the usual way. The optional location check also asks the guest phone to be inside your area — a QR code alone does not prove the guest is at the table."
        helpWord
      >
        <ErrorState
          message={`Table ordering could not be loaded. ${problemMessage(query.error)}`}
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
      setMsg("Table ordering saved.");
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
    <SectionCard
        title="Table ordering"
        help="Table guests scan the QR code to order. QR-only is the usual way. The optional location check also asks the guest phone to be inside your area — a QR code alone does not prove the guest is at the table."
        helpWord
      >
      <p className="mb-2 text-sm text-muted">
        Only for {branchName}. Changing this never changes your printed QR
        codes or tables that are already open.
      </p>
      <Switch
        checked={form.activationMode === "scan_and_order"}
        disabled={!canManage || busy}
        onChange={(on) => set({ activationMode: on ? "scan_and_order" : "waiter_activation" })}
        label={
          <span>
            <span className="block font-semibold text-ink">Guests order themselves</span>
            <span className="block text-sm text-muted">
              {form.activationMode === "scan_and_order"
                ? "Scan → menu → order. No staff step."
                : "Waiter opens the table first. Guests see the menu, but cannot send until staff open it."}
            </span>
          </span>
        }
        layout="label-track-word"
        wordAfter={form.activationMode === "scan_and_order" ? "On" : "Off"}
      />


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

      <details className="mt-2 rounded-card border border-line bg-surface p-3" open={form.policy !== "qr_only" || undefined}>
        <summary className="flex min-h-touch cursor-pointer items-center text-sm font-semibold text-ink lg:min-h-button">
          Advanced — check guest phone location
        </summary>
        <Switch
          checked={form.policy !== "qr_only"}
          disabled={!canManage || busy}
          onChange={(on) => {
            if (!on) set({ policy: "qr_only", areaMode: "disabled" });
            else { set({ policy: "check" }); if (form.areaMode === "disabled") changeAreaMode("radius"); }
          }}
          label={
            <span>
              <span className="block font-semibold text-ink">Check guest phone location</span>
              <span className="block text-sm text-muted">Off is normal. QR is enough. Staff can always take the order.</span>
            </span>
          }
          layout="label-track-word"
          wordAfter={form.policy !== "qr_only" ? "On" : "Off"}
        />
        {form.policy !== "qr_only" ? (
        <>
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
          label="Check area"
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
            <option value="disabled">No area check</option>
            <option value="radius">Circle around branch</option>
            <option value="polygon">Drawn shape</option>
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
              className="max-w-52"
            />
          </Field>
          <SectionCard variant="stat" className="mb-0">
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
          </SectionCard>
        </div>
      ) : null}

      {form.areaMode === "polygon" ? (
        <SectionCard variant="stat" className="mb-3">
          <p className="text-sm text-muted" role="status">
            {isValidPolygon(form.polygon)
              ? `Check area has ${form.polygon?.length ?? 0} corners.`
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
        </SectionCard>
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
          className="max-w-52"
        />
      </Field>

        </>
        ) : null}
      </details>
      {canManage ? (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button disabled={busy || !dirty} onClick={() => void save()}>
            {busy ? "Saving…" : "Save table ordering"}
          </Button>
          <Button variant="outline" disabled={busy || !dirty} onClick={cancel}>
            Cancel
          </Button>
          <SaveStatus state={busy ? "saving" : dirty ? "unsaved" : "pristine"} what="Table ordering" />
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
