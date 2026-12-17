import { useEffect, useRef, useState } from "react";
import { PERM } from "@/lib/permissions";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bike } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { SkeletonPage } from "@/components/ui/misc";
import {
  ConfirmDialog,
  ErrorState,
  Field,
  PageHeader,
  ScopeBanner,
  SectionCard,
  SuccessNote,
  problemMessage,
} from "@/components/shared";
import { qk } from "@/lib/api/queryKeys";
import { money } from "@/lib/format";
import { usePermissions } from "@/lib/auth/useSession";
import { useBusyGuard } from "@/features/catalog/catalogUi";
import { useUnsavedGuard } from "@/components/shared/unsavedGuard";
import { storeApi } from "./api";
import { PaymentTab } from "./BranchDetailPage";
import { percentError } from "./validate";
import type { StoreTabPageProps } from "./storeTabs";

/**
 * Orders & payments (redesign P4): store-wide tax / service charge /
 * discount-approval threshold, plus per-branch payment ways. Delivery fee
 * and area stay in the Delivery module — linked, never duplicated.
 * The backend calculates every order; the example below is display only.
 */
export default function OrdersPaymentsPage({ embedded = false, onDirtyChange }: StoreTabPageProps = {}) {
  const queryClient = useQueryClient();
  const { canTenant } = usePermissions();
  const canManage = canTenant(PERM.storeManage);
  const { busy, guard } = useBusyGuard();
  const [params, setParams] = useSearchParams();
  const store = useQuery({ queryKey: qk.store, queryFn: storeApi.getStore });
  const branches = useQuery({ queryKey: qk.branches, queryFn: storeApi.listBranches });
  const [form, setForm] = useState({ tax: "", service: "", threshold: "" });
  const [baseline, setBaseline] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirmMoney, setConfirmMoney] = useState(false);
  const initializedFor = useRef<string | null>(null);
  const dirty = baseline !== "" && JSON.stringify(form) !== baseline;
  // The per-branch payment-ways sub-form is part of this tab: its dirty
  // state aggregates into the tab's, so the workspace marker/guard and
  // the standalone guard both cover it.
  const [paymentDirty, setPaymentDirty] = useState(false);
  const anyDirty = dirty || paymentDirty;
  const unsavedDialog = useUnsavedGuard(anyDirty && !busy, !embedded);
  useEffect(() => {
    onDirtyChange?.(anyDirty);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- report value only
  }, [anyDirty]);

  useEffect(() => {
    if (!store.data) return;
    if (initializedFor.current === store.data.id && dirty) return;
    const next = {
      tax: String(store.data.taxRatePercent ?? 0),
      service: String(store.data.serviceChargeRatePercent ?? 0),
      threshold:
        store.data.discountApprovalThresholdPercent == null
          ? ""
          : String(store.data.discountApprovalThresholdPercent),
    };
    setForm(next);
    setBaseline(JSON.stringify(next));
    initializedFor.current = store.data.id;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.data]);

  if (store.isLoading || branches.isLoading) return <SkeletonPage />;
  if (store.isError || !store.data)
    return <ErrorState message={problemMessage(store.error)} onRetry={() => void store.refetch()} />;
  if (branches.isError || !branches.data)
    return <ErrorState message={problemMessage(branches.error)} onRetry={() => void branches.refetch()} />;

  const s = store.data;
  const currency = s.defaultCurrency;
  const branchItems = branches.data.items;
  const wantedBranchId = params.get("branchId");
  const branchId =
    (wantedBranchId && branchItems.some((b) => b.id === wantedBranchId) ? wantedBranchId : null) ??
    branchItems.find((b) => b.isMain)?.id ?? branchItems[0]?.id ?? "";
  const branch = branchItems.find((b) => b.id === branchId);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setErr(null);
    setMsg(null);
    try {
      await fn();
      setMsg(ok);
      await queryClient.invalidateQueries({ queryKey: qk.store });
      await queryClient.invalidateQueries({ queryKey: qk.branches });
      if (branchId) await queryClient.invalidateQueries({ queryKey: qk.branch(branchId) });
    } catch (e) {
      setErr(e instanceof Error && !(e as { code?: unknown }).code ? e.message : problemMessage(e));
    }
  };
  const guardedRun = (fn: () => Promise<unknown>, ok: string) => guard(() => run(fn, ok));

  const saveMoney = () => {
    const problem =
      percentError("tax percent", form.tax) ??
      percentError("service charge percent", form.service) ??
      percentError("large-discount approval percent", form.threshold, true);
    if (problem) {
      setErr(problem);
      return;
    }
    setConfirmMoney(true);
  };
  const doSaveMoney = () =>
    guardedRun(async () => {
      const steps: [string, () => Promise<unknown>][] = [
        ["tax percent", () => storeApi.setTax(Number(form.tax))],
        ["service charge percent", () => storeApi.setServiceCharge(Number(form.service))],
        [
          "large-discount approval percent",
          () => storeApi.setDiscountThreshold(form.threshold.trim() === "" ? null : Number(form.threshold)),
        ],
      ];
      for (const [label, step] of steps) {
        try {
          await step();
        } catch (e) {
          throw new Error(
            `The ${label} could not be saved: ${problemMessage(e)} Settings before it in this list were saved; please fix this one and save again.`,
          );
        }
      }
      setBaseline(JSON.stringify(form));
    }, "Money settings saved. They apply to new orders only.");

  const taxNum = Number(form.tax) || 0;
  const serviceNum = Number(form.service) || 0;

  return (
    <div>
      {embedded ? (
        <p className="mb-3 text-sm text-muted">
          Tax and charges for the whole shop, and how customers pay at each branch.
        </p>
      ) : (
        <PageHeader title="Orders & payments" subtitle="Tax and charges for the whole shop, and how customers pay at each branch." />
      )}
      {msg ? (
        <div className="mb-4">
          <SuccessNote>{msg}</SuccessNote>
        </div>
      ) : null}
      {err ? (
        <div className="mb-4">
          <ErrorState message={err} />
        </div>
      ) : null}

      <ScopeBanner scope="shop" />
      <SectionCard title="Tax and charges">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Tax percent" htmlFor="tax" helper="Added to new orders only.">
            <Input id="tax" type="number" inputMode="decimal" min={0} max={100} step="0.01" value={form.tax} onChange={set("tax")} disabled={!canManage} />
          </Field>
          <Field label="Service charge percent" htmlFor="serviceCharge" helper="Added to new orders only.">
            <Input id="serviceCharge" type="number" inputMode="decimal" min={0} max={100} step="0.01" value={form.service} onChange={set("service")} disabled={!canManage} />
          </Field>
          <Field label="Large discount needs approval above %" htmlFor="threshold" optional helper="Leave empty for no limit. Discounts bigger than this need a person with approval permission.">
            <Input id="threshold" type="number" inputMode="decimal" min={0} max={100} step="0.01" value={form.threshold} onChange={set("threshold")} disabled={!canManage} />
          </Field>
        </div>
        <p className="mb-3 rounded-control bg-brand-soft/60 px-3 py-2 text-sm text-ink" role="note">
          Example only: on a {money(1000, currency)} order, tax adds {money((1000 * taxNum) / 100, currency)} and
          service charge adds {money((1000 * serviceNum) / 100, currency)}. The shop system works out every
          real order — changing these never changes orders already placed.
        </p>
        {canManage ? (
          <Button variant="outline" disabled={busy || !dirty} onClick={saveMoney}>
            {busy ? "Saving…" : "Save money settings"}
          </Button>
        ) : null}
      </SectionCard>

      {branchItems.length > 1 ? (
        <Field label="Branch" htmlFor="payBranch">
          <Select
            id="payBranch"
            value={branchId}
            onChange={(e) =>
              setParams((prev) => {
                const next = new URLSearchParams(prev);
                next.set("branchId", e.target.value);
                return next;
              })
            }
          >
            {branchItems.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
                {b.isMain ? " (main branch)" : ""}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}

      {branch ? (
        <>
          <ScopeBanner scope={branch.name} />
          <PaymentTab
            b={branch}
            canManage={canManage}
            run={guardedRun}
            embedded={embedded}
            onDirtyChange={setPaymentDirty}
          />
          <p className="mt-4 text-sm text-muted">
            <Bike className="me-1 inline h-4 w-4" aria-hidden />
            Delivery fee and area for this branch are set in{" "}
            <Link className="font-semibold text-brand" to={`/app/delivery?tab=settings&branchId=${branch.id}`}>
              Delivery settings
            </Link>
            .
          </p>
        </>
      ) : (
        <p className="text-sm text-muted">Add a branch first — payment ways are set per branch.</p>
      )}

      <ConfirmDialog
        open={confirmMoney}
        title="Save money settings?"
        body="Tax and service charge changes apply to new orders only. Orders already placed keep their totals."
        confirmLabel="Yes, save"
        busy={busy}
        onClose={() => setConfirmMoney(false)}
        onConfirm={() => {
          setConfirmMoney(false);
          void doSaveMoney();
        }}
      />
      {unsavedDialog}
    </div>
  );
}
