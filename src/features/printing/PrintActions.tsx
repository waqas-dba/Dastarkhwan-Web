import { useState } from "react";
import { ChefHat, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { problemMessage } from "@/components/shared";
import { usePermissions } from "@/lib/auth/useSession";
import { PERM } from "@/lib/permissions";
import { ordersApi, type KitchenOrder } from "@/features/orders/api";
import { PRINT_POLICY_DEGRADED_NOTE, useBranchPrintPolicy } from "./api";
import { printKitchenTicketFromQueue, printKitchenTicketFromReceipt } from "./kitchenTicketHtml";
import { usePrinterPrefs } from "./printerPrefs";
import { printReceipt } from "./receiptHtml";

/**
 * Print actions at the consuming surfaces (audit §6). Permission-true:
 * a button is hidden (never disabled) when the branch policy turns
 * that document off or the person lacks the permission in the
 * ORDER's branch. Printing is read-only — it fetches the receipt
 * snapshot and opens the browser print window; it never changes
 * order status, creates an order, or claims paper came out.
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
      const receipt = await ordersApi.receipt(orderId);
      if (kind === "receipt") {
        await printReceipt(receipt, policy.settings, prefs.receiptWidthMm);
      } else {
        await printKitchenTicketFromReceipt(receipt, prefs.kitchenWidthMm);
      }
    } catch (e) {
      // A failed snapshot read is a server problem (plain words); a
      // failed print window says nothing was printed. Either way the
      // order is untouched and the same button retries.
      setErr(
        e instanceof Error && e.message.startsWith("print")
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
 *  per branch, not per card) and the error line; this button only
 *  renders the queue snapshot it already holds. */
export function KitchenPrintButton({
  order,
  branchName,
  onError,
}: {
  order: KitchenOrder;
  branchName: string | null;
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
        void printKitchenTicketFromQueue(order, branchName, prefs.kitchenWidthMm)
          .catch(() => onError(PRINT_FAILED))
          .finally(() => setBusy(false));
      }}
    >
      <Printer className="h-5 w-5" aria-hidden />
      {busy ? "Opening print…" : "Print kitchen ticket"}
    </Button>
  );
}
