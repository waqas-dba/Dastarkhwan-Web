import { useEffect, useState } from "react";

/**
 * Per-device printer preferences (printer MVP): the paper width of the
 * printer attached to THIS phone/computer, separately for customer
 * receipts and kitchen tickets. A physical fact of the device, so it
 * lives in localStorage like the order-sound choice
 * (src/lib/orderAlerts.tsx) — versioned key, validated parse, 80mm
 * default, same-tab event + cross-tab storage sync. Branch policy
 * (printing on/off, logo, footer) is the backend's; see api.ts.
 */

export type PaperWidthMm = 58 | 80;

export interface PrinterPrefs {
  receiptWidthMm: PaperWidthMm;
  kitchenWidthMm: PaperWidthMm;
}

export const DEFAULT_PRINTER_PREFS: PrinterPrefs = {
  receiptWidthMm: 80,
  kitchenWidthMm: 80,
};

const PREFS_KEY = "dk.printerPrefs.v1";
const PREFS_EVENT = "dk:printer-prefs-changed";
const PREFS_VERSION = 1;

function asWidth(value: unknown): PaperWidthMm {
  return value === 58 ? 58 : 80;
}

/** Validated parse: anything unexpected (corrupt JSON, wrong version,
 *  unknown widths, non-object) falls back to the 80mm defaults —
 *  a bad stored value must never break printing. */
export function parsePrinterPrefs(raw: string | null): PrinterPrefs {
  if (!raw) return { ...DEFAULT_PRINTER_PREFS };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_PRINTER_PREFS };
    const record = parsed as Record<string, unknown>;
    if (record.version !== PREFS_VERSION) return { ...DEFAULT_PRINTER_PREFS };
    return {
      receiptWidthMm: asWidth(record.receiptWidthMm),
      kitchenWidthMm: asWidth(record.kitchenWidthMm),
    };
  } catch {
    return { ...DEFAULT_PRINTER_PREFS };
  }
}

export function loadPrinterPrefs(): PrinterPrefs {
  try {
    return parsePrinterPrefs(localStorage.getItem(PREFS_KEY));
  } catch {
    return { ...DEFAULT_PRINTER_PREFS };
  }
}

/** Persist on this device and tell every listener (this tab via the
 *  custom event, other tabs via the storage event). Returns the full
 *  saved preferences. */
export function savePrinterPrefs(patch: Partial<PrinterPrefs>): PrinterPrefs {
  const next: PrinterPrefs = {
    receiptWidthMm: asWidth(patch.receiptWidthMm ?? loadPrinterPrefs().receiptWidthMm),
    kitchenWidthMm: asWidth(patch.kitchenWidthMm ?? loadPrinterPrefs().kitchenWidthMm),
  };
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ version: PREFS_VERSION, ...next }));
  } catch {
    /* device storage blocked — the choice still applies this visit */
  }
  window.dispatchEvent(new CustomEvent<PrinterPrefs>(PREFS_EVENT, { detail: next }));
  return next;
}

/** The device paper widths, shared by Settings, the branch Printers
 *  tab and every print action. A change anywhere applies at once. */
export function usePrinterPrefs(): {
  prefs: PrinterPrefs;
  setPrefs: (patch: Partial<PrinterPrefs>) => void;
} {
  const [prefs, setPrefsState] = useState<PrinterPrefs>(loadPrinterPrefs);

  useEffect(() => {
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<PrinterPrefs>).detail;
      if (detail) {
        setPrefsState({
          receiptWidthMm: asWidth(detail.receiptWidthMm),
          kitchenWidthMm: asWidth(detail.kitchenWidthMm),
        });
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === PREFS_KEY) setPrefsState(loadPrinterPrefs());
    };
    window.addEventListener(PREFS_EVENT, onChange);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(PREFS_EVENT, onChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  return {
    prefs,
    setPrefs: (patch) => setPrefsState(savePrinterPrefs(patch)),
  };
}
