import type { ReactNode } from "react";
import { Phone } from "lucide-react";
import { cn } from "@/lib/utils";
import { closedReason, formatClock } from "./orderType";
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
  return [a.building, a.street, a.locality, a.city, a.district, a.province, a.postalCode]
    .filter(Boolean)
    .join(", ");
}

/** The one place the open/closed sentence is built: "Open now · till 11:00 pm"
 *  or the closed reason ("Closed now · Opens 9:00 am"). Null when the branch
 *  does not publish availability. */
export function statusLineOf(branch: PublicBranch | undefined): string | null {
  const availability = branch?.availability;
  if (!availability) return null;
  if (availability.isOpen) {
    return availability.nextClosingUtc
      ? `Open now · till ${formatClock(availability.nextClosingUtc)}`
      : "Open now";
  }
  return closedReason(branch);
}

/** Hero wording of the same truth (welcome / taking orders / browse). */
export function heroStatusText(branch: PublicBranch | undefined | null): string {
  const isOpen = branch?.availability?.isOpen ?? null;
  if (isOpen === null) return "Welcome in";
  return isOpen ? "Open now · taking orders" : "Currently closed · menu is open to browse";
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
  if (!phone) return null;
  return (
    <a
      href={`tel:${phone}`}
      aria-label={ariaLabel}
      className={cn(
        "flex min-h-touch items-center justify-center gap-2 rounded-control border border-strong bg-surface px-4 py-2.5 text-base font-extrabold text-ink transition hover:bg-brand-soft active:scale-95",
        className,
      )}
    >
      <Phone className="h-5 w-5" aria-hidden />
      {children ?? "Call us"}
    </a>
  );
}
