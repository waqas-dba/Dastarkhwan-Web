import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChefHat, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/misc";
import {
  ErrorState,
  Field,
  SaveStatus,
  SectionCard,
  SuccessNote,
  problemMessage,
} from "@/components/shared";
import { ApiProblem } from "@/lib/api/problem";
import { qk } from "@/lib/api/queryKeys";
import {
  RECEIPT_FOOTER_MAX_LENGTH,
  printingApi,
  receiptFooterProblem,
  type BranchPrintSettingsBody,
} from "./api";
import { printingFlagMessage, usePrintingFlag } from "./printingFlag";
import { usePrinterPrefs } from "./printerPrefs";
import { printTestKitchenTicket, printTestReceipt } from "./testPrint";

function samePrintSettings(
  a: BranchPrintSettingsBody,
  b: BranchPrintSettingsBody,
): boolean {
  return (
    a.receiptPrintingEnabled === b.receiptPrintingEnabled &&
    a.kitchenPrintingEnabled === b.kitchenPrintingEnabled &&
    a.showLogoOnReceipt === b.showLogoOnReceipt &&
    (a.receiptFooterText ?? "") === (b.receiptFooterText ?? "")
  );
}

/**
 * Branch printers part (audit §6): the branch policy form — receipt /
 * kitchen printing on-off, logo on receipt, receipt footer — plus
 * test prints using this branch's identity. Mirrors the delivery
 * settings pattern: SectionCard, dirty tracking, explicit save,
 * plain words. Paper width is per-device (Settings → Printing on
 * this device); the test prints here use this device's widths.
 *
 * Load failure is a plain error with retry — defaults are never
 * dressed up as this branch's saved settings. Write UI is disabled
 * without store.manage|branches.manage (canEdit) and on a Closed
 * branch (the backend answers 409 there).
 *
 * The `printing.enabled` release flag gates the settings WRITE only:
 * the saved settings always load and stay readable, and the local
 * test print always works (it only checks this device's printer).
 * While the flag verdict loads, or when it is off / could not be
 * checked, the form is readable but nothing can be changed or saved,
 * with the plain reason named. The server enforces the same gate on
 * the PUT, so a kill racing this screen answers in plain words.
 */


export function PrinterSettings({
  branchId,
  branchName,
  storeName,
  logoUrl,
  branchPhone,
  branchAddress,
  canEdit,
  frozen = false,
  onDirtyChange,
}: {
  branchId: string;
  branchName: string;
  storeName?: string | null;
  logoUrl?: string | null;
  branchPhone?: string | null;
  branchAddress?: string | null;
  canEdit: boolean;
  frozen?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const { prefs } = usePrinterPrefs();
  const printingFlag = usePrintingFlag();
  const settings = useQuery({
    queryKey: qk.printSettings(branchId),
    queryFn: () => printingApi.getPrintSettings(branchId),
    retry: false,
  });

  const [draft, setDraft] = useState<BranchPrintSettingsBody | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [footerError, setFooterError] = useState<string | null>(null);
  const [testNote, setTestNote] = useState<string | null>(null);

  const saved = settings.data;
  // Seed the draft once per loaded record. A refetch that lands
  // while the person has unsaved edits (e.g. another manager saved)
  // must not clobber the dirty draft (review F-7): dirtiness is
  // measured against the seeded baseline, not the newest saved
  // record, so a clean draft still follows a refetch. Switching
  // branch always re-seeds — the old draft belongs to that branch.
  const seededFor = useRef<{
    branchId: string;
    key: string;
    baseline: BranchPrintSettingsBody;
  } | null>(null);
  useEffect(() => {
    if (!saved) return;
    const key = JSON.stringify(saved);
    const prev = seededFor.current;
    if (prev && prev.branchId === branchId && prev.key === key) return;
    if (
      prev &&
      prev.branchId === branchId &&
      draft !== null &&
      !samePrintSettings(draft, prev.baseline)
    ) {
      return;
    }
    const baseline: BranchPrintSettingsBody = {
      receiptPrintingEnabled: saved.receiptPrintingEnabled,
      kitchenPrintingEnabled: saved.kitchenPrintingEnabled,
      showLogoOnReceipt: saved.showLogoOnReceipt,
      receiptFooterText: saved.receiptFooterText,
    };
    seededFor.current = { branchId, key, baseline };
    setDraft({ ...baseline });
  }, [saved, draft, branchId]);

  const dirty =
    draft !== null &&
    saved !== undefined &&
    (draft.receiptPrintingEnabled !== saved.receiptPrintingEnabled ||
      draft.kitchenPrintingEnabled !== saved.kitchenPrintingEnabled ||
      draft.showLogoOnReceipt !== saved.showLogoOnReceipt ||
      (draft.receiptFooterText ?? "") !== (saved.receiptFooterText ?? ""));

  // Report the value only, clear only on unmount: the parent passes
  // an inline callback, so depending on its identity would re-report
  // (cleanup false, then dirty) on every parent render and loop.
  useEffect(() => {
    onDirtyChange?.(dirty);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- report value only
  }, [dirty]);
  useEffect(
    () => () => onDirtyChange?.(false),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- unmount only
    [],
  );

  if (settings.isLoading || (settings.isSuccess && draft === null)) {
    return (
      <SectionCard ariaLabel={`Printers at ${branchName}`}>
        <p role="status" className="text-sm text-muted">
          Loading printer settings…
        </p>
      </SectionCard>
    );
  }
  if (settings.isError || !saved || draft === null) {
    return (
      <SectionCard ariaLabel={`Printers at ${branchName}`}>
        <ErrorState
          message={`Printer settings for this branch could not be loaded. ${problemMessage(settings.error)}`}
          onRetry={() => void settings.refetch()}
        />
      </SectionCard>
    );
  }

  const flagOff = !printingFlag.enabled;
  const flagMessage = printingFlagMessage(printingFlag.state);
  const editable = canEdit && !frozen && !flagOff;
  const footer = draft.receiptFooterText ?? "";
  const footerProblem = receiptFooterProblem(footer);

  const patch = (next: Partial<BranchPrintSettingsBody>) => {
    setDraft((d) => (d ? { ...d, ...next } : d));
    setMsg(null);
  };

  const save = async () => {
    if (!editable || busy || !dirty) return;
    const problem = receiptFooterProblem(footer);
    setFooterError(problem);
    if (problem) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const body: BranchPrintSettingsBody = {
        receiptPrintingEnabled: draft.receiptPrintingEnabled,
        kitchenPrintingEnabled: draft.kitchenPrintingEnabled,
        showLogoOnReceipt: draft.showLogoOnReceipt,
        receiptFooterText: footer.trim() ? footer.trim() : null,
      };
      const updated = await printingApi.updatePrintSettings(branchId, body);
      queryClient.setQueryData(qk.printSettings(branchId), updated);
      const baseline = { ...body, receiptFooterText: updated.receiptFooterText };
      seededFor.current = {
        branchId,
        key: JSON.stringify(updated),
        baseline,
      };
      setDraft({ ...baseline });
      await queryClient.invalidateQueries({ queryKey: qk.branch(branchId) });
      await queryClient.invalidateQueries({ queryKey: qk.branches });
      setMsg("Printer settings saved for this branch.");
    } catch (e) {
      // Re-read the flag verdict: a kill racing this save flips the
      // form to read-only with the reason, instead of inviting retry.
      printingFlag.refetch();
      if (e instanceof ApiProblem) {
        const field = e.fieldErrors.find((f) => f.field === "receiptFooterText");
        if (field) setFooterError(field.message);
        else if (e.status === 409)
          setErr("This branch is closed, so printer settings can no longer be changed.");
        else if (e.status === 403 && /printing/i.test(problemMessage(e)))
          // The server's own plain refusal (printing turned off for
          // this business) — never dressed up as a permission problem.
          setErr(problemMessage(e));
        else if (e.status === 403)
          setErr("Your job does not include changing printer settings for this branch.");
        else setErr(problemMessage(e));
      } else {
        setErr(problemMessage(e));
      }
    } finally {
      setBusy(false);
    }
  };

  const identity = {
    storeName,
    branchName,
    branchPhone,
    branchAddress,
    logoUrl,
    showLogo: draft.showLogoOnReceipt,
    footerText: footer.trim() ? footer.trim() : null,
  };
  const testPrint = async (kind: "receipt" | "kitchen") => {
    setTestNote(null);
    try {
      if (kind === "receipt") await printTestReceipt(prefs.receiptWidthMm, identity);
      else await printTestKitchenTicket(prefs.kitchenWidthMm, identity);
      setTestNote(
        "Print window opened. Choose your printer there — paper coming out is the real check. If nothing came out, check the printer is on, has paper, and is the one chosen in the print window, then test again.",
      );
    } catch {
      setTestNote("The print window could not be opened. Nothing was printed — please try again.");
    }
  };

  return (
    <SectionCard ariaLabel={`Printers at ${branchName}`}>
      <p className="mb-3 text-sm text-muted">
        These choices are for this branch only, on every device. Paper size (58mm or 80mm)
        belongs to the printer plugged into each device, so it is{" "}
        <Link className="font-semibold text-brand underline" to="/app/settings">
          managed in Settings → Printing on this device
        </Link>
        .
      </p>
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
      {frozen ? (
        <p className="mb-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
          This branch is closed — printer settings can no longer be changed.
        </p>
      ) : !canEdit ? (
        <p className="mb-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="note">
          Only the owner or this branch&apos;s manager can change these settings. You can
          still send a test print below.
        </p>
      ) : null}
      {flagOff && flagMessage ? (
        <p className="mb-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="note">
          {flagMessage} These settings can be read but not changed
          {printingFlag.state === "loading" ? " yet" : ""}. Test print below still
          works — it only checks this device&apos;s printer.
        </p>
      ) : null}

      <div className="max-w-xl space-y-1">
        <Switch
          label="Print customer receipts at this branch"
          checked={draft.receiptPrintingEnabled}
          disabled={!editable || busy}
          onChange={(v) => patch({ receiptPrintingEnabled: v })}
        />
        <Switch
          label="Print kitchen tickets at this branch"
          checked={draft.kitchenPrintingEnabled}
          disabled={!editable || busy}
          onChange={(v) => patch({ kitchenPrintingEnabled: v })}
        />
        <Switch
          label="Show shop logo on the receipt"
          checked={draft.showLogoOnReceipt}
          disabled={!editable || busy}
          onChange={(v) => patch({ showLogoOnReceipt: v })}
        />
        <p className="text-sm text-muted">
          Turning a document off hides its print button on orders and the kitchen screen
          for this branch. The shop name always prints as words, with or without the logo.
        </p>
        <Field
          label="Words at the bottom of the receipt"
          htmlFor="receiptFooterText"
          helper={`Up to ${RECEIPT_FOOTER_MAX_LENGTH} letters. Leave empty for “Thank you!”.`}
          error={footerError ?? footerProblem ?? undefined}
        >
          <Input
            id="receiptFooterText"
            value={footer}
            disabled={!editable || busy}
            placeholder="Thank you!"
            onChange={(e) => {
              setFooterError(null);
              patch({ receiptFooterText: e.target.value });
            }}
          />
        </Field>
        <p className="text-sm text-muted" aria-live="polite">
          {footer.trim().length} / {RECEIPT_FOOTER_MAX_LENGTH} letters
        </p>
        {canEdit && !frozen ? (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button
              className="min-h-touch lg:min-h-control"
              disabled={!editable || !dirty || busy || footerProblem !== null}
              onClick={() => void save()}
            >
              {busy ? "Saving…" : "Save printer settings"}
            </Button>
            {/* Saved is announced once by the SuccessNote above; a
                permanent "saved" here duplicated it (and showed before
                any save). Only unsaved/saving live beside the button. */}
            {busy || dirty ? (
              <SaveStatus state={busy ? "saving" : "unsaved"} what="Printer settings" />
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="mt-5 border-t border-line pt-4">
        <h3 className="mb-1 text-base font-semibold">Test print</h3>
        <p className="mb-3 text-sm text-muted">
          Sends a sample marked TEST PRINT using this branch&apos;s name
          {dirty ? " and the unsaved choices above" : ""}, at this device&apos;s paper
          sizes (receipt {prefs.receiptWidthMm}mm, kitchen {prefs.kitchenWidthMm}mm).
          Choose the printer in the print window that opens.
          {flagOff
            ? " Test print works even while printing is off for this business — it never prints a real order."
            : ""}
        </p>
        <div className="flex flex-wrap gap-2">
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
        {testNote ? (
          <p className="mt-3 text-sm text-muted" role="note">
            {testNote}
          </p>
        ) : null}
      </div>
    </SectionCard>
  );
}
