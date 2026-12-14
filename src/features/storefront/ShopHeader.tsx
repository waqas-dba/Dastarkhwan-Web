import { ChevronDown, MapPin, ShoppingBasket, ShoppingCart, UtensilsCrossed } from "lucide-react";
import type { StoreProfile } from "./types";

/** Navbar matching the reference storefront: a gradient top edge, a 52px
 *  bar on phones (logo + name, "Delivering to" on the right) and a 68px
 *  bar on desktop (logo + name, pill nav, "Delivering to"). Only real
 *  controls: the location button opens the location sheet and the pills
 *  scroll to the menu or open the cart. */
export function ShopNavbar({
  profile,
  phone: _phone,
  cartCount,
  onCart,
  homeHref,
  locationLabel,
  method,
  onChangeLocation,
}: {
  profile: StoreProfile;
  phone: string | null;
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
  const hasLogo = !!profile.logoUrl;
  const smallLabel = method === "pickup" ? "Picking up from" : "Delivering to";
  const locationButton = (
    <button
      type="button"
      onClick={onChangeLocation}
      aria-label={locationLabel ? `Ordering: ${locationLabel}. Change location` : "Choose delivery or pickup and your branch"}
      title={locationLabel ?? undefined}
      className="flex cursor-pointer flex-col items-start text-right"
    >
      <span className="ml-0.5 block text-[10px] font-medium uppercase tracking-wide text-stone-400">
        {smallLabel}
      </span>
      <span className="mt-0.5 inline-flex max-w-full items-center justify-end gap-1">
        <MapPin className="h-3.5 w-3.5 shrink-0 text-stone-400" aria-hidden />
        <span className="truncate text-[10px] font-bold uppercase tracking-wide text-stone-700">
          {locationLabel ?? "Select location"}
        </span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-stone-400" aria-hidden />
      </span>
    </button>
  );
  return (
    <nav className="relative z-10 bg-white">
      <div
        className="h-[3px] w-full"
        aria-hidden
        style={{
          background:
            "linear-gradient(90deg, var(--sf-primary, #145A46), color-mix(in srgb, var(--sf-primary, #145A46) 40%, white))",
        }}
      />
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        {/* Phone: logo + name, delivering-to on the right */}
        <div className="flex h-[52px] items-center justify-between md:hidden">
          <a href={homeHref} className="flex min-w-0 items-center gap-2.5">
            {hasLogo ? (
              <img
                src={profile.logoUrl ?? ""}
                alt=""
                className="h-9 w-9 shrink-0 rounded-xl object-cover ring-1 ring-stone-200"
              />
            ) : (
              <span
                aria-hidden
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand text-sm font-extrabold text-on-brand"
              >
                {(profile.name ?? "").trim().charAt(0).toUpperCase() || "?"}
              </span>
            )}
            <div className="min-w-0">
              <p className="truncate text-lg font-extrabold leading-tight tracking-tight text-stone-900">
                {profile.name}
              </p>
            </div>
          </a>
          <div className="max-w-[176px]">{locationButton}</div>
        </div>

        {/* Desktop: logo + name, pill nav, delivering-to on the right */}
        <div className="hidden h-[68px] items-center justify-between gap-6 md:flex">
          <a href={homeHref} className="flex shrink-0 items-center gap-3">
            {hasLogo ? (
              <img
                src={profile.logoUrl ?? ""}
                alt=""
                className="h-9 w-9 shrink-0 rounded-xl object-cover ring-1 ring-stone-200"
              />
            ) : (
              <span
                aria-hidden
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand text-sm font-extrabold text-on-brand"
              >
                {(profile.name ?? "").trim().charAt(0).toUpperCase() || "?"}
              </span>
            )}
            <div className="min-w-0">
              <p className="truncate text-lg font-extrabold leading-tight tracking-tight text-stone-900">
                {profile.name}
              </p>
            </div>
          </a>
          <nav className="flex items-center gap-0.5 rounded-full bg-stone-100 p-1" aria-label="Primary">
            <button
              type="button"
              onClick={onCart}
              className="relative inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-medium text-stone-600 transition hover:bg-white/70 hover:text-stone-900"
            >
              <span className="relative flex shrink-0 items-center justify-center">
                <ShoppingCart className="h-4 w-4" aria-hidden />
                {cartCount > 0 ? (
                  <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand px-0.5 text-[9px] font-bold text-on-brand">
                    {cartCount}
                  </span>
                ) : null}
              </span>
              <span>Cart</span>
            </button>
            <a
              href="#menu"
              aria-current="page"
              className="relative inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-[13px] font-medium text-stone-900 shadow-sm transition"
            >
              <span className="relative flex shrink-0 items-center justify-center">
                <UtensilsCrossed className="h-4 w-4" strokeWidth={2.35} aria-hidden />
              </span>
              <span>Menu</span>
            </a>
          </nav>
          <div className="flex max-w-[220px] shrink-0 items-center justify-end">{locationButton}</div>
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
