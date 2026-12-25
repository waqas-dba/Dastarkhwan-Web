/**
 * The backend's dues WhatsApp field is `ownerWhatsAppUrl` (DuePaymentDto) —
 * a wa.me link to the tenant OWNER's registered mobile, prefilled with the
 * reminder. The admin presses send personally; nothing is sent automatically.
 * (The page previously read whatsAppUrl/shareUrl/waUrl, which the backend
 * never sends, so the reminder button never rendered.)
 */
export function duesWhatsAppUrl(due: Record<string, unknown>): string | null {
  const url = due.ownerWhatsAppUrl;
  return typeof url === "string" && url ? url : null;
}

/** Plain words for invoice purposes the backend stamps (Lane D). */
const PURPOSE_LABELS: Record<string, string> = {
  Initial: "Plan bill — first",
  Renewal: "Plan bill — renewal",
  PlanChange: "Plan bill — plan change",
  TrialConversion: "Plan bill — first after trial",
  Commission: "Commission bill",
};

export function duePurposeLabel(purpose: string): string {
  // Unknown purpose: plain generic, never the raw code (BILL-12 P2-6).
  return PURPOSE_LABELS[purpose] ?? "Bill";
}

/** Plan-vs-commission label for invoice/payment lists (BILL-09).
 *  Null when the backend sent no purpose (older payload) or an
 *  unknown one — the UI then shows no label / "purpose not shown"
 *  rather than guessing "plan" or printing the raw code. */
export function invoicePurposeLabel(purpose: string | null | undefined): string | null {
  if (!purpose) return null;
  return PURPOSE_LABELS[purpose] ?? null;
}

/** Backend subscription purposes (InvoicePurposes): only these are
 *  plan bills. Commission — and any unknown/absent purpose — fails
 *  closed as non-plan for void/SoD mirroring (BILL-08 P1-3). */
export function isPlanBillPurpose(purpose: string | null | undefined): boolean {
  return ["Initial", "Renewal", "PlanChange"].includes(purpose ?? "");
}

/** Outstanding totals grouped by currency — never summed across currencies. */
export function duesTotalsByCurrency(
  dues: { amountDue: number; currency: string }[],
): { currency: string; total: number }[] {
  const byCurrency = new Map<string, number>();
  for (const d of dues) byCurrency.set(d.currency, (byCurrency.get(d.currency) ?? 0) + d.amountDue);
  return [...byCurrency.entries()].map(([currency, total]) => ({ currency, total }));
}
