import { useState } from "react";
import { ChevronDown, Clock, MapPin, Menu as MenuIcon, MessageCircle, ShoppingCart, UtensilsCrossed, X } from "lucide-react";
import { Link } from "react-router-dom";
import type { StorefrontConfig } from "@/features/storefront-theme/theme";
import { cn } from "@/lib/utils";
import { areaOf, heroStatusText, OpenDot } from "./shopInfo";
import type { PublicBranch, StoreProfile } from "./types";
import "./storefront.css";
import { resolveMediaUrl } from "@/lib/mediaUrl";

export type InfoPageKey = "hours" | "contact" | "branches";

const NAV: { key: InfoPageKey | "menu"; label: string; icon: typeof Clock; path: (slug: string) => string }[] = [
  { key: "menu", label: "Menu", icon: UtensilsCrossed, path: (slug) => `/s/${slug}#menu` },
  { key: "hours", label: "Opening hours", icon: Clock, path: (slug) => `/s/${slug}/hours` },
  { key: "contact", label: "Contact us", icon: MessageCircle, path: (slug) => `/s/${slug}/contact` },
  { key: "branches", label: "Branches", icon: MapPin, path: (slug) => `/s/${slug}/branches` },
];

/** Shop page links. Layouts: "inline" sits inside the header bar
 *  (desktop), "menu" is the header dropdown list (phone), "row" is the
 *  pill row the info pages use under their own header. Owner ruling
 *  2026-12-15: on the shop page these live IN the header menu/nav,
 *  never as a separate row above the hero. */
export function ShopInfoNav({
  slug,
  active,
  layout = "row",
  onNavigate,
}: {
  slug: string;
  active?: InfoPageKey | "menu";
  layout?: "row" | "inline" | "menu";
  onNavigate?: () => void;
}) {
  if (layout === "menu") {
    return (
      <nav aria-label="Shop pages" className="flex flex-col gap-1 p-2">
        {NAV.map(({ key, label, icon: Icon, path }) => {
          const isActive = active === key;
          return (
            <Link
              key={key}
              to={path(slug)}
              onClick={onNavigate}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "flex min-h-touch items-center gap-2.5 rounded-xl px-3 text-base font-bold transition active:scale-[0.99]",
                isActive ? "bg-brand text-on-brand" : "text-ink hover:bg-brand-soft",
              )}
            >
              <Icon className="h-5 w-5 shrink-0" aria-hidden />
              {label}
            </Link>
          );
        })}
      </nav>
    );
  }
  if (layout === "inline") {
    return (
      <nav aria-label="Shop pages" className="hidden items-center gap-0.5 lg:flex">
        {NAV.map(({ key, label, icon: Icon, path }) => {
          const isActive = active === key;
          return (
            <Link
              key={key}
              to={path(slug)}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "inline-flex min-h-touch shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-bold transition active:scale-95",
                isActive ? "bg-brand text-on-brand shadow-card" : "text-ink hover:bg-brand-soft",
              )}
            >
              <Icon className="h-5 w-5" aria-hidden />
              {label}
            </Link>
          );
        })}
      </nav>
    );
  }
  return (
    <nav aria-label="Shop pages" className="overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <div className="mx-auto flex w-max max-w-6xl items-center gap-1.5 px-4 py-2 sm:px-6">
        {NAV.map(({ key, label, icon: Icon, path }) => {
          const isActive = active === key;
          return (
            <Link
              key={key}
              to={path(slug)}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "inline-flex min-h-touch shrink-0 items-center gap-1.5 rounded-full px-4 text-sm font-bold transition active:scale-95",
                isActive
                  ? "bg-brand text-on-brand shadow-card"
                  : "bg-warm text-ink ring-1 ring-line hover:bg-brand-soft",
              )}
            >
              <Icon className="h-5 w-5" aria-hidden />
              {label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

/** All shop pages in the header nav (owner ruling 2026-12-15): inline
 *  in the header bar on desktop; below that a labelled Menu button in
 *  the bar opens the same links as a dropdown from the header. Never a
 *  separate row above the hero/page content, on any shop page. The
 *  parent header container must be relative for the dropdown. */
export function ShopHeaderNav({ slug, active }: { slug: string; active?: InfoPageKey | "menu" }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ShopInfoNav slug={slug} active={active} layout="inline" />
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-label="Shop pages menu"
        className="flex min-h-touch shrink-0 items-center gap-1.5 rounded-full bg-warm px-3 text-sm font-extrabold text-ink ring-1 ring-line transition hover:bg-brand-soft active:scale-95 lg:hidden"
      >
        {open ? <X className="h-5 w-5" aria-hidden /> : <MenuIcon className="h-5 w-5" aria-hidden />}
        Pages
      </button>
      {open ? (
        <div className="absolute inset-x-3 top-full z-20 mt-1 rounded-2xl border border-line bg-surface shadow-pop lg:hidden">
          <ShopInfoNav slug={slug} active={active} layout="menu" onNavigate={() => setOpen(false)} />
        </div>
      ) : null}
    </>
  );
}

/** Navbar: logo + shop name, Cart/Menu pills (desktop) and the location
 *  button. Every control is a real 44px target with readable labels, and
 *  colours come from the theme tokens .sf-root remaps to the shop's
 *  published palette — no fixed stone/white chrome. */
export function ShopNavbar({
  profile,
  cartCount,
  onCart,
  homeHref,
  locationLabel,
  method,
  onChangeLocation,
}: {
  profile: StoreProfile;
  cartCount: number;
  onCart: () => void;
  homeHref: string;
  /** "Delivery · Main Branch, Cantt" or null before a location is chosen. */
  locationLabel: string | null;
  /** The confirmed method, so the small line tells the truth
   *  ("Delivering to" vs "Picking up from") instead of always saying delivery. */
  method?: "delivery" | "pickup" | null;
  onChangeLocation: () => void;
}) {
  const smallLabel = method === "pickup" ? "Picking up from" : "Delivering to";
  const logo = profile.logoUrl ? (
    <img
      src={resolveMediaUrl(profile.logoUrl) ?? undefined}
      alt=""
      className="h-9 w-9 shrink-0 rounded-xl object-cover ring-1 ring-line sm:h-10 sm:w-10"
    />
  ) : (
    <span
      aria-hidden
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand text-base font-extrabold text-on-brand sm:h-10 sm:w-10"
    >
      {(profile.name ?? "").trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
  const locationButton = (
    <button
      type="button"
      onClick={onChangeLocation}
      aria-label={locationLabel ? `Ordering: ${locationLabel}. Change location` : "Choose delivery or pickup and your branch"}
      title={locationLabel ?? undefined}
      className="flex min-h-touch w-full min-w-0 cursor-pointer flex-col items-end justify-center rounded-xl px-1.5 py-1 text-end transition hover:bg-brand-soft active:scale-[0.99] sm:px-2"
    >
      <span className="block max-w-full truncate text-[11px] font-semibold uppercase tracking-wide text-muted sm:text-xs">
        {smallLabel}
      </span>
      <span className="inline-flex w-full min-w-0 items-center justify-end gap-1">
        <MapPin className="h-4 w-4 shrink-0 text-brand-deep" aria-hidden />
        <span className="min-w-0 truncate text-sm font-extrabold text-ink">
          {locationLabel ?? "Select location"}
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted" aria-hidden />
      </span>
    </button>
  );
  return (
    <nav className="relative z-10 bg-surface">
      <div
        className="h-[3px] w-full"
        aria-hidden
        style={{
          background:
            "linear-gradient(90deg, var(--sf-primary, #145A46), var(--sf-accent, #D99A2B))",
        }}
      />
      <div className="mx-auto flex min-h-[64px] max-w-7xl items-center justify-between gap-2 px-4 py-1 sm:gap-3 sm:px-6">
        {/* The shop name has priority: it takes all leftover width and the
            location button (capped below) truncates instead. Before this
            the location's fixed width squeezed the name to "M.." at 360px. */}
        <a
          href={homeHref}
          className="flex min-h-touch min-w-0 flex-1 basis-0 items-center gap-2.5 md:flex-[0_1_auto]"
        >
          {logo}
          <span className="min-w-0 truncate text-base font-extrabold leading-tight tracking-tight text-ink min-[400px]:text-lg">
            {profile.name}
          </span>
        </a>
        <nav className="hidden items-center gap-1 rounded-full bg-warm p-1 md:flex" aria-label="Primary">
          <button
            type="button"
            onClick={onCart}
            className="relative inline-flex min-h-touch items-center gap-1.5 rounded-full px-4 text-sm font-bold text-ink transition hover:bg-surface"
          >
            <span className="relative flex shrink-0 items-center justify-center">
              <ShoppingCart className="h-5 w-5" aria-hidden />
              {cartCount > 0 ? (
                <span className="absolute -right-2 -top-2 flex h-5 min-w-5 items-center justify-center rounded-full bg-brand px-1 text-[11px] font-extrabold text-on-brand">
                  {cartCount}
                </span>
              ) : null}
            </span>
            <span>Cart</span>
          </button>
        </nav>
        <div className="flex w-full max-w-[46%] min-w-0 items-center justify-end sm:max-w-[240px]">{locationButton}</div>
        <ShopHeaderNav slug={profile.slug} active="menu" />
      </div>
    </nav>
  );
}

/**
 * Hero, in the owner's published template. Only shop-provided words:
 * the shop's own short description, its name, and real branch facts
 * (open state when hours are shown, branch area). Nothing is invented —
 * a shop that wrote no description gets its name and facts, never a
 * delivery/quality promise it never made.
 *
 * Modern: name + description over the cover (or the themed panel when
 * the cover is hidden/absent). Classic: cover strip, then a centred
 * masthead below it; cover hidden = masthead only.
 */
export function ShopHero({
  profile,
  branch,
  config,
}: {
  profile: StoreProfile;
  branch?: PublicBranch;
  config: StorefrontConfig;
}) {
  // A cover that fails to load (deleted file, dead link) must fall back
  // to the themed panel, never a broken-image hero (owner report
  // 2026-12-15: cover added in store management, not showing).
  const [coverFailed, setCoverFailed] = useState(false);
  const coverUrl = config.showCover && !coverFailed ? profile.coverUrl : null;
  const description = profile.descriptionShort?.trim() || null;
  const area = areaOf(branch);
  const showStatus = config.showHours && !!branch?.availability;
  const statusPill = showStatus ? (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-bold",
        config.template === "modern"
          ? "bg-black/45 text-white"
          : "bg-brand-soft text-brand-deep",
      )}
    >
      <OpenDot open={!!branch?.availability?.isOpen} />
      {heroStatusText(branch)}
    </span>
  ) : null;
  const facts = [branch?.name, area].filter(Boolean).join(" · ");

  if (config.template === "classic") {
    return (
      <div data-shop-hero="classic">
        {coverUrl ? (
          <div aria-hidden className="h-32 w-full overflow-hidden sm:h-44">
            <img
              src={resolveMediaUrl(coverUrl) ?? undefined}
              alt=""
              className="h-full w-full object-cover"
              onError={() => setCoverFailed(true)}
            />
          </div>
        ) : null}
        <div className="mx-auto flex max-w-6xl flex-col items-center gap-2 px-4 py-6 text-center">
          {profile.logoUrl ? (
            <img src={resolveMediaUrl(profile.logoUrl) ?? undefined} alt="" className="h-16 w-16 rounded-2xl object-cover ring-1 ring-line" />
          ) : null}
          {statusPill}
          <h1 className="text-balance text-3xl font-extrabold leading-tight tracking-tight text-ink md:text-4xl">
            {profile.name}
          </h1>
          {description ? (
            <p className="max-w-2xl text-pretty text-base leading-relaxed text-muted md:text-lg">{description}</p>
          ) : null}
          {facts ? <p className="text-sm font-semibold text-muted">{facts}</p> : null}
        </div>
      </div>
    );
  }

  return (
    <div data-shop-hero="modern" className="mx-auto w-full max-w-6xl px-4 pt-3">
      <div className="sf-hero relative overflow-hidden rounded-[24px] bg-brand-deep text-white">
        {coverUrl ? (
          <img
            src={resolveMediaUrl(coverUrl) ?? undefined}
            alt=""
            className="absolute inset-0 h-full w-full object-cover"
            onError={() => setCoverFailed(true)}
          />
        ) : (
          <div
            aria-hidden
            className="absolute inset-0"
            style={{
              backgroundImage:
                "radial-gradient(circle at 85% -10%, rgb(255 255 255 / 0.22) 0 120px, transparent 121px), linear-gradient(135deg, var(--sf-primary, #145A46) 0%, var(--sf-deep, #0F4435) 100%)",
            }}
          />
        )}
        {/* Light scrim only where the words sit — the cover picture the
            owner uploaded must actually be visible. */}
        <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-black/55 via-black/10 to-transparent" />
        <div className="relative flex min-h-[176px] flex-col items-start justify-end gap-2 px-4 py-5 md:min-h-[232px] md:px-8 md:py-7">
          {statusPill}
          <h1 className="text-balance text-3xl font-extrabold leading-tight tracking-tight md:text-5xl">
            {profile.name}
          </h1>
          {description ? (
            <p className="max-w-2xl text-pretty text-base leading-relaxed text-white/90 md:text-lg">{description}</p>
          ) : null}
          {facts ? <p className="text-sm font-semibold text-white/85">{facts}</p> : null}
        </div>
      </div>
    </div>
  );
}
