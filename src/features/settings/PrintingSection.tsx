import { useState } from "react";
import { Link } from "react-router-dom";
import { ChefHat, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SectionCard } from "@/components/shared";
import {
  usePrinterPrefs,
  type PaperWidthMm,
} from "@/features/printing/printerPrefs";
import {
  printingFlagMessage,
  usePrintingFlag,
} from "@/features/printing/printingFlag";
import {
  printTestKitchenTicket,
  printTestReceipt,
} from "@/features/printing/testPrint";

/**
 * Printing on this device (printer MVP): paper width for the printer
 * attached to THIS phone/computer, separately for receipts and
 * kitchen tickets, with test prints and the one-time setup checklist.
 * Shown only to people who print (orders.view or kitchen.view —
 * SettingsPage applies that gate). Branch on/off, logo and footer
 * live in the branch Printers tab, not here.
 *
 * Contextual visibility (owner 2026-12-28): while the born-dark
 * `printing.enabled` flag is known OFF this section is absent from
 * ordinary Settings; only an attempt (typed search / deep link,
 * ?section=printing) lands here and explains. A loading verdict
 * renders nothing yet; an unreadable verdict (error) keeps the
 * section with its plain unchecked note — unknown never hides.
 *
 * Honest limits, in plain words: the browser always opens its print
 * window (no silent printing from a normal page), the printer is
 * chosen there, paper size must also match in the printer's own
 * settings, and paper coming out — not the window opening — is the
 * real check. Android phones cannot print to cheap Bluetooth
 * thermal printers from the browser; printing belongs at the counter
 * computer.
 */

function WidthChoice({
  label,
  value,
  onChange,
}: {
  label: string;
  value: PaperWidthMm;
  onChange: (width: PaperWidthMm) => void;
}) {
  return (
    <div>
      <p className="mb-1 text-sm font-semibold text-ink">{label}</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
        {([58, 80] as const).map((width) => (
          <Button
            key={width}
            variant={value === width ? "primary" : "outline"}
            aria-pressed={value === width}
            className="min-h-touch lg:min-h-control"
            onClick={() => onChange(width)}
          >
            {width}mm paper
          </Button>
        ))}
      </div>
    </div>
  );
}

export function PrintingSection({ attempt = false }: { attempt?: boolean } = {}) {
  const { prefs, setPrefs } = usePrinterPrefs();
  const printingFlag = usePrintingFlag();
  const flagMessage =
    printingFlag.state === "off" || printingFlag.state === "error"
      ? printingFlagMessage(printingFlag.state)
      : null;
  const [note, setNote] = useState<string | null>(null);
  if (printingFlag.state === "loading") {
    if (!attempt) return null;
    return (
      <SectionCard ariaLabel="Printing on this device" className="mb-6">
        <h2 className="mb-1 flex items-center gap-2 text-base font-semibold">
          <Printer className="h-5 w-5 text-brand" aria-hidden />
          Printing on this device
        </h2>
        <p className="text-sm text-muted" role="status">Checking printing…</p>
      </SectionCard>
    );
  }
  if (printingFlag.state === "off" && !attempt) return null;
  if (printingFlag.state === "off") {
    return (
      <SectionCard ariaLabel="Printing on this device" className="mb-6">
        <h2 className="mb-1 flex items-center gap-2 text-base font-semibold">
          <Printer className="h-5 w-5 text-brand" aria-hidden />
          Printing on this device
        </h2>
        <p className="text-sm text-muted" role="note">
          Printing is not switched on for this business yet, so paper size and test print
          are not shown. When printing is switched on, this is where this device&apos;s
          paper size is chosen. Paper sizes already saved on this device are kept and
          will be used then — nothing needs setting up again.
        </p>
      </SectionCard>
    );
  }

  const testPrint = async (kind: "receipt" | "kitchen") => {
    setNote(null);
    try {
      if (kind === "receipt") await printTestReceipt(prefs.receiptWidthMm);
      else await printTestKitchenTicket(prefs.kitchenWidthMm);
      setNote(
        "Print window opened. Choose your printer there — paper coming out is the real check. If nothing came out, check the printer is on, has paper, and is the one chosen in the print window, then test again.",
      );
    } catch {
      setNote("The print window could not be opened. Nothing was printed — please try again.");
    }
  };

  return (
    <SectionCard ariaLabel="Printing on this device" className="mb-6">
      <h2 className="mb-1 flex items-center gap-2 text-base font-semibold">
        <Printer className="h-5 w-5 text-brand" aria-hidden />
        Printing on this device
      </h2>
      <p className="mb-3 text-sm text-muted">
        This device only. Choose the printer in the print window that opens. Paper size
        must also match in the printer&apos;s own settings. Every phone or computer used
        for printing needs its own choice here. Whether receipts and kitchen tickets print
        at a branch, and the words at the bottom of the receipt, are{" "}
        <Link className="font-semibold text-brand underline" to="/app/store?tab=branches">
          managed in Shop → Branches → Printers
        </Link>
        .
      </p>
      {flagMessage ? (
        <p className="mb-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="note">
          {flagMessage} Paper size and test print on this device still work — test
          print only checks this device&apos;s printer and never prints a real order.
        </p>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <WidthChoice
          label="Customer receipt paper"
          value={prefs.receiptWidthMm}
          onChange={(receiptWidthMm) => setPrefs({ receiptWidthMm })}
        />
        <WidthChoice
          label="Kitchen ticket paper"
          value={prefs.kitchenWidthMm}
          onChange={(kitchenWidthMm) => setPrefs({ kitchenWidthMm })}
        />
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          variant="outline"
          className="min-h-touch lg:min-h-control"
          onClick={() => void testPrint("receipt")}
        >
          <Printer className="h-5 w-5" aria-hidden /> Test receipt
        </Button>
        <Button
          variant="outline"
          className="min-h-touch lg:min-h-control"
          onClick={() => void testPrint("kitchen")}
        >
          <ChefHat className="h-5 w-5" aria-hidden /> Test kitchen ticket
        </Button>
      </div>
      {note ? (
        <p className="mt-3 text-sm text-muted" role="note">
          {note}
        </p>
      ) : null}

      <h3 className="mb-1 mt-5 text-base font-semibold">First-time printer setup</h3>
      <p className="mb-2 text-sm text-muted">
        Do this once on the counter computer (Chrome or Edge work best). After that,
        printing is one tap plus choosing the printer in the print window.
      </p>
      <ol className="list-decimal space-y-1.5 ps-5 text-sm text-ink">
        <li>Install the printer&apos;s own driver from the maker first, then plug in or connect the printer and load the paper roll.</li>
        <li>In the printer&apos;s settings, set paper to Roll Paper 80 × 297 (or 58 × 297 for a small printer) — the same width chosen above.</li>
        <li>If the printer can cut paper by itself, turn on “Cut after document” in its settings.</li>
        <li>Make this printer the computer&apos;s main (default) printer, and turn off “Let Windows manage my default printer” so it does not change by itself.</li>
        <li>In the print window, set margins to None, scale to 100%, and turn off “Headers and footers” so no web address or date prints on the receipt.</li>
        <li>Set this computer&apos;s clock and time zone to the branch&apos;s time zone — kitchen tickets printed from the kitchen screen show this computer&apos;s time.</li>
        <li>Send a test print above and check the words fit the paper and the total is not cut off at the edge.</li>
      </ol>
      <p className="mt-3 text-sm text-muted" role="note">
        The browser always opens its print window — Dastarkhwan cannot print silently or
        choose the printer for you, and it cannot know paper came out. If a receipt does
        not come out, fix the printer and press print again; printing again never creates
        a second order and never changes the order. Phones cannot print to Bluetooth
        receipt printers from the browser — keep printing at the counter computer, and use
        the phone for orders.
      </p>
    </SectionCard>
  );
}
