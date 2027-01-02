import { useState } from "react";
import { ChevronDown, Clock, MapPin, MessageCircle, ShoppingBag, UtensilsCrossed } from "lucide-react";
import { Link } from "react-router-dom";
import type { StorefrontConfig } from "@/features/storefront-theme/theme";
import { cn } from "@/lib/utils";
import { OpenDot, ShopLogo } from "./shopInfo";
import { money } from "@/lib/format";
import { hoursConfigured } from "./shopLook";
import type { PublicBranch, StoreProfile } from "./types";
import "./storefront.css";
import { mediaSrcSet, resolveMediaUrl } from "@/lib/mediaUrl";
import { useT } from "@/lib/messages/messages";
import { workflowMessages } from "@/lib/messages/workflows";
import { useShopRoute } from "./shopRoute";
import { shopBase } from "./shopLinks";

export type InfoPageKey = "contact" | "branches" | "policy" | "hours" | "about";

// Approved top nav (owner 2026-12-31): exactly these words, visible
// at every width — Food menu / Open time / Find us / Contact us.
// Open time exists only when hours are configured (truth); About
// lives in the footer, not the top nav.
const NAV: { key: InfoPageKey | "menu"; label: string; icon: typeof Clock; path: (base: string) => string; when?: "hours" }[] = [
  { key: "menu", label: "Food menu", icon: UtensilsCrossed, path: (base) => `${base}/menu#menu` },
  { key: "hours", label: "Open time", icon: Clock, path: (base) => `${base}/hours`, when: "hours" },
  { key: "branches", label: "Find us", icon: MapPin, path: (base) => `${base}/branches` },
  { key: "contact", label: "Contact us", icon: MessageCircle, path: (base) => `${base}/contact` },
];

function navItems(showHours: boolean) {
  return NAV.filter((item) => (item.when === "hours" ? showHours : true));
}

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
  showHours = false,
}: {
  slug: string;
  active?: InfoPageKey | "menu";
  layout?: "row" | "inline" | "menu";
  onNavigate?: () => void;
  showHours?: boolean;
}) {
  const route = useShopRoute();
  const base = route.slug ? route.base : shopBase(slug, false);
  const t = useT(workflowMessages);
  const items = navItems(showHours);
  if (layout === "menu") {
    return (
      <nav aria-label={t("shop.pages")} className="flex flex-col gap-1 p-2">
        {items.map(({ key, label, icon: Icon, path }) => {
          const isActive = active === key;
          return (
            <Link
              key={key}
              to={path(base)}
              onClick={onNavigate}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "flex min-h-touch items-center gap-2.5 rounded-card px-3 text-base font-bold transition active:scale-[0.99]",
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
      <nav aria-label={t("shop.pages")} className="flex flex-nowrap items-center justify-between gap-0.5 min-[768px]:justify-center min-[768px]:gap-1 xl:gap-2">
        {items.map(({ key, label, icon: Icon, path }) => {
          const isActive = active === key;
          return (
            <Link
              key={key}
              to={path(base)}
              aria-label={label}
              onMouseEnter={() => void import("./ShopInfoPages")}
              onFocus={() => void import("./ShopInfoPages")}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "relative inline-flex min-h-[48px] min-w-0 shrink items-center justify-center gap-1 whitespace-nowrap px-1 align-middle text-[13px] font-medium leading-none transition active:scale-95 min-[480px]:text-sm min-[768px]:shrink-0 min-[768px]:px-1.5 min-[1180px]:px-2.5 min-[1180px]:text-[15px]",
                isActive
                  ? "font-semibold text-brand-deep after:absolute after:inset-x-2.5 after:bottom-1 after:h-[3px] after:rounded-full after:bg-accent"
                  : "text-ink hover:text-brand-deep",
              )}
            >
              <Icon className="hidden" aria-hidden />
              <span className="min-w-0 truncate">{label}</span>
            </Link>
          );
        })}
      </nav>
    );
  }
  return (
    <nav aria-label={t("shop.pages")}>
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-1.5 px-4 py-2 sm:px-6">
        {items.map(({ key, label, icon: Icon, path }) => {
          const isActive = active === key;
          return (
            <Link
              key={key}
              to={path(base)}
              aria-label={label}
              onMouseEnter={() => void import("./ShopInfoPages")}
              onFocus={() => void import("./ShopInfoPages")}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "inline-flex min-h-touch min-w-0 shrink items-center gap-1.5 rounded-control px-3 text-sm font-bold transition active:scale-95 sm:px-4",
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

/** Approved links always visible in the header (owner 2026-12-31):
 *  centered on desktop, own row on phone — never behind a menu. */
export function ShopHeaderNav({ slug, active, showHours }: { slug: string; active?: InfoPageKey | "menu"; showHours?: boolean }) {
  return <ShopInfoNav slug={slug} active={active} layout="inline" showHours={showHours} />;
}

/** Approved top nav (owner 2026-12-31): Food menu / Open time /
 *  Find us / Contact us visible at every width (phone: second row,
 *  no More menu); branch location is a simple pin + branch words
 *  tap target — no "Change" word, no background, no outline; no
 *  Call button; cart has no outer box (bag tile + badge + Cart +
 *  total only). Static — never a sticky cart bar. */
export function ShopNavbar({
  profile,
  cartCount,
  cartTotal = 0,
  statusLabel,
  onCart,
  homeHref,
  locationLabel,
  method,
  onChangeLocation,
  active = "menu",
  mobileApp = false,
}: {
  profile: StoreProfile;
  cartCount: number;
  /** Food total only (fee/tax/service stay in cart/checkout). */
  cartTotal?: number;
  /** e.g. "Open now · Main Branch" — real branch truth only. */
  statusLabel?: string | null;
  onCart: () => void;
  homeHref: string;
  /** "Delivery · Main Branch, Cantt" or null before a location is chosen. */
  locationLabel: string | null;
  method?: "delivery" | "pickup" | "dinein" | null;
  onChangeLocation: () => void;
  active?: InfoPageKey | "menu";
  /** v7 mobile-app menu page: phone uses the bottom navigation
   *  (Menu/Search/Cart/Track/More), so the top link row and header
   *  cart hide below 640px. Tablet/desktop unchanged. */
  mobileApp?: boolean;
}) {
  const t = useT(workflowMessages);
  const smallLabel = method === "pickup" ? "Picking up from" : method === "dinein" ? "Eating at" : "Delivering to";
  const cartEmpty = cartCount === 0;
  // Label-in-name (WCAG 2.5.3, axe serious): no aria-label and no
  // aria-hidden on the ticket text — the accessible name IS the
  // visible text (badge count, "Cart", total / "Empty"), so voice
  // control users say exactly what they see.
  const logo = (
    <ShopLogo
      logoUrl={profile.logoUrl}
      name={profile.name ?? ""}
      className="h-[38px] w-[38px] shrink-0 rounded-control object-cover ring-1 ring-line min-[640px]:h-[42px] min-[640px]:w-[42px]"
      fallbackClassName="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-control bg-brand-deep font-serif text-lg font-semibold text-[#f6f1e7] min-[640px]:h-[42px] min-[640px]:w-[42px]"
    />
  );
  const locationButton = (
    <button
      type="button"
      onClick={onChangeLocation}
      aria-label={
        locationLabel
          ? `${smallLabel} ${locationLabel} — tap to change branch`
          : `${smallLabel} Select location — choose delivery or pickup and your branch`
      }
      title={locationLabel ?? undefined}
      className="flex min-h-[48px] min-w-0 cursor-pointer items-center gap-1.5 px-1 py-1 text-start transition active:scale-[0.99]"
    >
      <MapPin className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden />
      <span className="min-w-0">
        <span className="block truncate text-[11.5px] font-semibold leading-tight text-[#6b5a33]">
          {smallLabel}
        </span>{" "}
        <span className="block max-w-[150px] truncate text-sm font-semibold leading-tight text-ink">
          {locationLabel ?? "Select location"}
        </span>
      </span>
      <ChevronDown className="h-4 w-4 shrink-0 text-muted" aria-hidden />
    </button>
  );
  return (
    <header className="relative z-10 border-b border-[#e0d6bd] bg-[#fffdf8]">
      <div
        className="h-[3px] w-full"
        aria-hidden
        style={{ background: "var(--sf-accent, #D99A2B)" }}
      />
      <div className="mx-auto flex min-h-[64px] max-w-7xl flex-wrap items-center gap-x-1.5 gap-y-0 px-2.5 py-2 min-[640px]:gap-x-3 sm:px-5 min-[1180px]:min-h-[72px] min-[1180px]:flex-nowrap">
        <a
          href={homeHref}
          className="order-1 flex min-h-[48px] min-w-0 flex-1 items-center gap-2 min-[768px]:max-w-[230px] min-[768px]:shrink"
        >
          {logo}
          <span className="min-w-0">
            <span className="block break-words font-serif text-[16px] font-medium leading-[1.12] tracking-tight text-ink min-[640px]:text-xl">
              {profile.name}
            </span>
            {statusLabel ? (
              <span className="mt-0.5 block truncate text-[12.5px] leading-tight text-muted">
                {statusLabel.split(" · ")[0]}
                {statusLabel.includes(" · ") ? (
                  <span className="max-[420px]:hidden">{" · "}{statusLabel.split(" · ").slice(1).join(" · ")}</span>
                ) : null}
              </span>
            ) : null}
          </span>
        </a>
        <div className={cn("order-3 flex w-full min-w-0 justify-center px-0 min-[768px]:order-2 min-[768px]:w-auto min-[768px]:flex-1 min-[768px]:px-1", mobileApp && "max-[639px]:hidden")}>
          <ShopHeaderNav slug={profile.slug} active={active} showHours={hoursConfigured(profile)} />
        </div>
        <div className="order-2 flex shrink-0 items-center justify-end gap-1.5 min-[640px]:gap-2.5 min-[768px]:order-3">
          <div className="hidden min-w-0 shrink items-center min-[1180px]:flex">{locationButton}</div>
          <nav className={cn("flex shrink-0 items-center", mobileApp && "max-[639px]:hidden")} aria-label={t("shop.primary")}>
            <button
              type="button"
              onClick={onCart}
              data-cart-ticket
              className={
                "flex min-h-[48px] items-center gap-[7px] py-[5px] pe-1 ps-[2px] text-ink transition active:scale-[0.98]"
              }
            >
              <span
                className={
                  cartEmpty
                    ? "relative grid h-[30px] w-[30px] shrink-0 place-items-center rounded-control bg-[#e9dfc9] text-[#17211c] opacity-70"
                    : "relative grid h-[30px] w-[30px] shrink-0 place-items-center rounded-control bg-accent text-[#17211c]"
                }
              >
                <ShoppingBag className="h-[19px] w-[19px]" aria-hidden />
                {cartCount > 0 ? (
                  <span className="absolute -end-[7px] -top-[7px] grid h-[18px] min-w-[18px] place-items-center rounded-full border-2 border-[#fbf0d7] bg-brand px-1 text-[11px] font-semibold leading-none text-white">
                    {cartCount}
                  </span>
                ) : null}
              </span>
              <span className="flex flex-col items-start gap-px text-start leading-[1.12]">
                <span className="whitespace-nowrap text-[13.5px] font-semibold min-[640px]:text-sm">
                  {t("shop.cart")}
                </span>
                <span
                  className={
                    cartEmpty
                      ? "whitespace-nowrap text-xs font-medium tabular-nums text-[#6b5a33]"
                      : "whitespace-nowrap text-xs font-semibold tabular-nums text-[#7a4d0e]"
                  }
                >
                  {cartEmpty ? "Empty" : money(cartTotal, profile.currency)}
                </span>
              </span>
            </button>
          </nav>
        </div>
      </div>
      {/* Below desktop: simple branch location line — pin + words,
          tap to change. No Change word, no background, no outline,
          no Call. */}
      <div className="mx-auto flex max-w-7xl items-center px-2.5 min-[1180px]:hidden sm:px-5">
        <button
          type="button"
          onClick={onChangeLocation}
          aria-label={
            locationLabel
              ? `${locationLabel} — tap to change branch`
              : "Select delivery or pickup — choose your branch"
          }
          className="flex min-h-[44px] min-w-0 flex-1 items-center gap-1.5 text-start transition active:scale-[0.99]"
        >
          <MapPin className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden />
          <span className="min-w-0 truncate text-sm font-semibold text-ink">
            {locationLabel ?? "Select delivery or pickup"}
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 text-muted" aria-hidden />
        </button>
      </div>
    </header>
  );
}

/**
 * Hero, in the owner's published template. Only shop-provided words:
 * the shop's name, short description, current open state, and the hours
 * action. Branch and method stay in the selected-location control.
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
  const coverUrl = profile.showCover !== false && !coverFailed ? profile.coverUrl : null;
  const description = profile.descriptionShort?.trim() || null;
  // v6 hero: only the ordering-truth status — "Open now" / "Closed
  // now" with its dot. No opening-hours button and no closes/opens
  // time in the hero (hours live on the Hours page / footer link).
  const statusBadge = branch?.availability ? (
    <span
      className={cn(
        "inline-flex min-h-6 items-center gap-1.5 rounded-badge px-2 py-[3px] text-xs font-semibold",
        config.template === "modern"
          ? "bg-black/70 text-white"
          : "bg-brand-soft text-brand-deep",
      )}
    >
      <OpenDot open={branch.availability.isOpen} />
      {branch.availability.isOpen ? "Open now" : "Closed now"}
    </span>
  ) : null;

  if (config.template === "classic") {
    return (
      <div data-shop-hero="classic">
        {coverUrl ? (
          <div aria-hidden className="h-32 w-full overflow-hidden sm:h-44">
            <img
              src={resolveMediaUrl(coverUrl) ?? undefined}
              srcSet={mediaSrcSet(coverUrl)}
              sizes="100vw"
              width={1200}
              height={675}
              fetchPriority="high"
              decoding="async"
              alt=""
              className="h-full w-full object-cover"
              onError={() => setCoverFailed(true)}
            />
          </div>
        ) : null}
        <div className="mx-auto flex max-w-6xl flex-col items-center gap-2 px-4 py-6 text-center">
          {profile.logoUrl ? (
            <ShopLogo
              logoUrl={profile.logoUrl}
              name={profile.name}
              className="h-16 w-16 rounded-card object-cover ring-1 ring-line"
              fallbackClassName="flex h-16 w-16 items-center justify-center rounded-card bg-brand text-2xl font-extrabold text-on-brand ring-1 ring-line"
            />
          ) : null}
          {statusBadge}
          <h1 className="text-balance text-3xl font-extrabold leading-tight tracking-tight text-ink md:text-4xl">
            {profile.name}
          </h1>
          {description ? (
            <p className="max-w-2xl text-pretty text-base leading-relaxed text-muted md:text-lg">{description}</p>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div data-shop-hero="modern" className="mx-auto w-full max-w-6xl px-4 pt-3">
      <div className="sf-hero relative overflow-hidden bg-brand-deep text-white">
        {coverUrl ? (
          <img
            src={resolveMediaUrl(coverUrl) ?? undefined}
            srcSet={mediaSrcSet(coverUrl)}
            sizes="100vw"
            width={1200}
            height={675}
            fetchPriority="high"
            decoding="async"
            alt=""
            className="absolute inset-0 h-full w-full object-cover"
            onError={() => setCoverFailed(true)}
          />
        ) : (
          <div
            aria-hidden
            className="absolute inset-0"
            style={{ background: "var(--sf-deep, #0F4435)" }}
          />
        )}
        {/* Solid 70% black scrim (v6 solid): the whole text
            block sits on >=70% black even over a pure-white cover
            (white text ~8.5:1, AA for the small facts line too). */}
        {coverUrl ? <div aria-hidden data-hero-scrim className="absolute inset-0 bg-black/70" /> : null}
        <div className="relative flex min-h-[176px] flex-col items-start justify-end gap-2 px-4 py-5 md:min-h-[232px] md:px-8 md:py-7">
          {statusBadge}
          <h1 className="text-balance text-3xl font-extrabold leading-tight tracking-tight md:text-5xl">
            {profile.name}
          </h1>
          {description ? (
            <p className="max-w-2xl text-pretty text-base leading-relaxed text-white md:text-lg">{description}</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
