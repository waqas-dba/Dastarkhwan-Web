import { ArrowRight, Clock, MapPin, ShoppingBasket } from "lucide-react";
import { cn } from "@/lib/utils";
import { CallLink, OpenDot, areaOf, formatIntervalTime, heroStatusText } from "./shopInfo";
import type { PublicBranch, StoreProfile } from "./types";

/**
 * The one shop header: sticky ShopBar (identity + call + basket) and
 * ShopHero (modern = name over the cover, classic = name under the
 * cover strip). One implementation for both templates — the template
 * only changes where the name sits, never which facts show.
 */

/** Sticky top bar: identity + call + basket, always reachable. */
export function ShopBar({
  profile,
  phone,
  cartCount,
  onCart,
  showAbout,
  showMenu,
}: {
  profile: StoreProfile;
  phone: string | null;
  cartCount: number;
  onCart: () => void;
  showAbout: boolean;
  showMenu: boolean;
}) {
  return (
    <header className="sf-site-header sticky top-0 z-40">
      <div className="mx-auto flex min-h-[68px] w-full max-w-7xl items-center gap-3 px-4 sm:px-7">
        {profile.logoUrl ? (
          <img src={profile.logoUrl} alt="" width={44} height={44} decoding="async" className="aspect-square h-11 w-11 shrink-0 rounded-xl object-cover" />
        ) : (
          <span aria-hidden className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-brand text-lg font-extrabold text-white">
            {profile.name.trim().charAt(0).toUpperCase() || "?"}
          </span>
        )}
        <span className="min-w-0 flex-1 truncate text-base font-extrabold tracking-tight text-ink sm:text-lg">{profile.name}</span>
        {/* Anchors only for sections that actually render (configured
            switches + real content) — never a dead jump. */}
        <nav aria-label="Restaurant website" className="hidden items-center gap-1 text-sm font-bold text-muted lg:flex">
          <a href="#top" className="inline-flex min-h-touchlg items-center px-3 hover:text-brand focus-visible:outline focus-visible:outline-[3px]">Home</a>
          {showMenu ? <a href="#menu" className="inline-flex min-h-touchlg items-center px-3 hover:text-brand focus-visible:outline focus-visible:outline-[3px]">Menu</a> : null}
          {showAbout ? <a href="#about" className="inline-flex min-h-touchlg items-center px-3 hover:text-brand focus-visible:outline focus-visible:outline-[3px]">About</a> : null}
          <a href="#visit" className="inline-flex min-h-touchlg items-center px-3 hover:text-brand focus-visible:outline focus-visible:outline-[3px]">Contact</a>
        </nav>
        {showMenu ? (
          <a href="#menu" className="inline-flex min-h-touchlg shrink-0 items-center gap-1 rounded-full bg-brand px-4 text-sm font-extrabold text-white shadow-card transition hover:bg-brand-deep active:scale-95">
            Order
          </a>
        ) : null}
        {/* No app Light/Dark toggle here: the storefront is pinned light
            (.sf-root shop colours) whatever the app theme is, so the
            toggle changed nothing a customer can see — a dead control.
            Shop colours are the shop's. */}
        <CallLink
          phone={phone}
          ariaLabel={`Call ${profile.name}`}
          iconClassName="h-5 w-5"
          className="hidden min-h-touchlg items-center gap-2 rounded-full px-3 text-sm font-extrabold text-brand transition hover:bg-brand-soft sm:flex"
        >
          <span>Call</span>
        </CallLink>
        <button type="button" onClick={onCart} aria-label={cartCount > 0 ? `View order, ${cartCount} items` : "Your order is empty"} className="relative flex min-h-touchlg min-w-touchlg items-center justify-center rounded-full bg-brand text-white transition active:scale-95">
          <ShoppingBasket className="h-6 w-6" aria-hidden />
          {cartCount > 0 ? (
            <span className="absolute -end-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-white px-1 text-[11px] font-extrabold text-brand ring-2 ring-brand">{cartCount}</span>
          ) : null}
        </button>
      </div>
    </header>
  );
}

/**
 * Restaurant identity hero — the shop's own front door, no admin language.
 * Modern: full-bleed cover (or designed brand pattern) with the name over
 * it, bottom-anchored so the status pill can never clip at the top.
 * Classic: a cover strip, then a centred masthead BELOW it on paper —
 * a genuinely different layout, not a recolour. Both carry logo, honest
 * open/closed state, branch/area, today's hours and tap-to-call.
 */
export function ShopHero({
  profile,
  branch,
  showCover,
  showHours,
  template,
  phone,
}: {
  profile: StoreProfile;
  branch?: PublicBranch;
  showCover: boolean;
  showHours: boolean;
  template: "modern" | "classic";
  phone: string | null;
}) {
  const availability = branch?.availability;
  const area = areaOf(branch);
  const hasCover = !!(profile.coverUrl && showCover);
  // PS-02: showHours=false hides the status pill and today's hours here.
  // Open/closed truth still shows where it is functional — the ordering
  // strip (no clock times) and the closed-menu banner.
  const statusPill = (extra?: string) =>
    showHours ? (
      <p className={cn("sf-hero-eyebrow", extra)}>
        <OpenDot availability={availability} hero />
        {heroStatusText(branch)}
      </p>
    ) : null;
  const facts = (
    <>
      {branch ? <span className="inline-flex items-center gap-1.5"><MapPin className="h-4 w-4 shrink-0" aria-hidden />{branch.name}{area ? ` · ${area}` : ""}</span> : null}
      {showHours && availability?.todayIntervals?.[0] ? <span className="inline-flex items-center gap-1.5"><Clock className="h-4 w-4 shrink-0" aria-hidden />Today {formatIntervalTime(availability.todayIntervals[0].opensAt)}–{formatIntervalTime(availability.todayIntervals[0].closesAt)}</span> : null}
    </>
  );
  const logo = profile.logoUrl ? (
    <img src={profile.logoUrl} alt="" width={72} height={72} decoding="async" className="sf-hero-logo aspect-square" />
  ) : null;
  const actions = (callClassName: string) => (
    <div className="sf-hero-actions">
      <a href="#menu" className="sf-hero-cta">See menu &amp; order <ArrowRight className="h-4 w-4" aria-hidden /></a>
      <CallLink phone={phone} className={callClassName} />
    </div>
  );

  if (template === "classic") {
    return (
      <header className="sf-hero">
        {/* PS-12: cover off means no strip at all in Classic (the
            preview shows the same); cover on with no photo keeps the
            designed pattern strip. */}
        {hasCover ? (
          <div className="sf-hero-cover-strip"><img src={profile.coverUrl!} alt="" width={1800} height={600} fetchPriority="high" decoding="async" /></div>
        ) : showCover ? (
          <div className="sf-hero-cover-strip sf-hero-pattern" aria-hidden />
        ) : null}
        <div className="sf-hero-masthead">
          {logo}
          {statusPill("sf-hero-eyebrow-classic")}
          <h1>{profile.name}</h1>
          {profile.descriptionShort ? <p className="sf-hero-tagline">{profile.descriptionShort}</p> : null}
          <div className="sf-hero-facts">{facts}</div>
          {actions("sf-hero-call")}
        </div>
      </header>
    );
  }

  return (
    <header className={cn("sf-hero", !hasCover && "sf-hero-pattern")}>
      {hasCover ? <img src={profile.coverUrl!} alt="" width={1800} height={900} fetchPriority="high" decoding="async" /> : null}
      <div className="sf-hero-copy">
        <div className="flex items-center gap-3">
          {logo}
          {statusPill()}
        </div>
        <h1>{profile.name}</h1>
        {profile.descriptionShort ? <p className="max-w-xl text-base text-white/90 sm:text-lg">{profile.descriptionShort}</p> : null}
        {actions("sf-hero-call sf-hero-call-dark")}
        <div className="sf-hero-facts">{facts}</div>
      </div>
    </header>
  );
}
