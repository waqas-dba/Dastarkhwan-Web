import { useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { resolveBack } from "@/lib/navigation/origin";
import { PERM } from "@/lib/permissions";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SkeletonPage } from "@/components/ui/misc";
import { ErrorState, problemMessage, SectionCard } from "@/components/shared";
import { OrderStatusBadge, PaymentStatusBadge } from "@/components/shared/StatusBadge";
import { formatDateTime, pkr } from "@/lib/format";
import { enumName } from "@/lib/utils";
import { DISCOUNT_TYPE, PAYMENT_INTENT } from "@/lib/enums";
import { orderChannelLabel, orderTypeLabel, paymentStatusLabel } from "./model";
import { usePermissions } from "@/lib/auth/useSession";
import { storeApi } from "@/features/store-admin/api";
import { ordersApi } from "./api";
import { DealComponentsLine } from "./DealComponents";
import { PRINT_POLICY_DEGRADED_NOTE, printingApi, useBranchPrintPolicy } from "@/features/printing/api";
import { printingFlagMessage, usePrintingFlag } from "@/features/printing/printingFlag";
import { usePrinterPrefs } from "@/features/printing/printerPrefs";
import { printReceiptDocument } from "@/features/printing/receiptHtml";
import { PrintWindowUnavailableError } from "@/features/printing/printDocument";
import { sentToPrintWindowNote } from "@/features/printing/PrintActions";

const INTENT_LABEL: Record<string, string> = {
  CashAtCounter: "Cash at the counter",
  CashOnDelivery: "Cash on delivery",
  ManualTransfer: "Bank transfer",
};

/** Itemized bill / receipt from the backend's receipt projection (M11:
 *  rates, refunded, still-to-pay, payments, payment intent — so a bill
 *  never claims paid-in-full after a refund). "Print bill" renders the
 *  thermal customer receipt in a hidden iframe (printer MVP): the app
 *  shell never prints, the discount reason and prep notes never reach
 *  paper, and printing never changes the order. */
export default function ReceiptPage() {
  const { id = "" } = useParams();
  const location = useLocation();
  const back = resolveBack(location.state, location.pathname, { to: `/app/orders/${id}`, label: "order" });
  const { can, canInBranch } = usePermissions();
  const receipt = useQuery({ queryKey: ["orders", id, "receipt"], queryFn: () => ordersApi.receipt(id) });
  const store = useQuery({
    queryKey: ["store"],
    queryFn: storeApi.getStore,
    enabled: can(PERM.storeView),
  });
  const branchId = receipt.data?.branchId ?? "";
  const canPrint = !!branchId && canInBranch(PERM.ordersView, branchId);
  const printPolicy = useBranchPrintPolicy(branchId, canPrint);
  // printing.enabled release flag, ANDed with permission + branch
  // policy: the bill itself always shows; only the print document
  // action is gated (server re-checks on the document read).
  const printingFlag = usePrintingFlag();
  const { prefs } = usePrinterPrefs();
  const [printBusy, setPrintBusy] = useState(false);
  const [printErr, setPrintErr] = useState<string | null>(null);
  const [printNote, setPrintNote] = useState<string | null>(null);
  if (receipt.isLoading) return <SkeletonPage />;
  if (receipt.isError || !receipt.data)
    return <ErrorState message={problemMessage(receipt.error)} onRetry={() => void receipt.refetch()} />;
  const r = receipt.data;
  const discountKind = enumName(r.discountType, DISCOUNT_TYPE);
  const showPrintBill =
    canPrint &&
    !printPolicy.isLoading &&
    printingFlag.state !== "loading" &&
    printPolicy.settings.receiptPrintingEnabled;
  const flagOff = !printingFlag.enabled;
  const flagMessage = printingFlagMessage(printingFlag.state);
  const doPrint = async () => {
    if (printBusy || flagOff) return;
    setPrintBusy(true);
    setPrintErr(null);
    setPrintNote(null);
    try {
      const doc = await printingApi.getReceiptDocument(id);
      await printReceiptDocument(doc, prefs.receiptWidthMm);
      setPrintNote(sentToPrintWindowNote("Receipt"));
    } catch (e) {
      // A kill landing after load refuses here in plain words;
      // re-read the verdict so the button state catches up.
      if (!(e instanceof PrintWindowUnavailableError)) printingFlag.refetch();
      setPrintErr(
        e instanceof PrintWindowUnavailableError
          ? "The print window could not be opened. Nothing was printed — please try again."
          : problemMessage(e),
      );
    } finally {
      setPrintBusy(false);
    }
  };
  return (
    <div>
      <div className="no-print mb-4 flex items-center justify-between">
        <Link to={back.to} state={back.state} className="inline-flex min-h-touch items-center gap-1 font-semibold text-brand">
          <ArrowLeft className="h-5 w-5" aria-hidden /> Back to {back.label}
        </Link>
        {/* Hidden while the branch print policy or the printing flag
            verdict loads — same convention as order detail (review
            F-4a): no disabled placeholder for an action that may not
            exist. Flag off / unchecked: disabled with the reason
            below, never a dead click. */}
        {showPrintBill ? (
          <Button
            className="min-h-touch lg:min-h-control"
            disabled={printBusy || flagOff}
            onClick={() => void doPrint()}
          >
            <Printer className="h-5 w-5" aria-hidden />
            {printBusy ? "Opening print…" : "Print bill"}
          </Button>
        ) : null}
      </div>
      {showPrintBill && flagOff && flagMessage ? (
        <p className="no-print mb-3 text-sm text-muted" role="note">
          {flagMessage}
        </p>
      ) : null}
      {printPolicy.degraded && canPrint && !flagOff ? (
        <p className="no-print mb-3 text-sm text-muted" role="note">
          {PRINT_POLICY_DEGRADED_NOTE}
        </p>
      ) : null}
      {printNote ? (
        <p className="no-print mb-3 text-sm font-medium text-ink" role="note">
          {printNote}
        </p>
      ) : null}
      {printErr ? (
        <div className="no-print mb-3">
          <ErrorState message={printErr} />
        </div>
      ) : null}
      <SectionCard variant="stat" className="mx-auto max-w-md mb-0">
        <h1 className="text-center text-xl font-bold">{r.storeName ?? store.data?.name ?? r.branchName ?? "Receipt"}</h1>
        {(r.storeName ?? store.data?.name) && r.branchName && r.branchName !== (r.storeName ?? store.data?.name) ? <p className="text-center text-sm text-muted">{r.branchName}</p> : null}
        <p className="text-center text-sm">
          Order <bdi className="font-bold">{r.orderNumber}</bdi> · {formatDateTime(r.createdAtUtc)}
        </p>
        <p className="mb-2 text-center text-sm text-muted">
          {r.customerName} · <bdi>{r.customerPhone}</bdi> · {orderTypeLabel(r.orderType)} · {orderChannelLabel(r.channel)}
        </p>
        <div className="no-print mb-3 flex justify-center gap-2">
          <OrderStatusBadge status={r.status} />
          <PaymentStatusBadge status={r.paymentStatus} />
        </div>
        {r.tableName ? (
          <p className="mb-2 text-center text-lg font-extrabold">
            Dine-in · {r.tableName}
            {r.sectionName && r.sectionName !== r.tableName ? ` · ${r.sectionName}` : ""}
          </p>
        ) : null}
        {r.deliveryAddress ? <p className="mb-2 text-sm">Deliver to: {r.deliveryAddress}</p> : null}
        {r.deliveryInstructions ? <p className="mb-2 text-sm">Delivery instructions: {r.deliveryInstructions}</p> : null}
        {r.notes ? <p className="mb-2 text-sm">Note: {r.notes}</p> : null}
        {(r.items ?? []).length === 0 ? (
          <p className="py-3 text-base text-muted">No items on this bill.</p>
        ) : null}
        <ul className="divide-y divide-line">
          {(r.items ?? []).map((item, i) => (
            <li key={item.id ?? i} className="py-2">
              <div className="flex justify-between">
                <span>
                  {item.quantity} × {item.productName}
                  {item.variantName ? ` (${item.variantName})` : ""}
                  <span className="block text-sm text-muted">{pkr(item.unitPrice)} each</span>
                </span>
                <bdi>{pkr(item.lineTotal)}</bdi>
              </div>
              <DealComponentsLine item={item} mode="contents" />
              {(item.modifiers ?? []).length > 0 ? (
                <p className="text-sm text-muted">
                  {item.modifiers.map((m) => `${m.modifierName}${m.priceDelta > 0 ? ` +${pkr(m.priceDelta)}` : ""}`).join(", ")}
                </p>
              ) : null}
              {item.notes ? <p className="text-sm text-muted">Note: {item.notes}</p> : null}
            </li>
          ))}
        </ul>
        <dl className="mt-4 space-y-1 border-t border-line pt-3">
          <div className="flex justify-between"><dt>Items total</dt><dd>{pkr(r.subtotal)}</dd></div>
          {r.discountAmount > 0 ? (
            <div className="flex justify-between">
              <dt>
                Discount
                {discountKind === "Percent" ? ` (${r.discountValue}%)` : discountKind === "FixedAmount" ? ` (${pkr(r.discountValue)} off)` : ""}
                {r.discountReason ? ` — ${r.discountReason}` : ""}
              </dt>
              <dd>−{pkr(r.discountAmount)}</dd>
            </div>
          ) : null}
          {r.taxAmount > 0 ? <div className="flex justify-between"><dt>Tax ({r.taxRatePercent}%)</dt><dd>{pkr(r.taxAmount)}</dd></div> : null}
          {r.serviceChargeAmount > 0 ? (
            <div className="flex justify-between"><dt>Service charge ({r.serviceChargeRatePercent}%)</dt><dd>{pkr(r.serviceChargeAmount)}</dd></div>
          ) : null}
          {r.deliveryCharge > 0 ? <div className="flex justify-between"><dt>Delivery</dt><dd>{pkr(r.deliveryCharge)}</dd></div> : null}
          <div className="flex justify-between text-base font-bold"><dt>Total</dt><dd>{pkr(r.total)}</dd></div>
          <div className="flex justify-between"><dt>Paid</dt><dd>{pkr(r.amountPaid)}</dd></div>
          {r.amountRefunded > 0 ? (
            <div className="flex justify-between"><dt>Refunded</dt><dd>−{pkr(r.amountRefunded)}</dd></div>
          ) : null}
          <div className="flex justify-between font-semibold"><dt>Still to pay</dt><dd>{pkr(r.outstandingAmount)}</dd></div>
        </dl>
        {r.paymentIntent != null && r.outstandingAmount > 0 ? (
          <p className="mt-3 text-sm">
            <span className="font-semibold">To pay:</span>{" "}
            {INTENT_LABEL[enumName(r.paymentIntent, PAYMENT_INTENT)] ?? enumName(r.paymentIntent, PAYMENT_INTENT)}
          </p>
        ) : null}
        {(r.payments ?? []).length > 0 ? (
          <div className="mt-3 border-t border-line pt-2">
            <h2 className="text-sm font-semibold">Payments</h2>
            <ul className="space-y-1 text-sm">
              {r.payments.map((p) => (
                <li key={p.id} className="flex justify-between gap-2">
                  <span>
                    {Number(p.method) === 0 ? "Cash" : "Bank transfer"} · {paymentStatusLabel(p.status)} · {formatDateTime(p.createdAtUtc)}
                    {p.reference ? ` · Ref: ${p.reference}` : ""}
                  </span>
                  <bdi>{pkr(p.amount)}</bdi>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <p className="mt-4 text-center text-sm text-muted">Thank you!</p>
      </SectionCard>
    </div>
  );
}
