import { Link } from "react-router-dom";
import { Building2, CircleDot, MapPin, Shapes } from "lucide-react";
import { branchTabUrl } from "./branchTabs";

/**
 * The four map places, kept apart in plain words (B3, UX-031): branch
 * pin, whole-shop building boundary, delivery areas, dine-in location
 * check. Shown wherever one of them is edited, with a link to each
 * one's own home — permission-true: a home this person may not open is
 * named in words, never linked into a refusal. Contextual too: a place
 * whose feature the plan does not include (delivery areas, building
 * area, dine-in check) is absent from these cross-links — the current
 * place always stays, so an attempt surface can still explain itself.
 * Unknown verdicts keep every card.
 */
export type GeoConceptKey = "pin" | "boundary" | "delivery" | "dine-in";

export function GeoConcepts({
  branchId,
  current,
  canOpenPin = false,
  canOpenBoundary = false,
  canOpenDelivery = false,
  canOpenDineIn = false,
  deliveryNotInPlan = false,
  dineInNotInPlan = false,
}: {
  branchId: string;
  current: GeoConceptKey;
  canOpenPin?: boolean;
  canOpenBoundary?: boolean;
  canOpenDelivery?: boolean;
  canOpenDineIn?: boolean;
  /** Known plan verdicts from the caller; false also means unknown,
   *  and unknown never hides a card. */
  deliveryNotInPlan?: boolean;
  dineInNotInPlan?: boolean;
}) {
  const allCards: {
    key: GeoConceptKey;
    icon: typeof MapPin;
    title: string;
    body: string;
    to: string;
    linkLabel: string;
    canOpen: boolean;
    closedWords: string;
  }[] = [
    {
      key: "pin",
      icon: MapPin,
      title: "Branch pin",
      body: "The pin that shows where this branch is. Delivery distance is measured from it.",
      to: branchTabUrl(branchId, "address"),
      linkLabel: "Open branch pin",
      canOpen: canOpenPin,
      closedWords: "Set on this branch's Address & map tab.",
    },
    {
      key: "boundary",
      icon: Building2,
      title: "Building area (whole shop)",
      body: "One area around your shop building on the map — the same for every branch, not set per branch.",
      to: "/app/store?tab=boundary",
      linkLabel: "Open building area",
      canOpen: canOpenBoundary,
      closedWords: "The shop owner or a shop manager sets it in Shop → Tables & QR → Building area.",
    },
    {
      key: "delivery",
      icon: Shapes,
      title: "Delivery areas",
      body: "Where this branch delivers food to customers. It does not check table guests.",
      to: `/app/store?tab=delivery&branchId=${branchId}`,
      linkLabel: "Open delivery settings",
      canOpen: canOpenDelivery,
      closedWords: "Set in Shop → Delivery settings by the shop owner or a manager.",
    },
    {
      key: "dine-in",
      icon: CircleDot,
      title: "Dine-in check (table guests)",
      body: "The area a table guest's phone must be inside when the location check is on. QR-only needs no location.",
      to: `/app/store?tab=tables-qr&branchId=${branchId}`,
      linkLabel: "Open dine-in check",
      canOpen: canOpenDineIn,
      closedWords: "Set in Shop → Tables & QR, for this branch.",
    },
  ];
  const cards = allCards.filter((c) => {
    if (c.key === current || c.key === "pin") return true;
    if (c.key === "delivery") return !deliveryNotInPlan;
    return !dineInNotInPlan;
  });
  if (cards.length <= 1) return null;
  return (
    <div className="mb-4">
      <p className="mb-2 text-sm font-semibold text-ink">
        {cards.length === 4
          ? "Four different map places — each is set in its own home:"
          : "Different map places — each is set in its own home:"}
      </p>
      <div className="grid gap-1.5 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((c) => (
          <div
            key={c.key}
            className={
              c.key === current
                ? "rounded-card border-2 border-brand bg-brand-soft/40 p-2.5"
                : "rounded-card border border-line bg-surface p-2.5"
            }
          >
            <p className="flex items-center gap-1.5 text-sm font-semibold text-ink">
              <c.icon className="h-4 w-4 shrink-0 text-brand" aria-hidden /> {c.title}
            </p>
            <p className="mt-0.5 text-xs text-muted">{c.body}</p>
            {c.key === current ? (
              <p className="inline-flex min-h-touch items-center text-sm font-semibold text-brand-deep lg:min-h-control">
                You are setting this here
              </p>
            ) : c.canOpen ? (
              <Link
                className="inline-flex min-h-touch items-center text-sm font-semibold text-brand lg:min-h-control"
                to={c.to}
              >
                {c.linkLabel}
              </Link>
            ) : (
              <p className="mt-0.5 text-xs text-muted">{c.closedWords}</p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
