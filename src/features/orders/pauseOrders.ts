import type { BranchDto } from "@/features/store-admin/api";

/**
 * Pause orders (Today shortcut): pure choices/labels over the
 * existing branch pause contract
 * (POST /store/branches/{id}/pause {pausedUntilUtc, reason},
 * POST .../resume). The reason is an operator note — the public
 * storefront never projects it (see PublicAvailability), so the
 * customer preview below is the generic paused words customers
 * actually see, never the note.
 */

export type PauseChoice = "30m" | "1h" | "2h" | "tomorrow" | "indefinite";

export const PAUSE_CHOICES: { id: PauseChoice; label: string; hint: string }[] = [
  { id: "30m", label: "30 minutes", hint: "Orders start again by themselves" },
  { id: "1h", label: "1 hour", hint: "Orders start again by themselves" },
  { id: "2h", label: "2 hours", hint: "Orders start again by themselves" },
  { id: "tomorrow", label: "Until tomorrow morning", hint: "Back at 9:00 am tomorrow" },
  { id: "indefinite", label: "Until I turn it back on", hint: "No automatic restart" },
];

/** Wall-clock parts of an instant in a timezone (branch clock). */
function zonedParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour") % 24,
    minute: get("minute"),
    second: get("second"),
  };
}

/** UTC instant for a wall time in a timezone (offset solved by
 *  iteration; exact for fixed-offset zones like Asia/Karachi and
 *  correct across DST for ordinary wall times). */
function zonedTimeToUtc(
  wall: { year: number; month: number; day: number; hour: number; minute: number },
  timeZone: string,
): Date {
  let guess = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
  for (let i = 0; i < 3; i++) {
    const p = zonedParts(new Date(guess), timeZone);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const diff = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute) - asUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess);
}

/** When orders come back for a choice; null = indefinite. */
export function pauseUntil(
  choice: PauseChoice,
  now: Date,
  timeZone: string | null | undefined,
): Date | null {
  switch (choice) {
    case "30m":
      return new Date(now.getTime() + 30 * 60_000);
    case "1h":
      return new Date(now.getTime() + 60 * 60_000);
    case "2h":
      return new Date(now.getTime() + 2 * 60 * 60_000);
    case "indefinite":
      return null;
    case "tomorrow": {
      const zone = timeZone || "Asia/Karachi";
      try {
        const today = zonedParts(now, zone);
        const tomorrow = new Date(Date.UTC(today.year, today.month - 1, today.day + 1));
        return zonedTimeToUtc(
          {
            year: tomorrow.getUTCFullYear(),
            month: tomorrow.getUTCMonth() + 1,
            day: tomorrow.getUTCDate(),
            hour: 9,
            minute: 0,
          },
          zone,
        );
      } catch {
        const fallback = new Date(now);
        fallback.setDate(fallback.getDate() + 1);
        fallback.setHours(9, 0, 0, 0);
        return fallback;
      }
    }
  }
}

const BRANCH_STATUS = ["Draft", "Active", "Suspended", "Closed"] as const;

export function branchIsActive(branch: Pick<BranchDto, "status">): boolean {
  const status =
    typeof branch.status === "number" ? BRANCH_STATUS[branch.status] : branch.status;
  return status === "Active";
}

/** Server truth; isPaused may be absent on an older backend — derive
 *  from the instants then (same rule as Branch detail). */
export function branchIsPaused(
  branch: Pick<BranchDto, "isPaused" | "pausedAtUtc" | "pausedUntilUtc">,
  now = Date.now(),
): boolean {
  return (
    branch.isPaused ??
    (!!branch.pausedAtUtc &&
      (!branch.pausedUntilUtc || new Date(branch.pausedUntilUtc).getTime() > now))
  );
}

/** "today 6:30 pm" / "tomorrow 9:00 am" / "Fri 6:30 pm" in the
 *  branch timezone; null when there is no stated time. */
export function pauseBackLabel(
  untilUtc: string | Date | null | undefined,
  timeZone: string | null | undefined,
  now = new Date(),
): string | null {
  if (!untilUtc) return null;
  const until = untilUtc instanceof Date ? untilUtc : new Date(untilUtc);
  if (Number.isNaN(until.getTime())) return null;
  const zone = timeZone || "Asia/Karachi";
  try {
    const time = new Intl.DateTimeFormat("en-PK", {
      hour: "numeric",
      minute: "2-digit",
      timeZone: zone,
    }).format(until);
    const dayKey = (d: Date) => {
      const p = zonedParts(d, zone);
      return `${p.year}-${p.month}-${p.day}`;
    };
    if (dayKey(until) === dayKey(now)) return `today ${time}`;
    if (dayKey(until) === dayKey(new Date(now.getTime() + 24 * 60 * 60_000)))
      return `tomorrow ${time}`;
    const day = new Intl.DateTimeFormat("en-PK", { weekday: "short", timeZone: zone }).format(
      until,
    );
    return `${day} ${time}`;
  } catch {
    return new Intl.DateTimeFormat("en-PK", { hour: "numeric", minute: "2-digit" }).format(until);
  }
}

/** The exact plain words customers see while paused (storefront
 *  closedReason): generic, with the back time when one is stated. */
export function customerPausePreview(
  untilUtc: string | Date | null | undefined,
  timeZone: string | null | undefined,
  now = new Date(),
): string {
  if (!untilUtc) return "Paused for a while";
  const until = untilUtc instanceof Date ? untilUtc : new Date(untilUtc);
  if (Number.isNaN(until.getTime())) return "Paused for a while";
  const zone = timeZone || "Asia/Karachi";
  try {
    const time = new Intl.DateTimeFormat("en-PK", {
      hour: "numeric",
      minute: "2-digit",
      timeZone: zone,
    }).format(until);
    const dayKey = (d: Date) => {
      const p = zonedParts(d, zone);
      return `${p.year}-${p.month}-${p.day}`;
    };
    if (dayKey(until) === dayKey(now)) return `Paused for a while · Back at ${time}`;
    const day = new Intl.DateTimeFormat("en-PK", { weekday: "short", timeZone: zone }).format(
      until,
    );
    return `Paused for a while · Back at ${day} ${time}`;
  } catch {
    return "Paused for a while";
  }
}
