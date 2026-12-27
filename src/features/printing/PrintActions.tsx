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
import { printingFlagMessage, usePrintingFlag } from "./printingFlag";
import { usePrinterPrefs } from "./printerPrefs";
import { printReceiptDocument } from "./receiptHtml";
import { PrintWindowUnavailableError } from "./printDocument";

/**
 * Print actions at the consuming surfaces (audit §6). Permission-true:
 * a button is hidden (never disabled) when the branch policy turns
 * that document off or the person lacks the permission in the
 * ORDER's branch. On top of permission and branch policy, the
 * `printing.enabled` release flag (printingFlag.ts) gates every print
 * document: while its verdict loads the actions stay hidden (same
 * convention as the policy read — no flash of a button that may not
 * exist); when it is off, or could not be checked, the buttons stay
 * visible but disabled with the plain reason, never dead clicks. The
 * server re-evaluates the flag on every document read, so a kill that
 * lands after this screen loaded answers with its plain refusal,
 * shown as-is. Printing is read-only — it fetches the Printing
 * module's document (D-173) and opens the browser print window; it
 * never changes order status, creates an order, or claims paper
 * came out.
 */

const PRINT_FAILED =
  "The print window could not be opened. Nothing was printed — please try again.";

/** Success is only "sent to the print window" — the browser cannot
 *  know paper came out, so never claim printed. */
export const sentToPrintWindowNote = (what: string) =>
  `${what} sent to the print window. Choose your printer there — paper coming out is the real check.`;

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
  const printingFlag = usePrintingFlag();
  const { prefs } = usePrinterPrefs();
  const [busy, setBusy] = useState<"receipt" | "kitchen" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  if (!canPrint || policy.isLoading || printingFlag.state === "loading")
    return null;
  const showReceipt = policy.settings.receiptPrintingEnabled;
  const showKitchen = policy.settings.kitchenPrintingEnabled;
  if (!showReceipt && !showKitchen && !policy.degraded) return null;
  const flagOff = !printingFlag.enabled;
  const flagMessage = printingFlagMessage(printingFlag.state);

  const print = async (kind: "receipt" | "kitchen") => {
    if (busy) return;
    setBusy(kind);
    setErr(null);
    setNote(null);
    try {
      if (kind === "receipt") {
        const doc = await printingApi.getReceiptDocument(orderId);
        await printReceiptDocument(doc, prefs.receiptWidthMm);
      } else {
        const doc = await printingApi.getKitchenDocument(orderId);
        await printKitchenTicketDocument(doc, prefs.kitchenWidthMm);
      }
      setNote(sentToPrintWindowNote(kind === "receipt" ? "Receipt" : "Kitchen ticket"));
    } catch (e) {
      // A failed snapshot read is a server problem (plain words) —
      // including the printing-flag refusal if a kill landed after
      // this screen loaded; re-read the verdict so the buttons and
      // reason catch up. A failed print window says nothing was
      // printed. Either way the order is untouched.
      if (!(e instanceof PrintWindowUnavailableError)) printingFlag.refetch();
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
            disabled={busy !== null || flagOff}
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
            disabled={busy !== null || flagOff}
            onClick={() => void print("kitchen")}
          >
            <ChefHat className="h-5 w-5" aria-hidden />
            {busy === "kitchen" ? "Opening print…" : "Print kitchen ticket"}
          </Button>
        ) : null}
      </div>
      {flagOff && flagMessage ? (
        <p className="max-w-sm text-xs text-muted" role="note">
          {flagMessage}
        </p>
      ) : null}
      {policy.degraded && !flagOff ? (
        <p className="max-w-sm text-xs text-muted" role="note">
          {PRINT_POLICY_DEGRADED_NOTE}
        </p>
      ) : null}
      {note ? (
        <p className="max-w-sm text-sm font-medium text-ink" role="note">
          {note}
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
 *  onError, never a silent fallback to the queue snapshot. The
 *  printing flag verdict is one shared cached read for every card:
 *  until it says on, the button is disabled (never a dead click, no
 *  enabled flash) and the plain reason sits under it. */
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
  const printingFlag = usePrintingFlag();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const flagMessage =
    printingFlag.state === "off" || printingFlag.state === "error"
      ? printingFlagMessage(printingFlag.state)
      : null;
  return (
    <>
      <Button
        variant="outline"
        className="mt-2 min-h-touch w-full"
        disabled={busy || !printingFlag.enabled}
        aria-label={`Print kitchen ticket for order ${order.orderNumber}`}
        onClick={() => {
          if (busy || !printingFlag.enabled) return;
          setBusy(true);
          setNote(null);
          void (async () => {
            const doc = await printingApi.getKitchenDocument(order.id);
            await printKitchenTicketDocument(doc, prefs.kitchenWidthMm);
            setNote(sentToPrintWindowNote("Kitchen ticket"));
          })()
            .catch((e: unknown) => {
              // Server refusal (e.g. a kill after load): plain words,
              // and re-read the verdict so every card catches up.
              if (!(e instanceof PrintWindowUnavailableError))
                printingFlag.refetch();
              onError(
                e instanceof PrintWindowUnavailableError
                  ? PRINT_FAILED
                  : problemMessage(e),
              );
            })
            .finally(() => setBusy(false));
        }}
      >
        <Printer className="h-5 w-5" aria-hidden />
        {busy ? "Opening print…" : "Print kitchen ticket"}
      </Button>
      {flagMessage ? (
        <p className="mt-1 text-sm text-muted" role="note">
          {flagMessage}
        </p>
      ) : null}
      {note ? (
        <p className="mt-1 text-sm font-medium text-ink" role="note">
          {note}
        </p>
      ) : null}
    </>
  );
}
