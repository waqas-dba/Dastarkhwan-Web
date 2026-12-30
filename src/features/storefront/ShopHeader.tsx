import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Clock, Info, MapPin, Menu as MenuIcon, MessageCircle, Phone, ShoppingBag, UtensilsCrossed, X } from "lucide-react";
import { Link } from "react-router-dom";
import type { StorefrontConfig } from "@/features/storefront-theme/theme";
import { cn } from "@/lib/utils";
import { OpenDot, ShopLogo, telHref } from "./shopInfo";
import { money } from "@/lib/format";
import { aboutConfigured, hoursConfigured, shopLookRootProps } from "./shopLook";
import type { PublicBranch, StoreProfile } from "./types";
import "./storefront.css";
import { mediaSrcSet, resolveMediaUrl } from "@/lib/mediaUrl";
import { useModalBehaviour } from "@/components/ui/dialog";
import { useT } from "@/lib/messages/messages";
import { workflowMessages, type WorkflowKey } from "@/lib/messages/workflows";

export type InfoPageKey = "contact" | "branches" | "policy" | "hours" | "about";

const NAV: { key: InfoPageKey | "menu"; labelKey?: WorkflowKey; label?: string; shortLabelKey?: WorkflowKey; icon: typeof Clock; path: (slug: string) => string; when?: "hours" | "about" }[] = [
  { key: "menu", labelKey: "shop.menu", shortLabelKey: "shop.menu", icon: UtensilsCrossed, path: (slug) => `/s/${slug}#menu` },
  { key: "contact", labelKey: "shop.contactUs", shortLabelKey: "shop.contact", icon: MessageCircle, path: (slug) => `/s/${slug}/contact` },
  { key: "branches", labelKey: "shop.branches", shortLabelKey: "shop.branches", icon: MapPin, path: (slug) => `/s/${slug}/branches` },
  // v6: Hours and Branches are separate pages; About is its own page
  // (never a menu section). Each link exists only when configured.
  { key: "hours", label: "Hours", icon: Clock, path: (slug) => `/s/${slug}/hours`, when: "hours" },
  { key: "about", label: "About", icon: Info, path: (slug) => `/s/${slug}/about`, when: "about" },
];

const NAV_DESCRIPTIONS: Record<string, string> = {
  menu: "See food and order",
  contact: "Call or message the shop",
  branches: "Find a branch near you",
  hours: "Opening times",
  about: "About this shop",
};

function navItems(showHours: boolean, showAbout: boolean) {
  return NAV.filter((item) =>
    item.when === "hours" ? showHours : item.when === "about" ? showAbout : true,
  );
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
  showAbout = false,
}: {
  slug: string;
  active?: InfoPageKey | "menu";
  layout?: "row" | "inline" | "menu";
  onNavigate?: () => void;
  showHours?: boolean;
  showAbout?: boolean;
}) {
  const t = useT(workflowMessages);
  const items = navItems(showHours, showAbout);
  if (layout === "menu") {
    return (
      <nav aria-label={t("shop.pages")} className="flex flex-col gap-1 p-2">
        {items.map(({ key, labelKey, label, icon: Icon, path }) => {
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
              {label ?? (labelKey ? t(labelKey) : "")}
            </Link>
          );
        })}
      </nav>
    );
  }
  if (layout === "inline") {
    return (
      <nav aria-label={t("shop.pages")} className="flex flex-nowrap items-center justify-center gap-1 xl:gap-2">
        {items.map(({ key, labelKey, label, shortLabelKey, icon: Icon, path }) => {
          const isActive = active === key;
          return (
            <Link
              key={key}
              to={path(slug)}
              aria-label={label ?? (labelKey ? t(labelKey) : "")}
              onMouseEnter={() => void import("./ShopInfoPages")}
              onFocus={() => void import("./ShopInfoPages")}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "relative inline-flex min-h-[48px] shrink-0 items-center justify-center gap-1 whitespace-nowrap px-1.5 align-middle text-sm font-medium leading-none transition active:scale-95 min-[1180px]:px-2.5 min-[1180px]:text-[15px]",
                isActive
                  ? "font-semibold text-brand-deep after:absolute after:inset-x-2.5 after:bottom-1 after:h-[3px] after:rounded-full after:bg-accent"
                  : "text-ink hover:text-brand-deep",
              )}
            >
              <Icon className="hidden" aria-hidden />
              <span className="sm:hidden">{label ?? (shortLabelKey ? t(shortLabelKey) : "")}</span>
              <span className="hidden sm:inline">{label ?? (labelKey ? t(labelKey) : "")}</span>
            </Link>
          );
        })}
      </nav>
    );
  }
  return (
    <nav aria-label={t("shop.pages")} className="overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <div className="mx-auto flex w-max max-w-6xl items-center gap-1.5 px-4 py-2 sm:px-6">
        {items.map(({ key, labelKey, label, icon: Icon, path }) => {
          const isActive = active === key;
          return (
            <Link
              key={key}
              to={path(slug)}
              aria-label={label ?? (labelKey ? t(labelKey) : "")}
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
              {label ?? (labelKey ? t(labelKey) : "")}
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
export function ShopHeaderNav({ slug, active, showHours, showAbout }: { slug: string; active?: InfoPageKey | "menu"; showHours?: boolean; showAbout?: boolean }) {
  return (
    <span className="hidden min-[768px]:block">
      <ShopInfoNav slug={slug} active={active} layout="inline" showHours={showHours} showAbout={showAbout} />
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
        // Label-in-name (WCAG 2.5.3, axe serious): the accessible
        // name starts with the visible word "More".
        aria-label={`More — ${t("shop.openPagesMenu")}`}
        className="flex min-h-[48px] items-center gap-1.5 rounded-control border border-[#d8cdb0] bg-[#f6f1e7] px-2.5 text-sm font-semibold text-ink transition active:scale-95 min-[768px]:hidden"
      >
        <MenuIcon className="h-5 w-5 max-[359px]:hidden" aria-hidden />
        More
      </button>
      {open
        ? createPortal(
            <div ref={menuRef} tabIndex={-1} className="sf-root fixed inset-0 z-[90] flex flex-col overflow-y-auto bg-[#fffdf8] min-[768px]:hidden" role="dialog" aria-modal="true" aria-label={t("shop.pages")} {...shopLookRootProps(profile)}>
          <div className="flex min-h-[64px] items-center justify-between gap-2 px-4 py-2">
            <span className="flex min-w-0 items-center gap-2.5">
              <ShopLogo
                logoUrl={logoUrl}
                name={shopName}
                className="h-10 w-10 shrink-0 rounded-card object-cover ring-1 ring-line"
                fallbackClassName="flex h-10 w-10 shrink-0 items-center justify-center rounded-card bg-brand text-base font-extrabold text-on-brand"
              />
              <span className="min-w-0 truncate text-lg font-extrabold tracking-tight text-ink">{shopName}</span>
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
            {navItems(hoursConfigured(profile), aboutConfigured(profile)).map(({ key, labelKey, label, icon: Icon, path }) => {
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
                      ? "text-brand-deep after:absolute after:inset-y-3 after:start-0 after:w-[4px] after:rounded-full after:bg-accent"
                      : "text-ink",
                  )}
                >
                  <Icon className="ms-3 h-6 w-6 shrink-0" aria-hidden />
                  <span>
                    <span className="block">{label ?? (labelKey ? t(labelKey) : "")}</span>
                    <span className="block text-sm font-normal text-muted">{NAV_DESCRIPTIONS[key]}</span>
                  </span>
                </Link>
              );
            })}
            {telHref(profile?.phone) ? (
              <a
                href={telHref(profile?.phone) ?? undefined}
                aria-label={`Call ${profile?.phone}`}
                className="relative flex min-h-[52px] items-center gap-4 border-b border-line px-1 text-lg font-semibold text-ink transition active:scale-[0.99]"
              >
                <Phone className="ms-3 h-6 w-6 shrink-0" aria-hidden />
                <span>
                  <span className="block">Call</span>
                  <span className="block text-sm font-normal text-muted">{profile?.phone}</span>
                </span>
              </a>
            ) : null}
          </nav>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

/** Top nav Option B refined + Cart 4 saffron ticket (owner
 *  2026-12-30): warm ivory bar, 3px saffron top rule, deep-green
 *  serif identity with open/branch sub-line, page links with saffron
 *  active underline, bordered location button with visible Change,
 *  outlined Call (configured phone only), filled saffron ticket cart
 *  (bag tile + green count badge + Cart word + food total; quiet
 *  ivory "Empty" when empty). Words Cart/Call/More/Change stay
 *  visible at 320px. Tablet 768-1179: links row 1, location+Call
 *  row 2. Desktop >=1180 one row. Static — never a sticky cart bar.
 *  (Outline ticket variant 5 exists in the prototype as an
 *  alternative; owner chose the filled ticket.) */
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
}) {
  const t = useT(workflowMessages);
  const smallLabel = method === "pickup" ? "Picking up from" : method === "dinein" ? "Eating at" : "Delivering to";
  const callHref = telHref(profile.phone);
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
          ? `${smallLabel} ${locationLabel} — change location`
          : `${smallLabel} Select location — choose delivery or pickup and your branch`
      }
      title={locationLabel ?? undefined}
      className="flex min-h-[48px] min-w-0 cursor-pointer items-center gap-2 rounded-control border border-[#d8cdb0] bg-[#f6f1e7] px-2.5 py-1 text-start transition hover:border-brand active:scale-[0.99]"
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
      <span className="shrink-0 text-[13px] font-semibold text-brand-deep underline underline-offset-[3px]">
        {t("shop.change")}
      </span>
    </button>
  );
  const callButton = callHref ? (
    <a
      href={callHref}
      aria-label={`Call the shop ${profile.phone}`}
      className="flex min-h-[48px] shrink-0 items-center gap-1.5 rounded-control border border-brand px-3.5 text-[15px] font-semibold text-brand-deep transition hover:bg-brand-soft active:scale-95"
    >
      <Phone className="h-5 w-5 max-[359px]:hidden" aria-hidden />
      Call
    </a>
  ) : null;
  return (
    <header className="relative z-10 border-b border-[#e0d6bd] bg-[#fffdf8]">
      <div
        className="h-[3px] w-full"
        aria-hidden
        style={{ background: "var(--sf-accent, #D99A2B)" }}
      />
      <div className="mx-auto flex min-h-[64px] max-w-7xl flex-nowrap items-center gap-1.5 px-2.5 py-2 min-[640px]:gap-3 sm:px-5 min-[1180px]:min-h-[72px]">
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
        <div className="order-2 hidden min-w-0 flex-1 justify-center overflow-hidden px-1 min-[768px]:flex">
          <ShopHeaderNav slug={profile.slug} active={active} showHours={hoursConfigured(profile)} showAbout={aboutConfigured(profile)} />
        </div>
        <div className="order-3 flex shrink-0 items-center justify-end gap-1.5 min-[640px]:gap-2.5">
          <div className="hidden min-w-0 shrink items-center min-[1180px]:flex">{locationButton}</div>
          <div className="hidden min-[1180px]:block">{callButton}</div>
          <nav className="flex shrink-0 items-center" aria-label={t("shop.primary")}>
            <button
              type="button"
              onClick={onCart}
              data-cart-ticket
              className={
                cartEmpty
                  ? "flex min-h-[48px] items-center gap-[7px] rounded-control border border-[#d8cdb0] bg-[#f6f1e7] py-[5px] pe-[11px] ps-[6px] text-ink transition hover:border-[#a97e24] active:scale-[0.98]"
                  : "flex min-h-[48px] items-center gap-[7px] rounded-control border border-[#c39a3f] bg-[#fbf0d7] py-[5px] pe-[11px] ps-[6px] text-[#17211c] transition hover:border-[#a97e24] hover:bg-[#fdf6e3] active:scale-[0.98]"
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
          <ShopMobileMenu slug={profile.slug} active={active} shopName={profile.name} logoUrl={profile.logoUrl} profile={profile} />
        </div>
      </div>
      {/* Below desktop: location row + Call at the end (tablet and
          phone). Same change-location sheet; words stay visible. */}
      <div className="flex items-stretch border-t border-[#00000014] bg-[#f6f1e7] min-[1180px]:hidden">
        <button
          type="button"
          onClick={onChangeLocation}
          aria-label={
            locationLabel
              ? `${locationLabel} Change — change location`
              : "Select delivery or pickup Change — choose your branch"
          }
          className="flex min-h-[48px] min-w-0 flex-1 items-center gap-2 px-3 text-start transition active:scale-[0.99] sm:px-4"
        >
          <MapPin className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden />
          <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">
            {locationLabel ?? "Select delivery or pickup"}
          </span>{" "}
          <span className="shrink-0 text-sm font-semibold text-brand-deep underline underline-offset-[3px]">{t("shop.change")}</span>
        </button>
        {callHref ? (
          <a
            href={callHref}
            aria-label={`Call the shop ${profile.phone}`}
            className="flex min-h-[48px] shrink-0 items-center gap-1.5 border-s border-[#00000014] px-3.5 text-[15px] font-semibold text-brand-deep transition hover:bg-brand-soft active:scale-95"
          >
            <Phone className="h-5 w-5 max-[359px]:hidden" aria-hidden />
            Call
          </a>
        ) : null}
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
