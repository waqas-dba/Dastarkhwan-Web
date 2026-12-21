/**
 * Custom-domain status + host helpers. Pure and shared by the tenant
 * settings page and the platform oversight page. Statuses are always
 * shown as icon + words — never colour alone.
 *
 * Backend truth (D-150): Pending (waiting for DNS proof, expires after
 * 7 days — pendingExpiresAtUtc) → Verified (proof seen) → Active
 * (chosen as main address). ONLY an Active primary domain opens the
 * shop, and only while the plan includes store.custom_domain.
 * Verified alone does NOT serve — saying "live" for it would be a lie.
 */

export type DomainStatusKey = "waiting" | "ready" | "live" | "problem";

export interface DomainStatusView {
  key: DomainStatusKey;
  label: string;
  hint: string;
}

const VIEWS: Record<DomainStatusKey, DomainStatusView> = {
  waiting: {
    key: "waiting",
    label: "Waiting",
    hint: "We have not found the proof line yet. Add it where you bought your address, then press Check now.",
  },
  ready: {
    key: "ready",
    label: "Proved — not main yet",
    hint: "We found the proof line — this address is yours. It does not open your shop yet: choose it as your main address below and it will. Your free /s/ address keeps working too.",
  },
  live: {
    key: "live",
    label: "Live — main address",
    hint: "This is your main address. Your free /s/ address keeps working too.",
  },
  problem: {
    key: "problem",
    label: "Not working",
    hint: "Something is wrong with this address. Check the proof line where you bought it, or remove it and start again.",
  },
};

/** Map a server status to the plain view. The backend enum
 *  StoreDomainStatus { Pending, Verified, Active } serializes NUMERICALLY
 *  (0|1|2 — no JsonStringEnumConverter), so numbers are the real wire shape;
 *  string names are kept as a defensive fallback. */
export function domainStatusView(raw: unknown): DomainStatusView {
  if (raw === 0 || raw === "0") return VIEWS.waiting;
  if (raw === 1 || raw === "1") return VIEWS.ready;
  if (raw === 2 || raw === "2") return VIEWS.live;
  const s = String(raw ?? "").trim().toLowerCase();
  if (["live", "active", "primary", "isprimary"].includes(s)) return VIEWS.live;
  if (["ready", "verified", "confirmed", "ok"].includes(s)) return VIEWS.ready;
  if (["failed", "error", "invalid", "rejected", "problem"].includes(s)) return VIEWS.problem;
  return VIEWS.waiting;
}

const HOST_RE =
  /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/** Clean up what an owner typed into a plain host: strips http(s)://, any
 *  path and trailing slashes, lowercases. Returns null when it cannot be a
 *  web address (no dot, spaces, bad characters…). */
export function normalizeHost(input: string): string | null {
  let h = input.trim().toLowerCase();
  h = h.replace(/^https?:\/\//, "");
  h = h.split("/")[0] ?? "";
  h = h.replace(/\.+$/, "");
  if (!h || h.length > 253) return null;
  return HOST_RE.test(h) ? h : null;
}

export interface DomainServingView {
  serving: boolean;
  /** Exact plain-words reason when not serving; null when serving. */
  reason: string | null;
  /** True when serving cannot be confirmed (plan unreadable and the
   *  server did not state isServing) — never claim live either way. */
  unknown?: boolean;
}

/**
 * Is this address opening the shop right now? Only Active + primary
 * serves. `entitled` is the plan's store.custom_domain fact when the
 * caller could read it (null = could not read — never claimed either
 * way; the server still gates and its refusal is mapped plainly).
 */
export function domainServingView(
  domain: {
    status?: unknown;
    isPrimary?: boolean | null;
    isServing?: boolean | null;
    notServingReason?: string | null;
  } | null | undefined,
  entitled: boolean | null = null,
): DomainServingView {
  // Server-stated serving truth wins over every client inference.
  if (typeof domain?.isServing === "boolean") {
    if (domain.isServing) return { serving: true, reason: null };
    const code = domain.notServingReason?.trim();
    if (code === "plan_unreadable") {
      return {
        serving: false,
        unknown: true,
        reason:
          "This is your main address and the proof is in place. We could not check your plan just now, so we cannot confirm it is opening your shop — your free /s/ address keeps working either way.",
      };
    }
    return {
      serving: false,
      reason:
        code && !/^[a-z_]+$/.test(code)
          ? code
          : "This address is not opening your shop yet. Your free /s/ address keeps working.",
    };
  }
  const view = domainStatusView(domain?.status);
  if (view.key === "waiting" || view.key === "problem") {
    return { serving: false, reason: view.hint };
  }
  if (entitled === false) {
    return {
      serving: false,
      reason:
        "Your plan does not include your own web address. Choose a plan that includes it under Plan & bills, and this address will start opening your shop.",
    };
  }
  if (view.key === "ready" || !domain?.isPrimary) {
    return {
      serving: false,
      reason:
        "This address is proved as yours, but it is not your main address yet. Choose it as your main address and it will open your shop.",
    };
  }
  if (entitled === null) {
    return {
      serving: false,
      unknown: true,
      reason:
        "This is your main address and the proof is in place. We could not check your plan just now, so we cannot confirm it is opening your shop — your free /s/ address keeps working either way.",
    };
  }
  return { serving: true, reason: null };
}

/** Q-08 (L4-07): ownership revalidation warning. The proof line is
 *  re-checked over time; absent proof starts a 7-day grace (mirrors
 *  the backend) during which the address still opens the shop, then
 *  it stops until the proof is seen again. Null = no warning. */
export function domainOwnershipView(
  domain: { ownershipCheckFailedSinceUtc?: string | null } | null | undefined,
  now: Date = new Date(),
): { level: "warning" | "lapsed"; text: string } | null {
  const since = domain?.ownershipCheckFailedSinceUtc;
  if (!since) return null;
  const sinceMs = Date.parse(since);
  if (!Number.isFinite(sinceMs)) return null;
  const graceEnd = sinceMs + 7 * 24 * 60 * 60 * 1000;
  if (now.getTime() >= graceEnd) {
    return {
      level: "lapsed",
      text: "We can no longer find the proof line for this address, so it has stopped opening your shop. Add the proof line again where you bought the address, then press Check now. Your free /s/ address keeps working.",
    };
  }
  const daysLeft = Math.max(1, Math.ceil((graceEnd - now.getTime()) / (24 * 60 * 60 * 1000)));
  return {
    level: "warning",
    text: `We can no longer find the proof line for this address. It will keep opening your shop for about ${daysLeft} more ${daysLeft === 1 ? "day" : "days"} — add the proof line again where you bought the address, then press Check now.`,
  };
}
