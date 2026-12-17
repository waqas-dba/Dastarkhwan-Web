/**
 * ONE status vocabulary for shop/branch open-paused state (UX-010).
 *
 * "Open" and "Paused" used to mean several different things on
 * different screens: a branch outside its opening hours badged
 * "Open", and a shop the owner paused shared its headline with a
 * shop paused because the plan lapsed — two states with different
 * remedies. Every surface that shows this state now takes its words
 * from here, so the same state reads the same everywhere and the
 * helper names the remedy.
 *
 * Axes, in the order they win:
 *   Closed lifecycle  -> "Closed forever" (terminal, never reopens)
 *   Draft lifecycle   -> "Not open yet"
 *   Suspended         -> "Paused by you" (the owner paused it)
 *   no entitled plan  -> "Paused — plan needed"
 *   outside hours     -> "Closed — outside hours"
 *   inside hours      -> "Open now"
 * Active with hours unknown (still loading, unreadable, or not
 * fetched on that surface) stays the plain "Open" — never a faked
 * "Open now".
 */

export type ShopStatusKey =
  | "open-now"
  | "open-hours-unknown"
  | "closed-outside-hours"
  | "paused-by-you"
  | "paused-plan"
  | "not-open-yet"
  | "closed-forever"
  | "unknown";

export interface ShopStatusWords {
  key: ShopStatusKey;
  /** Badge/headline words — identical on every surface for a state. */
  label: string;
  /** Plain sentence naming what it means and the remedy. */
  helper: string;
  tone: "success" | "warning" | "danger" | "neutral";
}

const LIFECYCLE = ["Draft", "Active", "Suspended", "Closed"] as const;
export type LifecycleStatus = (typeof LIFECYCLE)[number];

/** Backend enums arrive as name or number depending on the endpoint. */
export function lifecycleStatus(status: string | number | null | undefined): LifecycleStatus | null {
  if (typeof status === "number") return LIFECYCLE[status] ?? null;
  if (typeof status === "string") {
    if ((LIFECYCLE as readonly string[]).includes(status)) return status as LifecycleStatus;
    const n = Number(status);
    if (status.trim() !== "" && Number.isInteger(n)) return LIFECYCLE[n] ?? null;
  }
  return null;
}

export interface ShopStatusInput {
  /** Store or branch lifecycle status (name or number). */
  status: string | number | null | undefined;
  /** True only when known: no entitled plan pauses operations.
   *  Undefined = not checked on this surface, never assumed. */
  planPaused?: boolean;
  /** True/false when opening hours are known; null/undefined when
   *  they could not be checked. */
  withinHours?: boolean | null;
  /** Word for the thing itself, used in the helper sentence. */
  subject?: "shop" | "branch";
}

export function shopStatusWords({
  status,
  planPaused,
  withinHours,
  subject = "shop",
}: ShopStatusInput): ShopStatusWords {
  const thing = subject === "branch" ? "This branch" : "Your shop";
  switch (lifecycleStatus(status)) {
    case "Closed":
      return {
        key: "closed-forever",
        label: "Closed forever",
        helper: `${thing} is closed for good and cannot open again.`,
        tone: "danger",
      };
    case "Draft":
      return {
        key: "not-open-yet",
        label: "Not open yet",
        helper: `${thing} is not open to customers yet. Finish the “Before you open” list, then open it.`,
        tone: "warning",
      };
    case "Suspended":
      return {
        key: "paused-by-you",
        label: "Paused by you",
        helper: `You paused ${subject === "branch" ? "this branch" : "your shop"} — customers cannot order until you open it again.`,
        tone: "warning",
      };
    case "Active":
      if (planPaused) {
        return {
          key: "paused-plan",
          label: "Paused — plan needed",
          helper:
            "Ordering is paused because there is no active plan. Choose or pay for a plan in Plan & bills to open again.",
          tone: "warning",
        };
      }
      if (withinHours === false) {
        return {
          key: "closed-outside-hours",
          label: "Closed — outside hours",
          helper: `${thing} is outside its opening hours right now. It opens again at the set hours — change them in Opening hours if needed.`,
          tone: "warning",
        };
      }
      if (withinHours === true) {
        return {
          key: "open-now",
          label: "Open now",
          helper: `${thing} is open now, inside its opening hours.`,
          tone: "success",
        };
      }
      return {
        key: "open-hours-unknown",
        label: "Open",
        helper: `${thing} is open. Opening hours could not be checked just now.`,
        tone: "success",
      };
    default:
      return {
        key: "unknown",
        label: typeof status === "string" && status ? status : "Unknown",
        helper: "This status could not be read.",
        tone: "neutral",
      };
  }
}

/** The plan-paused words on their own, for the shell banner headline. */
export const PLAN_PAUSED_WORDS: ShopStatusWords = shopStatusWords({
  status: "Active",
  planPaused: true,
});

export interface OpeningHours {
  timezone: string;
  weekly: { day: number; intervals: { opensAt: string; closesAt: string }[] }[];
  specialDates: {
    date: string;
    isClosed: boolean;
    intervals: { opensAt: string; closesAt: string }[];
  }[];
}

function minutesOfDay(time: string): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(time);
  if (!m) return null;
  const mins = Number(m[1]) * 60 + Number(m[2]);
  return mins >= 0 && mins < 24 * 60 ? mins : null;
}

/**
 * Is `now` inside the branch's opening hours? Mirrors the backend
 * BranchHoursEvaluator: a special date replaces that date's weekly
 * hours (closed marker = no intervals), an overnight interval
 * (closes before it opens) covers the evening of its start day and
 * spills into the next morning, open is inclusive and close is
 * exclusive. Returns null when hours/timezone cannot be read —
 * unknown, never a guessed open or closed.
 */
export function withinOpeningHours(
  hours: OpeningHours | null | undefined,
  now: Date = new Date(),
): boolean | null {
  if (!hours || !hours.timezone) return null;
  let parts: Record<string, string>;
  try {
    parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-CA", {
        timeZone: hours.timezone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
        weekday: "short",
      })
        .formatToParts(now)
        .map((p) => [p.type, p.value]),
    );
  } catch {
    return null;
  }
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday ?? "");
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const nowMins = Number(parts.hour) * 60 + Number(parts.minute);
  if (weekday < 0 || !year || !month || !day || !Number.isFinite(nowMins)) return null;

  const dateKey = (offsetDays: number) => {
    const d = new Date(Date.UTC(year, month - 1, day + offsetDays));
    return {
      key: d.toISOString().slice(0, 10),
      weekday: (weekday + offsetDays + 7) % 7,
    };
  };
  const effective = (offsetDays: number) => {
    const { key, weekday: wd } = dateKey(offsetDays);
    const special = (hours.specialDates ?? []).find((s) => s.date === key);
    const raw = special
      ? special.isClosed
        ? []
        : special.intervals
      : ((hours.weekly ?? []).find((d) => Number(d.day) === wd)?.intervals ?? []);
    return raw
      .map((iv) => ({ open: minutesOfDay(String(iv.opensAt)), close: minutesOfDay(String(iv.closesAt)) }))
      .filter(
        (iv): iv is { open: number; close: number } =>
          iv.open !== null && iv.close !== null && iv.open !== iv.close,
      );
  };

  for (const iv of effective(0)) {
    if (iv.close > iv.open && nowMins >= iv.open && nowMins < iv.close) return true;
    if (iv.close < iv.open && nowMins >= iv.open) return true;
  }
  // Yesterday's overnight spill into this morning.
  for (const iv of effective(-1)) {
    if (iv.close < iv.open && nowMins < iv.close) return true;
  }
  return false;
}
