/**
 * MVP-04 suspicious-order queue: plain words for the backend reason
 * codes and review outcomes. Staff never see a code. Flagging is
 * advice only — the order was placed normally and is never refused
 * by the system; a person checks and records what they found.
 */

export interface SuspiciousReview {
  id: string;
  /** 0 Genuine, 1 CancelledAsDuplicate, 2 CustomerContacted (or name). */
  outcome: string | number;
  note?: string | null;
  actorUserId?: string | null;
  createdAtUtc: string;
}

export const SUSPICIOUS_OUTCOMES = [
  { value: 0, label: "Genuine — cook it" },
  { value: 1, label: "Cancelled as duplicate" },
  { value: 2, label: "Customer contacted" },
] as const;

export function suspiciousReasonLabel(code: string): string {
  switch (code) {
    case "duplicate":
      return "Maybe a repeat order — same food and phone as a recent order";
    case "excessive_quantity":
      return "Very large quantity — please check before cooking";
    case "excessive_total":
      return "Very large total — please check before cooking";
    default:
      return "Please check this order";
  }
}

export function suspiciousOutcomeLabel(outcome: string | number): string {
  const byValue = SUSPICIOUS_OUTCOMES.find((o) => o.value === outcome);
  if (byValue) return byValue.label;
  switch (outcome) {
    case "Genuine":
      return "Genuine — cook it";
    case "CancelledAsDuplicate":
      return "Cancelled as duplicate";
    case "CustomerContacted":
      return "Customer contacted";
    default:
      return "Checked";
  }
}

/** Reasons for an order, honouring the legacy duplicate flag. */
export function suspiciousReasonsOf(order: {
  suspiciousReasons?: string[] | null;
  isPossibleDuplicate?: boolean;
}): string[] {
  if (order.suspiciousReasons && order.suspiciousReasons.length > 0)
    return order.suspiciousReasons;
  return order.isPossibleDuplicate ? ["duplicate"] : [];
}
