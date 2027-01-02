import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Copy, MapPin } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { SkeletonPage, Switch } from "@/components/ui/misc";
import { Field, ErrorState, SuccessNote, problemMessage, SectionCard, SaveStatus, Alert } from "@/components/shared";
import { qk } from "@/lib/api/queryKeys";
import { storeApi } from "@/features/store-admin/api";
import { usePlanEntitlements } from "@/features/store-admin/planEntitlements";
import { deliveryApi } from "./api";
import { DeliveryZones } from "./DeliveryZones";
import { amountError } from "@/features/store-admin/validate";
import { EditedBranchNote, useSyncedBranchPicker } from "@/lib/branch/branchPicker";
import { useBranch } from "@/lib/branch/BranchContext";
import { PERM } from "@/lib/permissions";
import { usePermissions } from "@/lib/auth/useSession";
import { useUnsavedGuard } from "@/components/shared/unsavedGuard";
import { currencyLabel } from "@/lib/format";
import { NotInPlanExplain } from "@/features/subscription/NotInPlan";

/**
 * Delivery settings for one branch: on/off, the flat fee, and the
 * branch's delivery areas (zones). One editor, two entry points
 * (UX-SM-01 SM-04): Shop > Delivery settings (synced branch picker)
 * and the branch Delivery areas part (branch fixed, no picker).
 * Write gate (verified SM-01): store.manage OR branches.manage in
 * that branch; the caller passes readOnly for frozen branches. The
 * Shop picker offers only branches this person can manage (a
 * branch-only manager is never offered a branch they cannot edit),
 * and the editor itself is read-only for a non-managed branch, so a
 * fixed/deep-linked branch cannot be edited without the gate.
 */
export function DeliverySettings({
  initialBranchId,
  fixedBranchId,
  embedded = false,
  onDirtyChange,
  readOnly = false,
  mode = "all",
}: {
  initialBranchId?: string;
  fixedBranchId?: string;
  embedded?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  readOnly?: boolean;
  mode?: "all" | "settings" | "zones";
}) {
  const branchCtx = useBranch();
  const { canTenant, canInBranch, isLoading: permissionsLoading } = usePermissions();
  const canManageBranch = (branchId: string) =>
    canTenant(PERM.storeManage) || canInBranch(PERM.branchesManage, branchId);
  // Branch-only managers (Shop > Delivery admits branches.manage) may
  // not read the whole-shop branch list — BranchesPage/DeliveryBoard
  // gate it the same way. Their picker is their authorized branches
  // only, so the tab works for their own branch and offers no other.
  const branches = useQuery({
    queryKey: qk.branches,
    queryFn: storeApi.listBranches,
    enabled: !fixedBranchId && branchCtx.hasTenantWideAccess,
  });
  const allItems = branchCtx.hasTenantWideAccess
    ? (branches.data?.items ?? [])
    : branchCtx.branches.map((b) => ({ id: b.branchId, name: b.name, isMain: b.isMain }));
  // Picker scope: manageable branches only. A fixed branch (branch
  // workspace tab) keeps its item so its name still resolves; the
  // editor's own per-branch gate decides edit vs read-only there.
  const items = fixedBranchId
    ? allItems
    : allItems.filter((b) => canManageBranch(b.id));
  const [settingsDirty, setSettingsDirty] = useState(false);
  const picker = useSyncedBranchPicker(
    items.map((b) => ({ id: b.id, name: b.name, isMain: b.isMain })),
    fixedBranchId,
    initialBranchId,
    { dirty: settingsDirty, dirtyLabel: "delivery settings" },
  );
  const selectedId = picker.branchId;
  const selectedName = items.find((b) => b.id === selectedId)?.name;

  if (!fixedBranchId && (branches.isLoading || branchCtx.isLoading || permissionsLoading))
    return <SkeletonPage />;
  if (!fixedBranchId && branchCtx.hasTenantWideAccess && branches.isError)
    return (
      <ErrorState message={problemMessage(branches.error)} onRetry={() => void branches.refetch()} />
    );
  if (!fixedBranchId && items.length === 0)
    return allItems.length === 0 ? (
      <Alert tone="info">
        Add a branch first, then set up delivery for it here.{" "}
        <Link className="font-semibold text-brand" to="/app/store?tab=branches">
          Go to branches
        </Link>
      </Alert>
    ) : (
      <Alert tone="info">
        Delivery settings can only be changed by the shop owner or that
        branch&apos;s manager, and no branch you manage was found. Ask the
        owner if you need to change delivery.
      </Alert>
    );

  return (
    <div>
      <p className="mb-3 text-sm text-muted">
        {fixedBranchId
          ? "Place & delivery for this branch only — pin, fee and areas. Other branches keep their own."
          : "Place & delivery, one branch at a time. Pick the branch, then set its pin, fee and areas."}
      </p>
      {!fixedBranchId && items.length > 1 ? (
        <Field label="Branch" htmlFor="deliveryBranch">
          <Select
            id="deliveryBranch"
            value={selectedId}
            onChange={(e) => picker.pickBranch(e.target.value)}
          >
            {items.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
                {b.isMain ? " (main branch)" : ""}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {!fixedBranchId && selectedName ? (
        <EditedBranchNote editedId={selectedId} editedName={selectedName} />
      ) : null}
      <BranchDeliverySettings
        key={selectedId}
        branchId={selectedId}
        branchName={selectedName}
        mode={mode}
        embedded={embedded}
        onDirtyChange={(d) => {
          setSettingsDirty(d);
          onDirtyChange?.(d);
        }}
        readOnly={readOnly}
      />
      {picker.switchDialog}
    </div>
  );
}

function BranchDeliverySettings({
  branchId,
  branchName,
  embedded = false,
  onDirtyChange,
  readOnly = false,
  mode = "all",
}: {
  branchId: string;
  branchName?: string;
  embedded?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  readOnly?: boolean;
  mode?: "all" | "settings" | "zones";
}) {
  const { canTenant, canInBranch } = usePermissions();
  // Per-branch write gate, checked here as well as in the picker:
  // store.manage (whole shop) or branches.manage in THIS branch.
  const canManageHere =
    canTenant(PERM.storeManage) || canInBranch(PERM.branchesManage, branchId);
  const effectiveReadOnly = readOnly || !canManageHere;
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: qk.deliverySettings(branchId),
    queryFn: () => deliveryApi.getSettings(branchId),
  });
  const plan = usePlanEntitlements();
  const branchRecord = useQuery({
    queryKey: qk.branch(branchId),
    queryFn: () => storeApi.getBranch(branchId),
    retry: false,
  });
  const [pauseBusy, setPauseBusy] = useState(false);
  const [copyMsg, setCopyMsg] = useState<string | null>(null);
  const deliveryPaused = branchRecord.data?.deliveryPaused === true;
  const toggleDeliveryPause = async (pause: boolean) => {
    setPauseBusy(true);
    setErr(null);
    setMsg(null);
    try {
      if (pause) await storeApi.pauseDelivery(branchId);
      else await storeApi.resumeDelivery(branchId);
      setMsg(
        pause
          ? "Delivery is OFF for now. Customers see “Delivery paused — pickup available”. Pickup and dine-in keep working."
          : "Delivery is ON again. Customers can order delivery.",
      );
      await queryClient.invalidateQueries({ queryKey: qk.branch(branchId) });
      await queryClient.invalidateQueries({ queryKey: qk.branches });
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      setPauseBusy(false);
    }
  };
  const [enabled, setEnabled] = useState(false);
  const [fee, setFee] = useState("0");
  const [busy, setBusy] = useState(false);
  // "saved — customers see it now" only after a save this visit;
  // before that the status is neutral pristine words.
  const [savedThisVisit, setSavedThisVisit] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const saved = settings.data;
  const initializedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!saved || initializedFor.current === branchId) return;
    initializedFor.current = branchId;
    setEnabled(saved.enabled);
    setFee(String(saved.deliveryFeeAmount ?? 0));
  }, [saved, branchId]);

  const dirty =
    mode !== "zones" &&
    !!saved &&
    initializedFor.current === branchId &&
    (enabled !== saved.enabled || fee !== String(saved.deliveryFeeAmount ?? 0));
  useEffect(() => {
    onDirtyChange?.(dirty);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- report value only
  }, [dirty]);
  // Standalone (Delivery area) this form guards leaving itself;
  // embedded, the branch workspace owns the per-part guard.
  const unsavedDialog = useUnsavedGuard(dirty && !busy, !embedded);
  useEffect(
    () => () => onDirtyChange?.(false),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- unmount only
    [],
  );

  if (settings.isLoading) return <SkeletonPage />;
  if (settings.isError || !saved)
    return (
      <ErrorState
        message={`Delivery on/off & fee could not be loaded, so it is not shown for editing. ${problemMessage(settings.error)}`}
        onRetry={() => void settings.refetch()}
      />
    );

  const notInPlan = plan.known && !plan.has("ordering.delivery");
  // Contextual visibility: delivery not in the plan and currently off
  // means no ordinary form at all — this surface is only reached by
  // attempt (typed search / deep link) and explains instead. Delivery
  // already ON without the entitlement keeps its form so it can be
  // turned off (grandfathered), with the note below.
  if (notInPlan && !saved.enabled) {
    return (
      <NotInPlanExplain
        title="Delivery settings is not in your plan"
        body="Your plan does not include delivery ordering, so delivery on/off, the fee and delivery areas are not shown. Customers can still order in the ways your plan includes."
      />
    );
  }
  const hasActiveZone = (saved.zones ?? []).some((z) => z.isActive);

  const save = async () => {
    const problem = amountError("delivery fee", fee);
    if (problem) {
      setErr(problem);
      setMsg(null);
      return;
    }
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      // Geometry fields echo the saved values unchanged: areas are
      // managed in the zone list below, never through this save.
      await deliveryApi.updateSettings(branchId, {
        enabled,
        deliveryFeeAmount: Number(fee),
        deliveryRadiusKm: saved.deliveryRadiusKm,
        deliveryAreaType: saved.deliveryAreaType,
        deliveryPolygon: saved.deliveryPolygon,
      });
      setSavedThisVisit(true);
      setMsg("Delivery on/off & fee saved.");
      await queryClient.invalidateQueries({ queryKey: qk.deliverySettings(branchId) });
      await queryClient.invalidateQueries({ queryKey: qk.branches });
      await queryClient.invalidateQueries({ queryKey: qk.branch(branchId) });
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SectionCard ariaLabel="Delivery on/off & fee">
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
      {!canManageHere && !readOnly ? (
        <p className="mb-3 text-sm text-muted" role="note">
          You can see delivery settings for this branch, but changing them
          needs the shop owner or this branch&apos;s manager.
        </p>
      ) : null}

      {mode !== "zones" ? (
      <>
      <Switch
        checked={enabled}
        disabled={busy || effectiveReadOnly || (notInPlan && !enabled)}
        onChange={setEnabled}
        label="Delivery — you deliver to the customer"
        layout="label-track-word"
        wordAfter={enabled ? "On" : "Off"}
      />
      {saved.enabled ? (
        <div className="mt-3 rounded-control border border-line bg-bg/40 px-3 py-2.5">
          <Switch
            checked={!deliveryPaused}
            disabled={busy || pauseBusy || effectiveReadOnly}
            onChange={(on) => void toggleDeliveryPause(!on)}
            label={deliveryPaused ? "Delivery is OFF" : "Delivery is ON"}
            layout="label-track-word"
            wordAfter={deliveryPaused ? "Off" : "On"}
          />
          <p className="mt-1 text-sm text-muted">
            {deliveryPaused
              ? "Delivery paused — pickup available. Pickup and dine-in are separate and keep working."
              : "Customers can order delivery. Pickup and dine-in are separate. Turn this off to pause delivery only."}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              className="min-h-touch lg:min-h-[42px]"
              onClick={() => {
                const areas = (saved.zones ?? []).filter((z) => z.isActive).map((z) => z.name);
                const text = [
                  `Delivery from ${branchName ?? "our branch"}: fee ${currencyLabel()} ${saved.deliveryFeeAmount}.`,
                  areas.length ? `Areas: ${areas.join(", ")}.` : "Ask us if we deliver to your area.",
                  deliveryPaused ? "Delivery is paused right now — pickup is available." : "Order delivery or pickup.",
                ].join(" ");
                const done = () => setCopyMsg("Copied. Paste it in your WhatsApp reply.");
                if (navigator.clipboard?.writeText) {
                  void navigator.clipboard.writeText(text).then(done).catch(() => setCopyMsg(text));
                } else {
                  setCopyMsg(text);
                }
              }}
            >
              <Copy className="h-4 w-4 text-brand" aria-hidden /> Copy delivery info for customer
            </Button>
            <span className="text-[13px] text-muted">Fee + areas in one message — paste in WhatsApp reply.</span>
          </div>
          {copyMsg ? (
            <p className="mt-2 break-words rounded-control bg-brand-soft/60 px-3 py-2 text-sm font-medium" role="status">
              {copyMsg}
            </p>
          ) : null}
        </div>
      ) : null}
      {notInPlan ? (
        <p className="mt-1 text-sm text-muted">
          Delivery is not in your plan. It is on now — you can turn it off, but you cannot turn it on again with your plan.{" "}
          <Link className="font-semibold text-brand" to="/app/subscription">
            See plans
          </Link>
        </p>
      ) : null}

      {/* Branch pin + fee one row (prototype): pin truth, one flat
          fee, save — wraps cleanly on phone. */}
      <div className="mt-2 flex flex-wrap items-end gap-x-4 gap-y-2">
        <p className="flex min-h-touch items-center gap-1.5 text-sm text-muted lg:min-h-button">
          <MapPin className="h-4 w-4 shrink-0 text-brand" aria-hidden />
          {saved.branchLatitude != null && saved.branchLongitude != null
            ? <span><strong className="text-ink">{branchName ?? "Branch"} pin</strong> is set — circles measure from it.</span>
            : <span><strong className="text-ink">No branch pin yet</strong> — put the pin on your branch in its Address part.</span>}
        </p>
        <div className="w-52 max-w-full">
          <Field label={`Delivery fee (${currencyLabel()})`} htmlFor="deliveryFee" example="150" helper="Charged on every delivery order. Write 0 for free delivery.">
            <Input
              id="deliveryFee"
              type="text"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={fee}
              onChange={(e) => setFee(e.target.value)}
              disabled={busy || effectiveReadOnly}
            />
          </Field>
        </div>
        {!effectiveReadOnly ? (
          <div className="flex flex-wrap items-center gap-3 pb-1">
            <Button className="w-full sm:w-auto" size="lg" disabled={busy || !dirty} onClick={() => void save()}>
              {busy ? "Saving…" : "Save delivery on/off & fee"}
            </Button>
            <SaveStatus state={busy ? "saving" : dirty ? "unsaved" : savedThisVisit ? "saved" : "pristine"} what="Delivery settings" model="live-now" />
          </div>
        ) : null}
      </div>

      {enabled && !hasActiveZone ? (
        <p className="mt-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          Delivery is on but no delivery area is on yet. Start with a circle — how far you
          deliver from your branch pin —{" "}
          {mode === "all" ? (
            "add an area below"
          ) : branchId ? (
            <Link to={`/app/store/branches/${branchId}/ordering#part-delivery`} className="font-semibold underline">
              add an area in Branch → Delivery areas
            </Link>
          ) : (
            "add an area in your branch's Delivery areas part"
          )}
          , or the branch cannot open and customers cannot order delivery.
        </p>
      ) : null}
      {hasActiveZone ? (
        <p className="mt-3 rounded-control bg-brand-soft/60 px-3 py-2 text-sm font-medium text-ink" role="note">
          Customers must add a pin and address at checkout so you can check they are in the delivery area.
        </p>
      ) : null}

      {mode === "settings" ? (
        <p className="mt-3 text-sm text-muted">
          Delivery areas for this branch are drawn on its{" "}
          <Link className="font-semibold text-brand" to={`/app/store/branches/${branchId}/ordering#part-delivery`}>
            branch page — Delivery areas
          </Link>
          .
        </p>
      ) : null}
      </>
      ) : null}
      {unsavedDialog}
      {mode !== "settings" ? (
      <DeliveryZones
        branchId={branchId}
        branchName={branchName}
        branchLatitude={saved.branchLatitude}
        branchLongitude={saved.branchLongitude}
        savedFeeAmount={saved.deliveryFeeAmount}
        readOnly={effectiveReadOnly}
      />
      ) : null}
    </SectionCard>
  );
}
