import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Clock, MapPin, Menu as MenuIcon, MessageCircle, ShoppingCart, UtensilsCrossed, X } from "lucide-react";
import { Link } from "react-router-dom";
import type { StorefrontConfig } from "@/features/storefront-theme/theme";
import { cn } from "@/lib/utils";
import { heroStatusText, OpenDot, ShopLogo } from "./shopInfo";
import { shopLookRootProps, ViewHoursButton } from "./shopLook";
import type { PublicBranch, StoreProfile } from "./types";
import "./storefront.css";
import { mediaSrcSet, resolveMediaUrl } from "@/lib/mediaUrl";
import { useModalBehaviour } from "@/components/ui/dialog";
import { CountBadge } from "@/components/ui/misc";
import { useLanguage } from "@/lib/i18n/language";
import { useT } from "@/lib/i18n/messages";
import { workflowMessages, type WorkflowKey } from "@/lib/i18n/workflows";
import { LanguageSelector } from "@/lib/i18n/LanguageSelector";
import { Bidi } from "@/lib/i18n/bidi";

export type InfoPageKey = "contact" | "branches" | "policy";

const NAV: { key: InfoPageKey | "menu"; labelKey: WorkflowKey; shortLabelKey: WorkflowKey; icon: typeof Clock; path: (slug: string) => string }[] = [
  { key: "menu", labelKey: "shop.menu", shortLabelKey: "shop.menu", icon: UtensilsCrossed, path: (slug) => `/s/${slug}#menu` },
  { key: "contact", labelKey: "shop.contactUs", shortLabelKey: "shop.contact", icon: MessageCircle, path: (slug) => `/s/${slug}/contact` },
  { key: "branches", labelKey: "shop.branches", shortLabelKey: "shop.branches", icon: MapPin, path: (slug) => `/s/${slug}/branches` },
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
  const t = useT(workflowMessages);
  if (layout === "menu") {
    return (
      <nav aria-label={t("shop.pages")} className="flex flex-col gap-1 p-2">
        {NAV.map(({ key, labelKey, icon: Icon, path }) => {
          const isActive = active === key;
          return (
            <Link
              key={key}
              to={path(slug)}
              onClick={onNavigate}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "flex min-h-touch items-center gap-2.5 rounded-card px-3 text-base font-bold transition active:scale-[0.99]",
                isActive ? "bg-brand text-on-brand" : "text-ink hover:bg-brand-soft",
              )}
            >
              <Icon className="h-5 w-5 shrink-0" aria-hidden />
              {t(labelKey)}
            </Link>
          );
        })}
      </nav>
    );
  }
  if (layout === "inline") {
    return (
      <nav aria-label={t("shop.pages")} className="flex flex-nowrap items-center justify-center gap-1 xl:gap-2">
        {NAV.map(({ key, labelKey, shortLabelKey, icon: Icon, path }) => {
          const isActive = active === key;
          return (
            <Link
              key={key}
              to={path(slug)}
              aria-label={t(labelKey)}
              onMouseEnter={() => void import("./ShopInfoPages")}
              onFocus={() => void import("./ShopInfoPages")}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "relative inline-flex min-h-touch shrink-0 items-center justify-center gap-1.5 whitespace-nowrap px-2.5 align-middle text-[15px] font-extrabold leading-none transition active:scale-95 xl:px-3",
                isActive
                  ? "text-brand-deep after:absolute after:inset-x-2.5 after:bottom-1 after:h-[3px] after:rounded-full after:bg-brand"
                  : "text-ink hover:text-brand-deep",
              )}
            >
              <Icon className="hidden h-5 w-5 shrink-0 min-[480px]:block" aria-hidden />
              <span className="sm:hidden">{t(shortLabelKey)}</span>
              <span className="hidden sm:inline">{t(labelKey)}</span>
            </Link>
          );
        })}
      </nav>
    );
  }
  return (
    <nav aria-label={t("shop.pages")} className="overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <div className="mx-auto flex w-max max-w-6xl items-center gap-1.5 px-4 py-2 sm:px-6">
        {NAV.map(({ key, labelKey, icon: Icon, path }) => {
          const isActive = active === key;
          return (
            <Link
              key={key}
              to={path(slug)}
              aria-label={t(labelKey)}
              onMouseEnter={() => void import("./ShopInfoPages")}
              onFocus={() => void import("./ShopInfoPages")}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "inline-flex min-h-touch shrink-0 items-center gap-1.5 rounded-control px-4 text-sm font-bold transition active:scale-95",
                isActive
                  ? "bg-brand text-on-brand shadow-card"
                  : "bg-warm text-ink ring-1 ring-line hover:bg-brand-soft",
              )}
            >
              <Icon className="h-5 w-5" aria-hidden />
              {t(labelKey)}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

/** All shop pages in the header nav, centered (owner ruling
 *  2026-12-15): links always visible in the header — centered between
 *  shop name and location/cart; on too-small screens a hamburger in
 *  the header opens the same links (owner ruling 2026-12-15). */
export function ShopHeaderNav({ slug, active }: { slug: string; active?: InfoPageKey | "menu" }) {
  return (
    <span className="hidden min-[970px]:block">
      <ShopInfoNav slug={slug} active={active} layout="inline" />
    </span>
  );
}

/** Too-small screens (owner ruling 2026-12-15): hamburger at the END
 *  of the header opens the page links as a WHOLE-SCREEN menu with a
 *  close icon at the end. */
export function ShopMobileMenu({
  slug,
  active,
  shopName,
  logoUrl,
  profile,
}: {
  slug: string;
  active?: InfoPageKey | "menu";
  shopName: string;
  logoUrl?: string | null;
  /** The portal renders on document.body, OUTSIDE the page's .sf-root,
   *  so the shop's published colours do not inherit — they must be
   *  spread on the portal root itself or the menu falls back to the
   *  default Dastarkhwan green on a coloured shop. */
  profile?: StoreProfile | null;
}) {
  const t = useT(workflowMessages);
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  // §16 standard behaviour: scroll-lock, focus trap, Escape, focus back.
  useModalBehaviour(open, () => setOpen(false), menuRef, true);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-expanded={open}
        aria-label={t("shop.openPagesMenu")}
        className="flex min-h-touch min-w-touch items-center justify-center text-ink transition active:scale-95 min-[970px]:hidden"
      >
        <MenuIcon className="h-7 w-7" aria-hidden />
      </button>
      {open
        ? createPortal(
            <div ref={menuRef} tabIndex={-1} className="sf-root fixed inset-0 z-[90] flex flex-col overflow-y-auto bg-surface min-[970px]:hidden" role="dialog" aria-modal="true" aria-label={t("shop.pages")} {...shopLookRootProps(profile)}>
          <div className="flex min-h-[64px] items-center justify-between gap-2 px-4 py-2">
            <span className="flex min-w-0 items-center gap-2.5">
              <ShopLogo
                logoUrl={logoUrl}
                name={shopName}
                className="h-10 w-10 shrink-0 rounded-card object-cover ring-1 ring-line"
                fallbackClassName="flex h-10 w-10 shrink-0 items-center justify-center rounded-card bg-brand text-base font-extrabold text-on-brand"
              />
              <span className="min-w-0 truncate text-lg font-extrabold tracking-tight text-ink"><Bidi>{shopName}</Bidi></span>
            </span>
            <button
              type="button"
              data-dialog-close
              onClick={() => setOpen(false)}
              aria-label={t("public.closeMenu")}
              className="flex min-h-touch min-w-touch shrink-0 items-center justify-center text-ink transition active:scale-95"
            >
              <X className="h-7 w-7" aria-hidden />
            </button>
          </div>
          <nav aria-label={t("shop.pages")} className="flex flex-1 flex-col px-6 pb-4 pt-4">
            {NAV.map(({ key, labelKey, icon: Icon, path }) => {
              const isActive = active === key;
              return (
                <Link
                  key={key}
                  to={path(slug)}
                  onClick={() => setOpen(false)}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "relative flex min-h-[52px] items-center gap-4 border-b border-line px-1 text-lg font-extrabold transition active:scale-[0.99]",
                    isActive
                      ? "text-brand-deep after:absolute after:inset-y-3 after:start-0 after:w-[4px] after:rounded-full after:bg-brand"
                      : "text-ink",
                  )}
                >
                  <Icon className="ms-3 h-6 w-6 shrink-0" aria-hidden />
                  {t(labelKey)}
                </Link>
              );
            })}
          </nav>
          <div className="px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
            <LanguageSelector />
          </div>
            </div>,
            document.body,
          )
        : null}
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
  active = "menu",
}: {
  profile: StoreProfile;
  cartCount: number;
  onCart: () => void;
  homeHref: string;
  /** "Delivery · Main Branch, Cantt" or null before a location is chosen. */
  locationLabel: string | null;
  /** The confirmed method, so the small line tells the truth
   *  ("Delivering to" vs "Picking up from") instead of always saying delivery. */
  method?: "delivery" | "pickup" | "dinein" | null;
  onChangeLocation: () => void;
  /** Which shop page is showing, for the centered nav highlight. */
  active?: InfoPageKey | "menu";
}) {
  const { lang } = useLanguage();
  const t = useT(workflowMessages);
  const smallLabel = method === "pickup" ? "Picking up from" : method === "dinein" ? "Eating at" : "Delivering to";
  const logo = (
    <ShopLogo
      logoUrl={profile.logoUrl}
      name={profile.name ?? ""}
      className="h-9 w-9 shrink-0 rounded-card object-cover ring-1 ring-line sm:h-10 sm:w-10"
      fallbackClassName="flex h-9 w-9 shrink-0 items-center justify-center rounded-card bg-brand text-base font-extrabold text-on-brand sm:h-10 sm:w-10"
    />
  );
  const locationButton = (
    <button
      type="button"
      onClick={onChangeLocation}
      aria-label={
        locationLabel
          ? `${smallLabel} ${locationLabel} — change location`
          : `${smallLabel} Select location — choose delivery or pickup and your branch`
      }
      title={locationLabel ?? undefined}
      className="flex min-h-touch w-full min-w-0 cursor-pointer items-center gap-1.5 px-1 py-1 text-start transition hover:opacity-80 active:scale-[0.99]"
    >
      <MapPin className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-caption font-semibold uppercase leading-tight tracking-wide text-muted">
          {smallLabel}
        </span>{" "}
        <span className="block truncate text-sm font-bold leading-tight text-ink">
          {locationLabel ?? "Select location"}
        </span>
      </span>
      <ChevronDown className="h-4 w-4 shrink-0 text-muted" aria-hidden />
    </button>
  );
  return (
    <header className="relative z-10 bg-surface">
      <div
        className="h-[3px] w-full"
        aria-hidden
        style={{
          background:
            "linear-gradient(90deg, var(--sf-primary, #145A46), var(--sf-accent, #D99A2B))",
        }}
      />
      <div className="mx-auto flex min-h-[64px] max-w-7xl flex-nowrap items-center gap-2 px-3 py-2 sm:gap-4 sm:px-6 lg:min-h-[72px] lg:gap-6">
        {/* The shop name has priority: it takes all leftover width and the
            location button (capped below) truncates instead. Before this
            the location's fixed width squeezed the name to "M.." at 360px. */}
        <a
          href={homeHref}
          className="order-1 flex min-h-touch min-w-0 flex-1 items-center gap-2.5 min-[970px]:max-w-60 min-[970px]:shrink"
        >
          {logo}
          <span
            // Owner ruling 2026-12-15: brand name always shows,
            // small screens included, logo or not.
            className="min-w-0 truncate text-base font-extrabold leading-tight tracking-tight text-ink min-[400px]:text-lg"
          >
            <Bidi>{profile.name}</Bidi>
          </span>
        </a>
        <div className="order-2 hidden min-w-0 flex-1 justify-center overflow-hidden px-1 min-[970px]:flex">
          <ShopHeaderNav slug={profile.slug} active={active} />
        </div>
        <div className="order-3 flex shrink-0 items-center justify-end gap-2 sm:gap-3">
        <div className="hidden min-w-0 max-w-48 shrink items-center justify-end min-[1080px]:flex">{locationButton}</div>
        <nav className="flex shrink-0 items-center" aria-label={t("shop.primary")}>
          <button
            type="button"
            onClick={onCart}
            aria-label={cartCount > 0 ? (lang === "ur" ? t("shop.cartItems", { count: cartCount }) : `Cart ${cartCount} item${cartCount === 1 ? "" : "s"}`) : t("shop.cart")}
            className="relative inline-flex min-h-touch items-center gap-1.5 px-1 text-sm font-bold text-ink transition hover:text-brand-deep active:scale-95"
          >
            <span className="order-2 hidden sm:inline">{t("shop.cart")}</span>{" "}
            <span className="relative order-1 flex shrink-0 items-center justify-center">
              <ShoppingCart className="h-5 w-5" aria-hidden />
              {/* DS-06: one CountBadge geometry; cart count is an
                  information count = brand fill (doc 08 §3.8). The
                  button's aria-label already names the count. */}
              <CountBadge count={cartCount} tone="brand" label="items in cart" className="absolute -end-2 -top-2" />
            </span>
          </button>
        </nav>
        <span className="hidden min-[970px]:inline-flex">
          <LanguageSelector compact />
        </span>
        <ShopMobileMenu slug={profile.slug} active={active} shopName={profile.name} logoUrl={profile.logoUrl} profile={profile} />
        </div>
      </div>
      {/* Small screens: location is a slim full-width bar under the
          header, not squeezed into the header row (owner ruling
          2026-12-15). Same popup, readable and easy to tap. */}
      <button
        type="button"
        onClick={onChangeLocation}
        aria-label={
          locationLabel
            ? `${locationLabel} Change — change location`
            : "Select delivery or pickup Change — choose your branch"
        }
        className="flex min-h-touch w-full items-center gap-2 border-t border-line bg-warm px-4 text-start transition active:scale-[0.99] min-[1080px]:hidden"
      >
        <MapPin className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-sm font-extrabold text-ink">
          {locationLabel ?? "Select delivery or pickup"}
        </span>{" "}
        <span className="shrink-0 text-sm font-bold text-brand-deep">{t("shop.change")}</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted" aria-hidden />
      </button>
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
  // showHours governs the Opening Hours hero action
  // only — the open/closed status itself is never hideable.
  const showStatus = !!branch?.availability;
  const statusBadge = branch && (showStatus || (config.showHours && !!branch.weeklyHours)) ? (
    <span className="inline-flex flex-wrap items-center gap-2">
    {showStatus ? (
    <span
      className={cn(
        "inline-flex min-h-6 items-center gap-1.5 rounded-badge px-2 py-[3px] text-xs font-semibold",
        config.template === "modern"
          ? "bg-black/70 text-white"
          : "bg-brand-soft text-brand-deep",
      )}
    >
      <OpenDot open={!!branch?.availability?.isOpen} />
      {heroStatusText(branch)}
    </span>
    ) : null}
      {/* Hours open in a compact hero popup
          from the menu hero — no timetable page/nav. */}
      {config.showHours ? (
      <ViewHoursButton
        branch={branch}
        label="Opening hours"
        className={cn(
          "inline-flex min-h-touch items-center rounded-badge px-3 py-1 text-sm font-bold underline-offset-4 transition hover:underline",
          config.template === "modern" ? "bg-black/70 text-white" : "bg-brand-soft text-brand-deep",
        )}
      />
      ) : null}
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
            style={{
              backgroundImage:
                "radial-gradient(circle at 85% -10%, rgb(255 255 255 / 0.22) 0 120px, transparent 121px), linear-gradient(135deg, var(--sf-primary, #145A46) 0%, var(--sf-deep, #0F4435) 100%)",
            }}
          />
        )}
        {/* Q-12b review fix: EVERY scrim stop is >=70% black, so the
            whole text block — status pill and the top of the h1
            included, however tall it grows — sits on >=70% black.
            Worst case (pure-white cover, lightest stop at the top):
            white text on 70%-black-over-white = ~8.5:1, AA for the
            small facts line too. The old via-45%/to-10% stops left
            the h1 top on a near-white cover. */}
        <div
          aria-hidden
          data-hero-scrim
          className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/75 to-black/70"
        />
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
