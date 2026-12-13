import type { ReactNode } from "react";
import { Phone } from "lucide-react";
import { cn } from "@/lib/utils";
import { closedReason, formatClock } from "./orderType";
import type { PublicAvailability, PublicBranch } from "./types";

/**
 * Single source for shop facts shown in more than one place on the
 * storefront (bar, hero, ordering strip, info cards, footer, branch
 * picker). Before this module each surface formatted times, addresses
 * and open/closed state its own way, so the same fact could read two
 * different ways on one page. Everything here is presentation of
 * backend truth — no fact is invented.
 */

/** Branch-local wall time ("09:00:00") or an ISO instant → "9:00 am". */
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

/** "Locality, City" — the short area a customer recognises. */
export function areaOf(branch: PublicBranch | undefined | null): string {
  return [branch?.address?.locality, branch?.address?.city].filter(Boolean).join(", ");
}

/** "Main Branch · Cantt, Lahore" (name alone when no area is known). */
export function branchLabel(branch: PublicBranch): string {
  const area = areaOf(branch);
  return area ? `${branch.name} · ${area}` : branch.name;
}

/** Full postal-style address, empty string when the branch has none. */
export function fullAddress(branch: PublicBranch | undefined | null): string {
  const a = branch?.address;
  if (!a) return "";
  return [a.building, a.street, a.locality, a.city, a.district, a.province, a.postalCode]
    .filter(Boolean)
    .join(", ");
}

/**
 * The one open/closed sentence: "Open now · till 11:00 pm" /
 * "Closed now · Opens 5:00 pm". Null when availability is unknown —
 * unknown is never dressed up as closed. `showHours: false` (owner
 * hid clock times) keeps the functional state, drops the times.
 */
export function statusLineOf(
  branch: PublicBranch | undefined | null,
  showHours = true,
): string | null {
  const availability = branch?.availability;
  if (!availability) return null;
  if (!showHours) return availability.isOpen ? "Open now" : "Closed now";
  if (availability.isOpen) {
    const till = availability.nextClosingUtc
      ? ` · till ${formatClock(availability.nextClosingUtc)}`
      : "";
    return `Open now${till}`;
  }
  return closedReason(branch ?? undefined);
}

/** Hero wording of the same truth (welcome / taking orders / browse). */
export function heroStatusText(branch: PublicBranch | undefined | null): string {
  const isOpen = branch?.availability?.isOpen ?? null;
  if (isOpen === null) return "Welcome in";
  return isOpen ? "Open now · taking orders" : "Currently closed · menu is open to browse";
}

/**
 * Open/closed dot. Unknown availability is a neutral dot, never the
 * red closed one. Decorative — the words beside it carry the meaning
 * (callers add sr-only text where no visible words exist).
 */
export function OpenDot({
  availability,
  hero = false,
  className,
}: {
  availability: PublicAvailability | null | undefined;
  /** Hero pill styling (ringed dot on the cover) vs inline list dot. */
  hero?: boolean;
  className?: string;
}) {
  if (hero) {
    const tone =
      availability == null
        ? "sf-status-unknown"
        : availability.isOpen
          ? "sf-status-open"
          : "sf-status-closed";
    return <span aria-hidden className={cn("sf-status-dot", tone, className)} />;
  }
  return (
    <span
      aria-hidden
      className={cn(
        "h-2.5 w-2.5 shrink-0 rounded-full",
        availability == null ? "bg-muted" : availability.isOpen ? "bg-success" : "bg-danger",
        className,
      )}
    />
  );
}

/**
 * The one tap-to-call link. Renders nothing without a number, so no
 * surface can show a dead call button. Callers own the look via
 * className; the phone icon + label default to "Call us".
 */
export function CallLink({
  phone,
  className,
  ariaLabel,
  iconClassName = "h-4 w-4",
  children,
}: {
  phone: string | null | undefined;
  className?: string;
  ariaLabel?: string;
  iconClassName?: string;
  children?: ReactNode;
}) {
  if (!phone) return null;
  return (
    <a href={`tel:${phone}`} aria-label={ariaLabel} className={className}>
      <Phone className={iconClassName} aria-hidden /> {children ?? "Call us"}
    </a>
  );
}
