import { ChevronDown, MapPin, ShoppingBasket } from "lucide-react";
import { CallLink } from "./shopInfo";
import type { StoreProfile } from "./types";

/** Navbar: logo + name (links to this shop), the confirmed ordering
 *  location (method + branch) with Change, call and cart. Every control
 *  works — no decorative pills. Brand tokens only. */
export function ShopNavbar({
  profile,
  phone,
  cartCount,
  onCart,
  homeHref,
  locationLabel,
  onChangeLocation,
}: {
  profile: StoreProfile;
  phone: string | null;
  cartCount: number;
  onCart: () => void;
  homeHref: string;
  /** "Delivery · Main Branch, Cantt" or null before a location is chosen. */
  locationLabel: string | null;
  onChangeLocation: () => void;
}) {
  const hasLogo = !!profile.logoUrl;
  return (
    <nav className="relative z-10 border-b border-line bg-surface">
      <div className="h-[3px] w-full bg-brand" aria-hidden />
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-2 sm:px-6">
        <a href={homeHref} className="flex min-h-touch min-w-0 items-center gap-2.5">
          {hasLogo ? (
            <img src={profile.logoUrl ?? ""} alt="" className="h-10 w-10 shrink-0 rounded-xl object-cover ring-1 ring-line" />
          ) : (
            <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand text-base font-extrabold text-on-brand">
              {(profile.name ?? "").trim().charAt(0).toUpperCase() || "?"}
            </span>
          )}
          <span className="min-w-0">
            <span className="block truncate text-lg font-extrabold leading-tight tracking-tight text-ink">{profile.name}</span>
          </span>
        </a>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onChangeLocation}
            aria-label={locationLabel ? `Ordering: ${locationLabel}. Change location` : "Choose delivery or pickup and your branch"}
            className="flex min-h-touch items-center gap-1.5 rounded-full border border-line bg-warm px-3 text-start transition active:scale-95"
          >
            <MapPin className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden />
            <span className="min-w-0">
              <span className="block text-[13px] font-semibold leading-tight text-muted">
                {locationLabel ? "Ordering" : "Delivery or pickup?"}
              </span>
              <span className="block max-w-[38vw] truncate text-sm font-extrabold leading-tight text-ink sm:max-w-[240px]">
                {locationLabel ?? "Choose location"}
              </span>
            </span>
            <ChevronDown className="h-4 w-4 shrink-0 text-muted" aria-hidden />
          </button>
          <CallLink phone={phone} className="hidden min-h-touch px-3 md:flex" ariaLabel={`Call ${profile.name}`}>
            Call
          </CallLink>
          <button
            type="button"
            onClick={onCart}
            aria-label={cartCount > 0 ? `View order, ${cartCount} items` : "Your order is empty"}
            className="relative flex min-h-touch min-w-touch items-center justify-center rounded-full bg-brand text-on-brand transition active:scale-95"
          >
            <ShoppingBasket className="h-6 w-6" aria-hidden />
            {cartCount > 0 ? (
              <span className="absolute -end-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-surface px-1 text-[11px] font-extrabold text-brand-deep ring-2 ring-brand">
                {cartCount}
              </span>
            ) : null}
          </button>
        </div>
      </div>
    </nav>
  );
}

/** Hero section matching the reference: full-bleed image with gradient overlay,
 *  catchy headline and description. */
export function ShopHero({
  profile,
}: {
  profile: StoreProfile;
}) {
  return (
    <div className="relative mx-auto max-w-6xl overflow-hidden rounded-2xl min-h-[min(200px,36vh)] md:min-h-[min(280px,42vh)]">
      {profile.coverUrl ? (
        <img
          src={profile.coverUrl ?? ""}
          alt=""
          className="absolute inset-0 h-full w-full object-cover object-top"
        />
      ) : (
        <div
          aria-hidden
          className="absolute inset-0 h-full w-full bg-brand"
          style={{
            backgroundImage:
              "radial-gradient(circle at 85% -10%, rgb(255 255 255 / 0.22) 0 120px, transparent 121px), linear-gradient(135deg, var(--sf-primary) 0%, var(--sf-deep) 100%)",
          }}
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-r from-black/55 via-black/20 to-transparent" />
      <div className="absolute inset-0 flex items-start pt-5 md:pt-8 lg:pt-10 justify-start">
        <div className="w-full px-4 md:px-6 lg:px-8">
          <div className="max-w-full text-left">
            <h2 className="text-balance text-2xl font-extrabold leading-tight tracking-tight text-white md:text-4xl lg:text-5xl break-words">
              {profile.descriptionShort ?? "Fresh food, delivered fast."}
            </h2>
            <p className="mt-2 text-pretty text-sm leading-relaxed text-white/90 md:mt-3 md:text-base lg:text-lg max-w-full">
              Order from {profile.name} — fresh, tasty, made to satisfy every craving.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Sticky cart button on mobile (replaces the old ShopBar cart). */
export function ShopCartButton({
  cartCount,
  onCart,
}: {
  cartCount: number;
  onCart: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onCart}
      aria-label={cartCount > 0 ? `View order, ${cartCount} items` : "Your order is empty"}
      className="fixed bottom-4 right-4 z-50 relative flex min-h-touch min-w-touch items-center justify-center rounded-full bg-brand text-white shadow-card transition active:scale-95"
    >
      <ShoppingBasket className="h-6 w-6" aria-hidden />
      {cartCount > 0 ? (
        <span
          className="absolute -end-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-white px-1 text-[11px] font-extrabold text-brand ring-2 ring-brand"
        >
          {cartCount}
        </span>
      ) : null}
    </button>
  );
}
