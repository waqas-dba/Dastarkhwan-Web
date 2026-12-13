import { Clock, MapPin, ShoppingBasket, UtensilsCrossed } from "lucide-react";
import { cn } from "@/lib/utils";
import { CallLink, OpenDot, areaOf, statusLineOf } from "./shopInfo";
import type { PublicBranch, StoreProfile } from "./types";

const PATTERN_CLASSIC =
  "radial-gradient(circle at 85% -10%, rgb(255 255 255 / 0.22) 0 120px, transparent 121px), linear-gradient(135deg, var(--sf-primary) 0%, var(--sf-deep) 100%)";
const PATTERN_MODERN =
  "radial-gradient(circle at 85% -10%, rgb(255 255 255 / 0.22) 0 120px, transparent 121px), radial-gradient(circle at -10% 110%, rgb(255 255 255 / 0.14) 0 140px, transparent 141px), radial-gradient(rgb(255 255 255 / 0.13) 1.5px, transparent 1.6px), linear-gradient(135deg, var(--sf-primary) 0%, var(--sf-deep) 100%)";

/** Sticky top bar: who this is, one-tap call, and the basket. */
export function ShopBar({
  profile,
  phone,
  cartCount,
  onCart,
}: {
  profile: StoreProfile;
  phone: string | null;
  cartCount: number;
  onCart: () => void;
}) {
  return (
    <div className="sticky top-0 z-40 border-b border-line bg-white/80 backdrop-blur-md">
      <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-2 px-4">
        {profile.logoUrl ? (
          <img
            src={profile.logoUrl}
            alt=""
            width={34}
            height={34}
            className="h-[34px] w-[34px] shrink-0 rounded-lg object-cover ring-2 ring-white"
          />
        ) : (
          <span
            aria-hidden
            className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-lg bg-brand text-[17px] font-extrabold"
          >
            {profile.name.trim().charAt(0).toUpperCase() || "?"}
          </span>
        )}
        <span className="min-w-0 flex-1 truncate text-[17px] font-extrabold tracking-tight text-ink">
          {profile.name}
        </span>
        {phone ? (
          <CallLink phone={phone} ariaLabel={`Call ${profile.name}`} className="px-3 py-0 text-sm">
            <span className="hidden md:inline">Call {phone}</span>
            <span className="md:hidden">Call</span>
          </CallLink>
        ) : null}
        <button
          type="button"
          onClick={onCart}
          aria-label={cartCount > 0 ? `View order, ${cartCount} items` : "Your order is empty"}
          className="relative flex min-h-touch min-w-touch items-center justify-center rounded-full bg-brand text-white shadow-card transition active:scale-95"
        >
          <ShoppingBasket className="h-6 w-6" aria-hidden />
          {cartCount > 0 ? (
            <span className="absolute -end-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-white px-1 text-[11px] font-extrabold text-brand ring-2 ring-brand">
              {cartCount}
            </span>
          ) : null}
        </button>
      </div>
    </div>
  );
}

/** The shop's front door: cover, logo, name, short description, whether it is
 *  open right now and where. One implementation for both templates — the
 *  "modern" template puts the name over the cover, "classic" under it. */
export function ShopHero({
  profile,
  branch,
  showCover,
  modern,
}: {
  profile: StoreProfile;
  branch?: PublicBranch;
  showCover: boolean;
  modern: boolean;
}) {
  const status = statusLineOf(branch);
  const isOpen = branch?.availability?.isOpen ?? null;
  const area = areaOf(branch);
  const hasCover = showCover && !!profile.coverUrl;

  const identity = (
    <div className="flex items-end gap-3">
      {profile.logoUrl ? (
        <img
          src={profile.logoUrl}
          alt=""
          width={72}
          height={72}
          className="h-[72px] w-[72px] shrink-0 rounded-[20px] object-cover shadow-pop ring-4 ring-white/85"
        />
      ) : null}
      <div className="min-w-0">
        <h1
          className={cn(
            "font-extrabold leading-tight tracking-tight",
            modern ? "text-4xl uppercase text-white drop-shadow sm:text-5xl" : "text-3xl text-ink sm:text-[40px]",
          )}
        >
          {profile.name}
        </h1>
        {profile.descriptionShort ? (
          <p
            className={cn(
              "mt-0.5 line-clamp-2 max-w-xl text-[15px] font-medium",
              modern ? "text-white/90" : "text-muted",
            )}
          >
            {profile.descriptionShort}
          </p>
        ) : null}
      </div>
    </div>
  );

  const facts = (
    <div className="mt-3.5 flex flex-wrap items-center gap-2">
      {isOpen !== null && status ? (
        <span
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-extrabold text-ink shadow-card",
            modern ? "bg-white" : "bg-surface ring-1 ring-line",
          )}
        >
          <OpenDot open={isOpen} />
          <Clock className="h-4 w-4" aria-hidden />
          {status}
        </span>
      ) : null}
      {branch ? (
        <span
          className={cn(
            "inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-sm font-bold",
            modern ? "bg-ink/35 text-white backdrop-blur" : "bg-brand-soft text-brand",
          )}
        >
          <MapPin className="h-4 w-4" aria-hidden /> {branch.name}
          {area ? ` · ${area}` : ""}
        </span>
      ) : null}
    </div>
  );

  if (!modern) {
    // Classic: the cover photo sits on top, the shop name under it.
    return (
      <header className="bg-warm">
        {showCover ? (
          hasCover ? (
            <img
              src={profile.coverUrl ?? ""}
              alt=""
              width={1600}
              height={520}
              fetchPriority="high"
              className="h-[200px] w-full object-cover sm:h-[260px]"
            />
          ) : (
            <div
              aria-hidden
              className="h-[200px] w-full bg-brand sm:h-[260px]"
              style={{ backgroundImage: PATTERN_CLASSIC }}
            />
          )
        ) : null}
        <div className="mx-auto w-full max-w-6xl px-4 pb-14 pt-5">
          {identity}
          {facts}
        </div>
      </header>
    );
  }

  // Modern: the name sits over the cover (or the brand pattern when there is
  // no cover photo).
  return (
    <header className="relative overflow-hidden bg-brand text-white">
      {hasCover ? (
        <img
          src={profile.coverUrl ?? ""}
          alt=""
          width={1600}
          height={520}
          fetchPriority="high"
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : (
        <div
          aria-hidden
          className="absolute inset-0"
          style={{ backgroundImage: PATTERN_MODERN, backgroundSize: "auto, auto, 22px 22px, auto" }}
        />
      )}
      <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-ink/80 via-ink/20 to-transparent" />
      {!hasCover ? (
        <UtensilsCrossed
          aria-hidden
          className="absolute -end-6 top-6 h-44 w-44 rotate-12 text-white/10 sm:h-56 sm:w-56"
        />
      ) : null}
      <div className="relative mx-auto flex h-[220px] w-full max-w-6xl flex-col justify-end px-4 pb-14 sm:h-[260px]">
        {identity}
        {facts}
      </div>
    </header>
  );
}
