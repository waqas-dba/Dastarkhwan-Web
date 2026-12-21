import { useState, type ReactNode } from "react";
import { Navigation, Phone } from "lucide-react";
import { cn } from "@/lib/utils";
import { mediaSrcSet, resolveMediaUrl } from "@/lib/mediaUrl";
import { closedReason, formatClock, isOvernight } from "./orderType";
import type { PublicTimeInterval } from "./types";
import type { PublicBranch } from "./types";

/**
 * Single source for shop facts shown in more than one place on the
 * storefront (bar, hero, ordering strip, info cards, footer, branch
 * picker). Before this module each surface formatted times, addresses
 * and open/closed state its own way, so the same fact could read two
 * different ways on one page. Everything here is presentation of
 * backend truth — no fact is invented.
 */

/** Opening times arrive as a time of day ("09:00:00") or as a full timestamp. */
export function formatIntervalTime(raw: string | null | undefined): string {
  if (!raw) return "";
  if (raw.includes("T")) return formatClock(raw);
  const [h = "0", m = "00"] = raw.split(":");
  const hour = Number(h);
  if (Number.isNaN(hour)) return raw.slice(0, 5);
  const suffix = hour >= 12 ? "pm" : "am";
  const display = hour % 12 === 0 ? 12 : hour % 12;
  return `${display}:${m} ${suffix}`;
}

/** Order ways in the storefront's own plain words (the same words the
 *  location sheet and checkout use: takeaway is "Pickup" to customers).
 *  Only channels the backend currently composes as true are named —
 *  a false/absent channel is never promised. */
export function channelWords(branch: PublicBranch | undefined | null): string[] {
  const channels = branch?.channels;
  if (!channels) return [];
  return [
    channels.delivery ? "Delivery" : null,
    channels.takeaway ? "Pickup" : null,
    channels.dineIn ? "Dine-in" : null,
  ].filter((word): word is string => word !== null);
}

/** "Locality, City" — the short place name shown next to the branch. */
export function areaOf(branch: PublicBranch | undefined): string {
  return [branch?.address?.locality, branch?.address?.city].filter(Boolean).join(", ");
}

/** "Main Branch · Cantt, Lahore" (name alone when no area is known). */
export function branchLabel(branch: PublicBranch): string {
  const area = areaOf(branch);
  return area ? `${branch.name} · ${area}` : branch.name;
}

export function fullAddress(branch: PublicBranch | undefined): string {
  const a = branch?.address;
  if (!a) return "";
  // Q-10b (L8-05): the landmark ("near …") is often the most useful line
  // for finding a branch in Pakistan/AJK — it was searchable but never
  // displayed. Country stays out: every branch is domestic and the
  // province already places it.
  return [a.building, a.street, a.landmark, a.locality, a.city, a.district, a.province, a.postalCode]
    .filter(Boolean)
    .join(", ");
}

/** Q-10d (L8-10): the ONE tel: sanitiser — spaces/parens/dashes are
 *  display formatting, not a valid tel URI. Null when nothing dialable
 *  remains, so no surface renders a dead call link. */
export function telHref(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const cleaned = phone.replace(/[^0-9+]/g, "").replace(/(?!^)\+/g, "");
  return cleaned.replace(/\D/g, "").length >= 5 ? `tel:${cleaned}` : null;
}

/** Q-10a (L8-04): free/open-source directions (OpenStreetMap, owner
 *  rule — never Google). Only when the branch publishes a real pin;
 *  an address-text guess is never fabricated. */
export function directionsUrl(branch: PublicBranch | null | undefined): string | null {
  const lat = branch?.latitude;
  const lng = branch?.longitude;
  if (
    typeof lat !== "number" || typeof lng !== "number" ||
    !Number.isFinite(lat) || !Number.isFinite(lng) ||
    (lat === 0 && lng === 0)
  )
    return null;
  return `https://www.openstreetmap.org/directions?to=${lat}%2C${lng}`;
}

/** Q-10a (L8-04): "Directions" tap target; renders nothing without a
 *  published pin, so no surface shows a dead directions button. */
export function DirectionsLink({
  branch,
  className,
  children,
}: {
  branch: PublicBranch | null | undefined;
  className?: string;
  children?: ReactNode;
}) {
  const href = directionsUrl(branch);
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      aria-label={branch ? `Directions to ${branch.name}` : "Directions"}
      className={cn(
        "flex min-h-touch items-center justify-center gap-2 rounded-control border border-strong bg-surface px-3.5 py-2 text-sm font-extrabold text-ink transition hover:bg-brand-soft active:scale-95 motion-reduce:transition-none motion-reduce:active:scale-100 lg:min-h-10",
        className,
      )}
    >
      <Navigation className="h-5 w-5" aria-hidden />
      {children ?? "Directions"}
    </a>
  );
}

/** Q-10c (L8-06): the customer's saved branch first, the rest in
 *  payload order — info pages must not make a multi-branch customer
 *  hunt for (or misread) another branch's facts as theirs. */
export function selectedBranchFirst(
  branches: PublicBranch[],
  savedCode: string | null | undefined,
): PublicBranch[] {
  if (!savedCode) return branches;
  const saved = branches.find((b) => b.code === savedCode);
  if (!saved) return branches;
  return [saved, ...branches.filter((b) => b.code !== savedCode)];
}

/** Q-10d (L8-10): shop logo with a broken-image fallback — a dead logo
 *  URL shows the shop's first letter, never a broken-image icon. The
 *  caller keeps its exact sizing classes for both states. */
export function ShopLogo({
  logoUrl,
  name,
  className,
  fallbackClassName,
}: {
  logoUrl: string | null | undefined;
  name: string;
  className?: string;
  fallbackClassName?: string;
}) {
  const [failed, setFailed] = useState(false);
  const src = resolveMediaUrl(logoUrl);
  if (!src || failed) {
    return (
      <span aria-hidden className={fallbackClassName ?? className}>
        {name.trim().charAt(0).toUpperCase() || "?"}
      </span>
    );
  }
  return (
    <img
      src={src}
      srcSet={mediaSrcSet(logoUrl)}
      sizes="128px"
      width={128}
      height={128}
      alt=""
      className={className}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}

/** One interval in plain words; overnight closes are marked so
 *  "6:00 pm – 2:00 am" is never read as same-morning (E-10). */
export function intervalLabel(interval: PublicTimeInterval): string {
  return `${formatIntervalTime(interval.opensAt)} – ${formatIntervalTime(interval.closesAt)}${isOvernight(interval) ? " (next day)" : ""}`;
}

/** Today's EFFECTIVE hours in plain words from the verdict (special
 *  override applied), or null when the verdict carries no today set.
 *  Empty set + open = last night's overnight stint still serving. */
export function todayHoursLabel(branch: PublicBranch | undefined): string | null {
  const availability = branch?.availability;
  if (!availability?.todayIntervals) return null;
  if (availability.openFromPreviousDay && availability.todayIntervals.length === 0) {
    const till = formatClock(availability.nextClosingUtc, branch?.weeklyHours?.timezone);
    return till ? `Open from last night · till ${till}` : "Open from last night";
  }
  if (availability.todayIntervals.length === 0)
    return availability.todayHasSpecialHours ? "Closed today (special day)" : "Closed today";
  const hours = availability.todayIntervals.map(intervalLabel).join(", ");
  return availability.todayHasSpecialHours ? `Special hours today: ${hours}` : `Today: ${hours}`;
}

/** The one place the open/closed sentence is built (E-10): status +
 *  next change in BRANCH time + today's effective hours where they
 *  add information (split shift, special day, overnight spill) —
 *  "Open now · till 3:00 pm · Today: 9:00 am – 3:00 pm, 5:00 pm –
 *  11:00 pm" / "Closed now · Opens Mon 9:00 am · Closed today
 *  (special day)". Null when the branch does not publish availability. */
export function statusLineOf(branch: PublicBranch | undefined): string | null {
  const availability = branch?.availability;
  if (!availability) return null;
  const today = todayHoursLabel(branch);
  const todayAdds =
    today !== null &&
    (availability.todayHasSpecialHours === true ||
      availability.openFromPreviousDay === true ||
      (availability.todayIntervals?.length ?? 0) > 1 ||
      (!availability.isOpen && (availability.todayIntervals?.length ?? 0) > 0));
  if (availability.isOpen) {
    const base = availability.nextClosingUtc
      ? `Open now · till ${formatClock(availability.nextClosingUtc, branch?.weeklyHours?.timezone)}`
      : "Open now";
    return todayAdds && today && !today.startsWith("Open from last night")
      ? `${base} · ${today}`
      : base;
  }
  const base = closedReason(branch);
  return todayAdds && today ? `${base} · ${today}` : base;
}

/** Hero wording of the same truth (welcome / taking orders / browse). */
export function heroStatusText(branch: PublicBranch | undefined | null): string {
  const isOpen = branch?.availability?.isOpen ?? null;
  if (isOpen === null) return "Welcome in";
  // E-10/L7-06: the hero pill carries the same status truth as
  // everywhere else (till/opens in branch time), not bare open/closed.
  const status = statusLineOf(branch ?? undefined);
  if (isOpen) return !status || status === "Open now" ? "Open now · taking orders" : status;
  return status
    ? `${status} · menu is open to browse`
    : "Currently closed · menu is open to browse";
}

/** Green dot when open, red when closed. The words always sit next to it. */
export function OpenDot({ open }: { open: boolean }) {
  return (
    <span
      aria-hidden
      className={cn("h-2.5 w-2.5 shrink-0 rounded-full", open ? "bg-success" : "bg-danger")}
    />
  );
}

/** The shop's phone as a tap-to-call button. Renders nothing without a
 *  number, so no surface can show a dead call button. One implementation
 *  for every place the page offers a call. */
export function CallLink({
  phone,
  ariaLabel,
  className,
  children,
}: {
  phone: string | null | undefined;
  ariaLabel?: string;
  className?: string;
  children?: ReactNode;
}) {
  const href = telHref(phone);
  if (!href) return null;
  return (
    <a
      href={href}
      aria-label={ariaLabel}
      className={cn(
        "flex min-h-touch items-center justify-center gap-2 rounded-control border border-strong bg-surface px-3.5 py-2 text-sm font-extrabold text-ink transition hover:bg-brand-soft active:scale-95 motion-reduce:transition-none motion-reduce:active:scale-100 lg:min-h-10",
        className,
      )}
    >
      <Phone className="h-5 w-5" aria-hidden />
      {children ?? "Call us"}
    </a>
  );
}

/** E-10: "Fri 19 Dec: Closed (special day)" / "Fri 19 Dec: special
 *  hours 5:00 pm – 11:00 pm" for the next special date, or null. The
 *  date is a branch-local calendar date — formatted from its parts,
 *  never through a device-timezone Date. */
export function upcomingSpecialLabel(branch: PublicBranch | undefined): string | null {
  const special = branch?.availability?.upcomingSpecial;
  if (!special?.date) return null;
  const [y, m, d] = special.date.split("-").map(Number);
  if (!y || !m || !d) return null;
  const weekday = new Intl.DateTimeFormat("en-PK", { weekday: "short", timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
  const month = new Intl.DateTimeFormat("en-PK", { month: "short", timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
  const when = `${weekday} ${d} ${month}`;
  if (special.isClosed || special.intervals.length === 0)
    return `${when}: Closed (special day)`;
  return `${when}: special hours ${special.intervals.map(intervalLabel).join(", ")}`;
}
