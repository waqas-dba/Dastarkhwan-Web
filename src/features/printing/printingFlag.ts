import { useEvaluatedFeatureFlags } from "@/lib/featureFlags";

/**
 * First feature-flag consumer (owner approval 2026-12-20): receipt and
 * kitchen printing is gated by the `printing.enabled` release flag.
 *
 * The flag is born dark (Nobody) — after the deploy that registers it,
 * print documents and printer-settings changes stay off for every
 * business until a Platform Admin sets Preview/Everyone. The server
 * enforces this on the document reads and the settings write; this
 * hook only keeps the screens honest (no dead buttons, plain reason).
 * Settings READ and the local test print are never gated.
 *
 * This key string must match the backend registry entry exactly — a
 * typo evaluates off forever, silently (absence = off by design). The
 * pin test in printingFlag.test.ts holds it to `printing.enabled`.
 */
export const PRINTING_FEATURE_FLAG_KEY = "printing.enabled";

/** Plain reason shown wherever a print action is off by the flag. */
export const PRINTING_OFF_MESSAGE =
  "Printing is turned off for this business.";

/** The evaluated read failed: printing may or may not be on, so the
 *  screens must not promise it works — actions stay off, honestly. */
export const PRINTING_FLAG_UNKNOWN_MESSAGE =
  "Printing could not be checked just now, so printing is off on this screen. Please try again in a moment.";

/** While the verdict is still loading (or tenant scope is not ready). */
export const PRINTING_FLAG_LOADING_MESSAGE =
  "Checking whether printing is on for this business…";

export type PrintingFlagState = "loading" | "on" | "off" | "error";

export interface PrintingFlag {
  state: PrintingFlagState;
  /** True only when the server said this business gets printing. */
  enabled: boolean;
  /** Re-read the verdict (e.g. after a server refusal races a kill). */
  refetch: () => void;
}

/**
 * Printing verdict for the signed-in business, from the existing
 * evaluated-flags endpoint and the existing session's tenant scope —
 * never a tenant id from the screen. Fail-closed: loading and error
 * are both "not on", but they are told apart so the wording never
 * claims printing was turned off when it simply could not be checked.
 */
export function usePrintingFlag(): PrintingFlag {
  const evaluated = useEvaluatedFeatureFlags();
  const enabled = evaluated.isEnabled(PRINTING_FEATURE_FLAG_KEY);
  const state: PrintingFlagState = evaluated.loaded
    ? enabled
      ? "on"
      : "off"
    : evaluated.isError
      ? "error"
      : "loading";
  return { state, enabled: state === "on", refetch: evaluated.refetch };
}

/** Plain note for a not-on state; null when printing is on. */
export function printingFlagMessage(state: PrintingFlagState): string | null {
  switch (state) {
    case "on":
      return null;
    case "off":
      return PRINTING_OFF_MESSAGE;
    case "error":
      return PRINTING_FLAG_UNKNOWN_MESSAGE;
    case "loading":
      return PRINTING_FLAG_LOADING_MESSAGE;
  }
}
