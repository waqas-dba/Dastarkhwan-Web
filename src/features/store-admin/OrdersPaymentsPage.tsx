import { useEffect, useRef, useState } from "react";
import { PERM } from "@/lib/permissions";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bike } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { SkeletonPage } from "@/components/ui/misc";
import {
  ConfirmDialog,
  ErrorState,
  ErrorSummary,
  Field,
  PageHeader,
  SaveStatus,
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
import { EditedBranchNote, useSyncedBranchPicker } from "@/lib/branch/branchPicker";

/**
 * Money settings split by scope (admin IA): tax / service charge /
 * discount-approval threshold are whole-shop and live in
 * Settings > My shop (mode="tax"); payment ways are per-branch and
 * live on the branch page (mode="branch-payments", branch fixed).
 * Default renders both (standalone/tests). Delivery on/off + fee live
 * in Shop > Delivery; delivery areas on the branch page.
 * The backend calculates every order; the example below is display only.
 */
export default function OrdersPaymentsPage({ embedded = false, onDirtyChange, fixedBranchId, readOnly = false, mode = "all" }: StoreTabPageProps & { mode?: "all" | "tax" | "branch-payments" } = {}) {
  const queryClient = useQueryClient();
  const { canTenant } = usePermissions();
  const canManage = canTenant(PERM.storeManage) && !readOnly;
  const { busy, guard } = useBusyGuard();
    const store = useQuery({ queryKey: qk.store, queryFn: storeApi.getStore });
  const branches = useQuery({ queryKey: qk.branches, queryFn: storeApi.listBranches });
  const [form, setForm] = useState({ tax: "", service: "", threshold: "" });
  const [baseline, setBaseline] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirmMoney, setConfirmMoney] = useState(false);
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({});
  const [savedThisVisit, setSavedThisVisit] = useState(false);
  const initializedFor = useRef<string | null>(null);
  const dirty = baseline !== "" && JSON.stringify(form) !== baseline;
  // The per-branch payment-ways sub-form is part of this tab: its dirty
  // state aggregates into the tab's, so the workspace marker/guard and
  // the standalone guard both cover it.
  const [paymentDirty, setPaymentDirty] = useState(false);
  // B3: one picker source — the picker is the shell working branch
  // (deep link wins on arrival and syncs the shell). Inside a branch
  // workspace tab the branch is fixed and no picker renders.
  const picker = useSyncedBranchPicker(
    (branches.data?.items ?? []).map((b) => ({ id: b.id, name: b.name, isMain: b.isMain })),
    fixedBranchId,
    undefined,
    // Payment ways are per-branch: a switch while they are unsaved is
    // held behind a confirm (whole-shop tax above is not branch-bound
    // and simply stays). PaymentTab is keyed by branch below, so a
    // confirmed switch can never carry branch A's toggles into B.
    { dirty: paymentDirty, dirtyLabel: "payment ways" },
  );
  const anyDirty = (mode !== "branch-payments" && dirty) || (mode !== "tax" && paymentDirty);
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
  const branchId = picker.branchId;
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
    const errors: Record<string, string> = {};
    const tax = percentError("tax percent", form.tax);
    if (tax) errors.tax = tax;
    const service = percentError("service charge percent", form.service);
    if (service) errors.serviceCharge = service;
    const threshold = percentError("large-discount approval percent", form.threshold, true);
    if (threshold) errors.threshold = threshold;
    setFieldErr(errors);
    if (Object.keys(errors).length > 0) return;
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
      const savedSteps: string[] = [];
      for (const [label, step] of steps) {
        try {
          await step();
          savedSteps.push(label);
        } catch (e) {
          throw new Error(
            `The ${label} could not be saved: ${problemMessage(e)} ${savedSteps.length ? `Already saved: ${savedSteps.join(", ")}. ` : "Nothing was saved yet. "}Please fix this one and save again.`,
          );
        }
      }
      setBaseline(JSON.stringify(form));
      setSavedThisVisit(true);
    }, "Tax & charges saved. They apply to new orders only.");

  const taxNum = Number(form.tax) || 0;
  const serviceNum = Number(form.service) || 0;

  return (
    <div>
      {embedded ? (
        <p className="mb-3 text-sm text-muted">
          {mode === "tax"
            ? "Tax, service charge and discount approval — whole shop. Payment ways are per branch, on each branch page."
            : mode === "branch-payments"
              ? "Tax & charges for the whole shop are in Shop overview → Tax & charges."
              : "Tax & charges for the whole shop, and payment ways per branch."}
        </p>
      ) : (
        <PageHeader title="Orders & payments" scope="Whole shop tax; payment ways per branch" subtitle="Tax and charges for the whole shop, and how customers pay at each branch." />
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

      {mode !== "branch-payments" ? (
      <>
      <SectionCard
        title="Tax & charges"
        help="Tax and service charge are added to new orders only. Discount approval means a discount bigger than your limit needs approval before it can be given."
        helpWord
      >
        <ErrorSummary errors={Object.entries(fieldErr).map(([fieldId, message]) => ({ fieldId, message }))} />
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Tax percent" htmlFor="tax" example="5" helper="Added to new orders only." error={fieldErr.tax}>
            <Input id="tax" type="text" inputMode="decimal" min={0} max={100} step="0.01" value={form.tax} onChange={set("tax")} disabled={!canManage} />
          </Field>
          <Field label="Service charge percent" htmlFor="serviceCharge" example="5" helper="Added to new orders only." error={fieldErr.serviceCharge}>
            <Input id="serviceCharge" type="text" inputMode="decimal" min={0} max={100} step="0.01" value={form.service} onChange={set("service")} disabled={!canManage} />
          </Field>
          <Field label="Large discount needs approval above %" htmlFor="threshold" optional example="20" helper="Leave empty for no limit. Larger discounts need approval." error={fieldErr.threshold}>
            <Input id="threshold" type="text" inputMode="decimal" min={0} max={100} step="0.01" value={form.threshold} onChange={set("threshold")} disabled={!canManage} />
          </Field>
        </div>
        <p className="mb-3 rounded-control bg-brand-soft/60 px-3 py-2 text-sm text-ink" role="note">
          Example only: on a {money(1000, currency)} order, tax adds {money((1000 * taxNum) / 100, currency)} and
          service charge adds {money((1000 * serviceNum) / 100, currency)}. The shop system works out every
          real order — changing these never changes orders already placed.
        </p>
        {canManage ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" disabled={busy || !dirty} onClick={saveMoney}>
              {busy ? "Saving…" : "Save Tax & charges"}
            </Button>
            <SaveStatus state={busy ? "saving" : dirty ? "unsaved" : savedThisVisit ? "saved" : "pristine"} what="Tax & charges" />
          </div>
        ) : null}
      </SectionCard>
      </>
      ) : null}

      {mode !== "tax" && !fixedBranchId && branchItems.length > 1 ? (
        <Field label="Editing branch" htmlFor="payBranch">
          <Select
            id="payBranch"
            value={branchId}
            onChange={(e) => picker.pickBranch(e.target.value)}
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

      {mode === "tax" ? null : branch ? (
        <>
          {/* Inside a branch workspace the workspace already banners
              edited branch + scope; in the Shop tab name it here. */}
          {!fixedBranchId ? (
            <>
              <EditedBranchNote editedId={branch.id} editedName={branch.name} />
            </>
          ) : null}
          <PaymentTab
            key={branch.id}
            b={branch}
            canManage={canManage}
            run={guardedRun}
            embedded={embedded}
            onDirtyChange={setPaymentDirty}
          />
          <p className="mt-4 text-sm text-muted">
            <Bike className="me-1 inline h-4 w-4" aria-hidden />
            Delivery on/off, fee and areas for this branch are in{" "}
            <Link className="font-semibold text-brand" to={`/app/store/branches/${branch.id}/ordering#part-delivery`}>
              this branch&apos;s Delivery areas part
            </Link>
            .
          </p>
        </>
      ) : (
        <p className="text-sm text-muted">Add a branch first — payment ways are set per branch.</p>
      )}

      <ConfirmDialog
        open={confirmMoney}
        title="Save Tax & charges?"
        body="These changes apply to new orders only. Orders already placed keep their totals."
        summary={[
          { label: "Tax", from: `${s.taxRatePercent}%`, to: `${form.tax}%` },
          { label: "Service charge", from: `${s.serviceChargeRatePercent}%`, to: `${form.service}%` },
          {
            label: "Discount approval above",
            from: s.discountApprovalThresholdPercent == null ? "No limit" : `${s.discountApprovalThresholdPercent}%`,
            to: form.threshold.trim() === "" ? "No limit" : `${form.threshold}%`,
          },
        ]}
        confirmLabel="Yes, save"
        busy={busy}
        onClose={() => setConfirmMoney(false)}
        onConfirm={() => {
          setConfirmMoney(false);
          void doSaveMoney();
        }}
      />
      {unsavedDialog}
      {picker.switchDialog}
    </div>
  );
}
