import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { SkeletonPage, Switch } from "@/components/ui/misc";
import { Field, ErrorState, SuccessNote, problemMessage } from "@/components/shared";
import { qk } from "@/lib/api/queryKeys";
import { storeApi } from "@/features/store-admin/api";
import { usePlanEntitlements } from "@/features/store-admin/planEntitlements";
import { deliveryApi } from "./api";
import { DeliveryZones } from "./DeliveryZones";
import { amountError } from "@/features/store-admin/validate";

/**
 * Delivery settings for one branch (store.manage): on/off, the flat fee,
 * and the branch's delivery areas (zones — many per branch, each drawn
 * or a distance around the branch pin). This is the ONLY place these are
 * set; branch pages link here.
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
  const [busy, setBusy] = useState(false);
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

  if (settings.isLoading) return <SkeletonPage />;
  if (settings.isError || !saved)
    return (
      <ErrorState
        message={`Delivery settings could not be loaded, so they are not shown for editing. ${problemMessage(settings.error)}`}
        onRetry={() => void settings.refetch()}
      />
    );

  const notInPlan = plan.known && !plan.has("ordering.delivery");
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
      setMsg("Delivery settings saved.");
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
        <p className="mt-1 text-sm text-muted">
          Delivery is not in your plan — it cannot be turned on.{" "}
          <Link className="font-semibold text-brand" to="/app/subscription">
            See plans
          </Link>
        </p>
      ) : null}

      <div className="mt-3 max-w-sm">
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
      </div>

      <Button className="mt-2 w-full sm:w-auto" size="lg" disabled={busy} onClick={() => void save()}>
        {busy ? "Please wait…" : "Save delivery settings"}
      </Button>

      {enabled && !hasActiveZone ? (
        <p className="mt-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          Delivery is on but no delivery area is on — add an area below, or the branch cannot
          open and customers cannot order delivery.
        </p>
      ) : null}
      {hasActiveZone ? (
        <p className="mt-3 rounded-control bg-brand-soft/60 px-3 py-2 text-sm font-medium text-ink" role="note">
          Because a delivery area is set, customers ordering delivery must add a location pin at
          checkout so the shop can check they are inside your delivery area. Their written address
          is always required too.
        </p>
      ) : null}

      <DeliveryZones
        branchId={branchId}
        branchLatitude={saved.branchLatitude}
        branchLongitude={saved.branchLongitude}
      />
    </section>
  );
}
