import { useState } from "react";
import { ChefHat, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { problemMessage } from "@/components/shared";
import { usePermissions } from "@/lib/auth/useSession";
import { PERM } from "@/lib/permissions";
import type { KitchenOrder } from "@/features/orders/api";
import {
  PRINT_POLICY_DEGRADED_NOTE,
  printingApi,
  useBranchPrintPolicy,
} from "./api";
import { printKitchenTicketDocument } from "./kitchenTicketHtml";
import { usePrinterPrefs } from "./printerPrefs";
import { printReceiptDocument } from "./receiptHtml";
import { PrintWindowUnavailableError } from "./printDocument";

/**
 * Print actions at the consuming surfaces (audit §6). Permission-true:
 * a button is hidden (never disabled) when the branch policy turns
 * that document off or the person lacks the permission in the
 * ORDER's branch. Printing is read-only — it fetches the Printing
 * module's document (D-173) and opens the browser print window; it
 * never changes order status, creates an order, or claims paper
 * came out.
 */

const PRINT_FAILED =
  "The print window could not be opened. Nothing was printed — please try again.";

export function OrderPrintButtons({
  orderId,
  branchId,
}: {
  orderId: string;
  branchId: string;
}) {
  const { canInBranch } = usePermissions();
  const canPrint = canInBranch(PERM.ordersView, branchId);
  const policy = useBranchPrintPolicy(branchId, canPrint);
  const { prefs } = usePrinterPrefs();
  const [busy, setBusy] = useState<"receipt" | "kitchen" | null>(null);
  const [err, setErr] = useState<string | null>(null);

  if (!canPrint || policy.isLoading) return null;
  const showReceipt = policy.settings.receiptPrintingEnabled;
  const showKitchen = policy.settings.kitchenPrintingEnabled;
  if (!showReceipt && !showKitchen && !policy.degraded) return null;

  const print = async (kind: "receipt" | "kitchen") => {
    if (busy) return;
    setBusy(kind);
    setErr(null);
    try {
      if (kind === "receipt") {
        const doc = await printingApi.getReceiptDocument(orderId);
        await printReceiptDocument(doc, prefs.receiptWidthMm);
      } else {
        const doc = await printingApi.getKitchenDocument(orderId);
        await printKitchenTicketDocument(doc, prefs.kitchenWidthMm);
      }
    } catch (e) {
      // A failed snapshot read is a server problem (plain words); a
      // failed print window says nothing was printed. Either way the
      // order is untouched and the same button retries.
      setErr(
        e instanceof PrintWindowUnavailableError
          ? PRINT_FAILED
          : problemMessage(e),
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col items-stretch gap-1 sm:items-end">
      <div className="flex flex-wrap gap-2">
        {showReceipt ? (
          <Button
            variant="outline"
            className="min-h-touch lg:min-h-control"
            disabled={busy !== null}
            onClick={() => void print("receipt")}
          >
            <Printer className="h-5 w-5" aria-hidden />
            {busy === "receipt" ? "Opening print…" : "Print receipt"}
          </Button>
        ) : null}
        {showKitchen ? (
          <Button
            variant="outline"
            className="min-h-touch lg:min-h-control"
            disabled={busy !== null}
            onClick={() => void print("kitchen")}
          >
            <ChefHat className="h-5 w-5" aria-hidden />
            {busy === "kitchen" ? "Opening print…" : "Print kitchen ticket"}
          </Button>
        ) : null}
      </div>
      {policy.degraded ? (
        <p className="max-w-sm text-xs text-muted" role="note">
          {PRINT_POLICY_DEGRADED_NOTE}
        </p>
      ) : null}
      {err ? (
        <p className="max-w-sm text-sm font-medium text-danger" role="alert">
          {err}
        </p>
      ) : null}
    </div>
  );
}

/** Kitchen-board card action. The board owns the policy read (once
 *  per branch, not per card) and the error line; this button fetches
 *  the Printing kitchen document by order id (D-173) — the real
 *  kitchen.view-only path, with branch timezone and prep notes from
 *  the order snapshot. A failed fetch is a plain error through
 *  onError, never a silent fallback to the queue snapshot. */
export function KitchenPrintButton({
  order,
  onError,
}: {
  order: KitchenOrder;
  /** Kept for caller compatibility; the document carries the branch
   *  name from the order snapshot. */
  branchName?: string | null;
  onError: (message: string) => void;
}) {
  const { prefs } = usePrinterPrefs();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="outline"
      className="mt-2 min-h-touch w-full"
      disabled={busy}
      aria-label={`Print kitchen ticket for order ${order.orderNumber}`}
      onClick={() => {
        if (busy) return;
        setBusy(true);
        void (async () => {
          const doc = await printingApi.getKitchenDocument(order.id);
          await printKitchenTicketDocument(doc, prefs.kitchenWidthMm);
        })()
          .catch((e: unknown) =>
            onError(
              e instanceof PrintWindowUnavailableError
                ? PRINT_FAILED
                : problemMessage(e),
            ),
          )
          .finally(() => setBusy(false));
      }}
    >
      <Printer className="h-5 w-5" aria-hidden />
      {busy ? "Opening print…" : "Print kitchen ticket"}
    </Button>
  );
}
