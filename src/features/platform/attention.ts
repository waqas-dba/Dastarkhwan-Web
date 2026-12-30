/**
 * B9 (UX-047): platform-overview attention derivations — pure functions
 * over DTOs the overview already fetches through existing endpoints.
 * "Stuck" and "expiring" are defined here once, plainly, so the cards
 * never invent their own thresholds.
 */
import type { PlatformDomainDto, TenantSubscriptionDto } from "./api";
import { subscriptionStatusName } from "./contract";

/** A domain still waiting for DNS proof after this long needs a nudge. */
export const STUCK_DOMAIN_DAYS = 7;
/** Trial/grace ending within this window is attention work. */
export const EXPIRING_SOON_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

/** "2 plan, 1 commission" for a purpose-split pending count, or
 *  null when the split is absent (older payload) or does not foot
 *  to the total it claims to split (stale/mismatched reads must
 *  not invent a breakdown). */
export function pendingPurposeBreakdown(
  plan: number | undefined,
  commission: number | undefined,
  total: number,
): string | null {
  if (plan == null || commission == null) return null;
  if (plan + commission !== total) return null;
  return `${plan} plan, ${commission} commission`;
}

function time(value: string | null | undefined): number | null {
  if (!value) return null;
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? null : t;
}

/**
 * Domains stuck waiting for DNS proof (status Pending = 0) for more
 * than STUCK_DOMAIN_DAYS. Verified-but-not-main is the tenant's own
 * next step, not stuck — never counted here.
 */
export function stuckDomains(
  domains: PlatformDomainDto[],
  now: Date = new Date(),
): PlatformDomainDto[] {
  const cutoff = now.getTime() - STUCK_DOMAIN_DAYS * DAY_MS;
  return domains.filter((d) => {
    const pending = d.status === 0 || d.status === "Pending";
    const created = time(d.createdAtUtc);
    return pending && created !== null && created < cutoff;
  });
}

export interface ExpiringSubscription {
  subscription: TenantSubscriptionDto;
  kind: "trial" | "grace";
  endsAtUtc: string;
}

/**
 * Subscriptions whose trial or grace ends within EXPIRING_SOON_DAYS
 * (already-ended included — that is the most urgent). Only the
 * episode's live state counts: a Trialing episode's trial end, and a
 * grace end on an episode that is not already over
 * (Expired/Cancelled/Suspended episodes are not "expiring").
 */
export function expiringSubscriptions(
  subscriptions: TenantSubscriptionDto[],
  now: Date = new Date(),
): ExpiringSubscription[] {
  const horizon = now.getTime() + EXPIRING_SOON_DAYS * DAY_MS;
  const out: ExpiringSubscription[] = [];
  for (const s of subscriptions) {
    const status = subscriptionStatusName(s.status);
    const trialEnd = time(s.trialEndsAtUtc);
    if (status === "Trialing" && trialEnd !== null && trialEnd <= horizon) {
      out.push({ subscription: s, kind: "trial", endsAtUtc: s.trialEndsAtUtc! });
      continue;
    }
    const graceEnd = time(s.graceEndsAtUtc);
    if (
      graceEnd !== null &&
      graceEnd <= horizon &&
      !["Expired", "Cancelled", "Suspended", "Pending"].includes(status)
    ) {
      out.push({ subscription: s, kind: "grace", endsAtUtc: s.graceEndsAtUtc! });
    }
  }
  return out.sort((a, b) => time(a.endsAtUtc)! - time(b.endsAtUtc)!);
}
