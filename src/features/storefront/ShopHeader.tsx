import { MapPin, ShoppingBasket, UtensilsCrossed } from "lucide-react";
import { cn } from "@/lib/utils";
import { CallLink, OpenDot, areaOf, statusLineOf } from "./shopInfo";
import type { PublicBranch, StoreProfile } from "./types";

/** Navbar matching the reference: gradient top border, logo + name,
 *  delivery-location selector, and desktop nav pills (Track/Cart/Menu/AI chat/You). */
export function ShopNavbar({
  profile,
  phone,
  cartCount,
  onCart,
  deliveryLocation,
  onChangeDeliveryLocation,
}: {
  profile: StoreProfile;
  phone: string | null;
  cartCount: number;
  onCart: () => void;
  deliveryLocation: string | null;
  onChangeDeliveryLocation: (loc: string) => void;
}) {
  const hasLogo = !!profile.logoUrl;
  return (
    <nav className="relative z-10 bg-white">
      {/* Gradient top border */}
      <div
        className="h-[3px] w-full"
        style={{
          background: "linear-gradient(90deg, #d93832, color-mix(in srgb, #d93832 40%, white))",
        }}
      />
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        {/* Mobile: logo + name + delivering-to button */}
        <div className="flex h-[52px] items-center justify-between md:hidden">
          <a
            href="#"
            className="flex min-w-0 items-center gap-2.5"
          >
            {hasLogo ? (
              <img
                src={profile.logoUrl ?? ""}
                alt=""
                className="h-9 w-9 shrink-0 rounded-xl object-cover ring-1 ring-stone-200"
              />
            ) : (
              <span
                aria-hidden
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand text-[14px] font-extrabold"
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
          <button
            type="button"
            className="shrink-0 text-right flex flex-col items-start cursor-pointer"
            aria-label="Delivery location"
            title={deliveryLocation ?? "Select location"}
            onClick={() => onChangeDeliveryLocation(deliveryLocation ?? "")}
          >
            <span className="ml-0.5 block text-[10px] font-medium uppercase tracking-wide text-stone-400">
              Delivering to
            </span>
            <span className="mt-0.5 inline-flex max-w-full items-center justify-end gap-1">
              <MapPin className="h-3.5 w-3.5 shrink-0 text-stone-400" aria-hidden />
              <span className="truncate text-[10px] font-bold uppercase tracking-wide text-stone-700">
                {deliveryLocation ?? "Select location"}
              </span>
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                className="lucide lucide-chevron-down h-3.5 w-3.5 shrink-0 text-stone-400"
                aria-hidden
              >
                <path d="m6 9 6 6 6-6" />
              </svg>
            </span>
          </button>
        </div>

        {/* Desktop: logo + name + nav pills + delivering-to button */}
        <div className="hidden h-[68px] items-center justify-between gap-6 md:flex">
          <a
            href="#"
            className="flex shrink-0 items-center gap-3"
          >
            {hasLogo ? (
              <img
                src={profile.logoUrl ?? ""}
                alt=""
                className="h-9 w-9 shrink-0 rounded-xl object-cover ring-1 ring-stone-200"
              />
            ) : (
              <span
                aria-hidden
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand text-[14px] font-extrabold"
              >
                {profile.name.trim().charAt(0).toUpperCase() || "?"}
              </span>
            )}
            <div className="min-w-0">
              <p className="truncate text-lg font-extrabold leading-tight tracking-tight text-stone-900">
                {profile.name}
              </p>
            </div>
          </a>
          <nav className="flex items-center gap-0.5 rounded-full bg-stone-100 p-1" aria-label="Primary">
            <a
              className="relative inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-medium transition text-stone-600 hover:bg-white/70 hover:text-stone-900"
              href="/track-order"
            >
              <span className="relative flex shrink-0 items-center justify-center">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="24"
                  height="24"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="lucide lucide-package h-4 w-4"
                  aria-hidden
                >
                  <path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z" />
                  <path d="M12 22V12" />
                  <path d="m3.3 7 7.703 4.734a2 2 0 0 0 1.994 0L20.7 7" />
                  <path d="m7.5 4.27 9 5.15" />
                </svg>
              </span>
              <span>Track</span>
            </a>
            <button
              type="button"
              className="relative inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-medium transition text-stone-600 hover:bg-white/70 hover:text-stone-900"
              onClick={onCart}
            >
              <span className="relative flex shrink-0 items-center justify-center">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="24"
                  height="24"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="lucide lucide-shopping-cart h-4 w-4"
                  aria-hidden
                >
                  <circle cx={8} cy={21} r={1} />
                  <circle cx={19} cy={21} r={1} />
                  <path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12" />
                </svg>
                {cartCount > 0 ? (
                  <span
                    className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand text-[9px] font-bold text-white"
                  >
                    {cartCount}
                  </span>
                ) : null}
              </span>
              <span>Cart</span>
            </button>
            <a
              href="#menu"
              className="relative inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-medium transition bg-white text-stone-900 shadow-sm"
              aria-current="page"
            >
              <span className="relative flex shrink-0 items-center justify-center">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="24"
                  height="24"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2.35}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="lucide lucide-utensils-crossed h-4 w-4"
                  aria-hidden
                >
                  <path d="m16 2-2.3 2.3a3 3 0 0 0 0 4.2l1.8 1.8a3 3 0 0 0 4.2 0L22 8" />
                  <path d="M15 15 3.3 3.3a4.2 4.2 0 0 0 0 6l7.3 7.3c.7.7 2 .7 2.8 0L15 15Zm0 0 7 7" />
                  <path d="m2.1 21.8 6.4-6.3" />
                  <path d="m19 5-7 7" />
                </svg>
              </span>
              <span>Menu</span>
            </a>
            <button
              type="button"
              className="relative inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-medium transition text-stone-600 hover:bg-white/70 hover:text-stone-900"
            >
              <span className="relative flex shrink-0 items-center justify-center">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="24"
                  height="24"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="lucide lucide-message-circle h-4 w-4"
                  aria-hidden
                >
                  <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
                </svg>
              </span>
              <span>AI chat</span>
            </button>
            <button
              type="button"
              className="relative inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-medium transition text-stone-600 hover:bg-white/70 hover:text-stone-900"
            >
              <span className="relative flex shrink-0 items-center justify-center">
                <span className="relative block h-[18px] w-[18px] shrink-0">
                  <span className="flex h-full w-full items-center justify-center overflow-hidden rounded-full ring-1 ring-black/10 bg-stone-800 text-white">
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="24"
                      height="24"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2.25}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="lucide lucide-user-round h-3 w-3"
                      aria-hidden
                    >
                      <circle cx={12} cy={8} r={5} />
                      <path d="M20 21a8 8 0 0 0-16 0" />
                    </svg>
                  </span>
                </span>
              </span>
              <span>You</span>
            </button>
          </nav>
          <button
            type="button"
            className="shrink-0 text-right flex flex-col items-start cursor-pointer"
            aria-label="Delivery location"
            title={deliveryLocation ?? "Select location"}
            onClick={() => onChangeDeliveryLocation(deliveryLocation ?? "")}
          >
            <span className="ml-0.5 block text-[10px] font-medium uppercase tracking-wide text-stone-400">
              Delivering to
            </span>
            <span className="mt-0.5 inline-flex max-w-full items-center justify-end gap-1">
              <MapPin className="h-3.5 w-3.5 shrink-0 text-stone-400" aria-hidden />
              <span className="truncate text-[10px] font-bold uppercase tracking-wide text-stone-700">
                {deliveryLocation ?? "Select location"}
              </span>
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                className="lucide lucide-chevron-down h-3.5 w-3.5 shrink-0 text-stone-400"
                aria-hidden
              >
                <path d="m6 9 6 6 6-6" />
              </svg>
            </span>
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
