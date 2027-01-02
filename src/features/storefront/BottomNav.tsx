import { useState } from "react";
import { Clock, Ellipsis, MapPin, MessageCircle, PackageSearch, Search, ShoppingBag, UtensilsCrossed } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { Sheet } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { hoursConfigured } from "./shopLook";
import { shopOrderPath, shopPagePath } from "./shopLinks";
import type { StoreProfile } from "./types";

export type ShopBottomNavActive = "menu" | "search" | "cart" | "track" | "more" | "none";

/** v7 mobile-app bottom navigation (phone only): Menu / Search /
 *  Cart / Track / More — icon+word, 56px targets, safe-area padded.
 *  ONE shared bar on every shop page (menu, info, checkout, order
 *  status) so the phone app feel never disappears mid-journey.
 *  Exactly one cart control per width: callers hide the header cart
 *  below 640px (ShopNavbar mobileApp). Accessible name = visible
 *  text (label-in-name): no aria-label on the five buttons. */
export function ShopBottomNav({
  base,
  profile,
  active = "none",
  cartCount = 0,
  onMenu,
  onSearch,
  onCart,
  onChangeLocation,
  locationLabel,
}: {
  /** Clean shop base from shopLinks: "/{slug}" free address, "" on
   *  the shop's own domain (slug never repeated). No branch links:
   *  the chosen branch lives in saved location state, not the URL. */
  base: string;
  profile?: StoreProfile | null;
  active?: ShopBottomNavActive;
  cartCount?: number;
  onMenu?: () => void;
  onSearch?: () => void;
  onCart?: () => void;
  onChangeLocation?: () => void;
  locationLabel?: string | null;
}) {
  const navigate = useNavigate();
  const [trackOpen, setTrackOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [trackOrderNumber, setTrackOrderNumber] = useState("");
  const menuHref = shopPagePath(base, "home");
  const items = [
    {
      key: "menu" as const, label: "Menu", Icon: UtensilsCrossed,
      onClick: onMenu ?? (() => navigate(`${menuHref}#menu`)),
    },
    {
      key: "search" as const, label: "Search", Icon: Search,
      onClick: onSearch ?? (() => navigate(`${menuHref}?search=1`)),
    },
    {
      key: "cart" as const, label: "Cart", Icon: ShoppingBag, badge: cartCount,
      onClick: onCart ?? (() => navigate(`${menuHref}?cart=1`)),
    },
    { key: "track" as const, label: "Track", Icon: PackageSearch, sheetExpanded: trackOpen, onClick: () => setTrackOpen(true) },
    { key: "more" as const, label: "More", Icon: Ellipsis, sheetExpanded: moreOpen, onClick: () => setMoreOpen(true) },
  ];
  return (
    <>
      <nav
        aria-label="Shop navigation"
        className="sf-bottom-nav fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] sm:hidden"
      >
        {items.map(({ key, label, Icon, badge, sheetExpanded, onClick }) => {
          const isActive = active === key;
          return (
            <button
              key={key}
              type="button"
              onClick={onClick}
              aria-current={isActive ? "page" : undefined}
              aria-haspopup={sheetExpanded !== undefined ? "dialog" : undefined}
              aria-expanded={sheetExpanded}
              className={cn(
                "relative flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-xs font-semibold transition active:scale-95",
                isActive ? "text-brand-deep" : "text-muted",
              )}
            >
              {isActive ? (
                <span aria-hidden className="absolute inset-x-4 top-0 h-[3px] rounded-full bg-accent" />
              ) : null}
              <span className="relative">
                <Icon className="h-5 w-5" aria-hidden />
                {badge ? (
                  <span className="absolute -end-2.5 -top-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-brand px-1 text-[11px] font-semibold leading-none text-white">
                    {badge}
                  </span>
                ) : null}
              </span>
              {label}
            </button>
          );
        })}
      </nav>

      <Sheet open={trackOpen} onClose={() => setTrackOpen(false)} title="Track your order" initialFocusContainer>
        <p className="mb-3 text-sm text-muted">
          Write your order number from your order confirmation. We will ask for your
          mobile number on the next screen.
        </p>
        <label htmlFor="bottom-track-order-number" className="mb-1 block text-sm font-bold text-ink">
          Order number
        </label>
        <Input
          id="bottom-track-order-number"
          value={trackOrderNumber}
          onChange={(e) => setTrackOrderNumber(e.target.value)}
          autoComplete="off"
          enterKeyHint="go"
          placeholder="For example: 1042"
          className="min-h-[52px] rounded-control border-line bg-surface text-base"
        />
        <Button
          size="lg"
          className="mt-3 min-h-[52px] w-full rounded-control text-base font-extrabold"
          disabled={!trackOrderNumber.trim()}
          onClick={() => {
            setTrackOpen(false);
            navigate(shopOrderPath(base, trackOrderNumber.trim()));
          }}
        >
          Track order
        </Button>
      </Sheet>

      <Sheet open={moreOpen} onClose={() => setMoreOpen(false)} title={profile?.name ?? "More"} initialFocusContainer>
        <nav aria-label="More shop pages" className="flex flex-col gap-1">
          <Link to={`${menuHref}#menu`} onClick={() => setMoreOpen(false)} className="flex min-h-[56px] items-center gap-3 rounded-control px-3 text-base font-bold text-ink hover:bg-brand-soft">
            <UtensilsCrossed className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden /> Food menu
          </Link>
          {profile && hoursConfigured(profile) ? (
            <Link to={shopPagePath(base, "hours")} onClick={() => setMoreOpen(false)} className="flex min-h-[56px] items-center gap-3 rounded-control px-3 text-base font-bold text-ink hover:bg-brand-soft">
              <Clock className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden /> Open time
            </Link>
          ) : null}
          <Link to={shopPagePath(base, "branches")} onClick={() => setMoreOpen(false)} className="flex min-h-[56px] items-center gap-3 rounded-control px-3 text-base font-bold text-ink hover:bg-brand-soft">
            <MapPin className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden /> Find us
          </Link>
          <Link to={shopPagePath(base, "contact")} onClick={() => setMoreOpen(false)} className="flex min-h-[56px] items-center gap-3 rounded-control px-3 text-base font-bold text-ink hover:bg-brand-soft">
            <MessageCircle className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden /> Contact us
          </Link>
          {profile?.hasPublishedOrderingTerms ? (
            <Link to={shopPagePath(base, "ordering-terms")} onClick={() => setMoreOpen(false)} className="flex min-h-[56px] items-center gap-3 rounded-control px-3 text-base font-bold text-ink hover:bg-brand-soft">
              <PackageSearch className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden /> Ordering terms
            </Link>
          ) : null}
          {profile?.hasPublishedPrivacyPolicy ? (
            <Link to={shopPagePath(base, "privacy")} onClick={() => setMoreOpen(false)} className="flex min-h-[56px] items-center gap-3 rounded-control px-3 text-base font-bold text-ink hover:bg-brand-soft">
              <PackageSearch className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden /> Privacy policy
            </Link>
          ) : null}
          {onChangeLocation ? (
            <button
              type="button"
              onClick={() => {
                setMoreOpen(false);
                onChangeLocation();
              }}
              className="flex min-h-[56px] items-center gap-3 rounded-control px-3 text-start text-base font-bold text-ink hover:bg-brand-soft"
            >
              <MapPin className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden />
              Change branch
              {locationLabel ? (
                <span className="ms-auto truncate text-sm font-semibold text-muted">{locationLabel}</span>
              ) : null}
            </button>
          ) : null}
        </nav>
      </Sheet>
    </>
  );
}

import { ReceiptText } from "lucide-react";

/** QR table menu phone bar: same app anatomy, honest dine-in words —
 *  Menu / Search / Cart / Bill / More. No Track (no delivery order),
 *  no location gate, cart and bill stay one tap away. */
export function TableBottomNav({
  tableName,
  cartCount,
  onMenu,
  onSearch,
  onCart,
  onBill,
  shopHref,
}: {
  tableName?: string | null;
  cartCount: number;
  onMenu: () => void;
  onSearch: () => void;
  onCart: () => void;
  onBill: () => void;
  shopHref?: string | null;
}) {
  const [moreOpen, setMoreOpen] = useState(false);
  const items = [
    { label: "Menu", Icon: UtensilsCrossed, badge: 0, active: true, onClick: onMenu },
    { label: "Search", Icon: Search, badge: 0, active: false, onClick: onSearch },
    { label: "Cart", Icon: ShoppingBag, badge: cartCount, active: false, onClick: onCart },
    { label: "Bill", Icon: ReceiptText, badge: 0, active: false, onClick: onBill },
    { label: "More", Icon: Ellipsis, badge: 0, active: false, sheetExpanded: moreOpen, onClick: () => setMoreOpen(true) },
  ];
  return (
    <>
      <nav
        aria-label="Table navigation"
        className="sf-bottom-nav fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] sm:hidden"
      >
        {items.map(({ label, Icon, badge, active, sheetExpanded, onClick }) => (
          <button
            key={label}
            type="button"
            onClick={onClick}
            aria-current={active ? "page" : undefined}
            aria-haspopup={sheetExpanded !== undefined ? "dialog" : undefined}
            aria-expanded={sheetExpanded}
            className={cn(
              "relative flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-xs font-semibold transition active:scale-95",
              active ? "text-brand-deep" : "text-muted",
            )}
          >
            {active ? <span aria-hidden className="absolute inset-x-4 top-0 h-[3px] rounded-full bg-accent" /> : null}
            <span className="relative">
              <Icon className="h-5 w-5" aria-hidden />
              {badge ? (
                <span className="absolute -end-2.5 -top-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-brand px-1 text-[11px] font-semibold leading-none text-white">
                  {badge}
                </span>
              ) : null}
            </span>
            {label}
          </button>
        ))}
      </nav>
      <Sheet open={moreOpen} onClose={() => setMoreOpen(false)} title={tableName ? `Dine-in · ${tableName}` : "Your table"} initialFocusContainer>
        <nav aria-label="More table pages" className="flex flex-col gap-1">
          <button
            type="button"
            onClick={() => { setMoreOpen(false); onBill(); }}
            className="flex min-h-[56px] items-center gap-3 rounded-control px-3 text-start text-base font-bold text-ink hover:bg-brand-soft"
          >
            <ReceiptText className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden /> See my bill
          </button>
          <button
            type="button"
            onClick={() => { setMoreOpen(false); onCart(); }}
            className="flex min-h-[56px] items-center gap-3 rounded-control px-3 text-start text-base font-bold text-ink hover:bg-brand-soft"
          >
            <ShoppingBag className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden /> My food list
          </button>
          {shopHref ? (
            <Link to={shopHref} className="flex min-h-[56px] items-center gap-3 rounded-control px-3 text-base font-bold text-ink hover:bg-brand-soft">
              <UtensilsCrossed className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden /> Leave table ordering — shop page
            </Link>
          ) : null}
          <p className="px-3 py-2 text-sm text-muted">
            Need help? Please ask our staff at your table.
          </p>
        </nav>
      </Sheet>
    </>
  );
}
