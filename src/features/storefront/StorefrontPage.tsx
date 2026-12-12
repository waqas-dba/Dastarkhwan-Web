import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  Bike,
  Check,
  ChevronDown,
  Clock,
  MapPin,
  MessageCircle,
  Phone,
  QrCode,
  Search,
  ShoppingBag,
  ShoppingBasket,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { Skeleton } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ErrorState } from "@/components/shared";
import { ApiProblem } from "@/lib/api/problem";
import { money } from "@/lib/format";
import { applyShareMeta } from "@/lib/shareMeta";
import { cn } from "@/lib/utils";
import { getMenu, getProfile, whatsAppLink } from "./api";
import { buildCartLine, CartProvider, useCart } from "./cart";import {
  CartBar,
  CartDrawer,
  CartLinesList,
  ItemCard,
  ItemSheet,
  OrderTypeSheet,
} from "./components";
import {
  channelName,
  choiceLabel,
  choiceStillValid,
  closedReason,
  formatClock,
  isBranchClosed,
  loadChoice,
  orderOptions,
  resolveBranch,
  saveChoice,
  unavailableLines,
  type OrderChoice,
} from "./orderType";
import type { PublicBranch, PublicMenuItem, StoreProfile } from "./types";
import { orderedSections, sanitizeConfig, themeCssVars } from "@/features/storefront-theme/theme";

function formatIntervalTime(raw: string | null | undefined): string {
  if (!raw) return "";
  if (raw.includes("T")) return formatClock(raw);
  const [h = "0", m = "00"] = raw.split(":");
  const hour = Number(h);
  if (Number.isNaN(hour)) return raw.slice(0, 5);
  const suffix = hour >= 12 ? "pm" : "am";
  const display = hour % 12 === 0 ? 12 : hour % 12;
  return `${display}:${m} ${suffix}`;
}

function branchLabel(branch: PublicBranch): string {
  const parts = [branch.address?.locality, branch.address?.city].filter(Boolean);
  return parts.length > 0 ? `${branch.name} · ${parts.join(", ")}` : branch.name;
}

function fullAddress(branch: PublicBranch | undefined): string {
  const a = branch?.address;
  if (!a) return "";
  return [a.building, a.street, a.locality, a.city, a.district, a.province, a.postalCode]
    .filter(Boolean)
    .join(", ");
}

/* ── Loading skeletons (mirror real layout so data causes ~zero CLS) ─────── */

function ItemRowSkeleton() {
  return (
    <div aria-hidden className="flex gap-3 rounded-[20px] bg-surface p-3 shadow-card sm:flex-col sm:p-0">
      <div className="min-w-0 flex-1 sm:order-2 sm:p-4">
        <Skeleton className="h-6 w-3/5" />
        <Skeleton className="mt-1 h-5 w-full" />
        <Skeleton className="mt-1 h-5 w-4/5" />
        <Skeleton className="mt-3 h-8 w-40" />
      </div>
      <Skeleton className="aspect-square w-[116px] shrink-0 rounded-2xl sm:order-1 sm:aspect-[16/10] sm:w-full sm:rounded-none" />
    </div>
  );
}

function MenuSkeleton() {
  return (
    <div aria-hidden>
      <Skeleton className="mb-1 h-12 w-full rounded-full" />
      <div className="flex gap-2 py-2">
        <Skeleton className="h-11 w-32 shrink-0 rounded-full" />
        <Skeleton className="h-11 w-24 shrink-0 rounded-full" />
        <Skeleton className="h-11 w-28 shrink-0 rounded-full" />
      </div>
      {[0, 1].map((section) => (
        <div key={section} className="pt-6">
          <Skeleton className="mb-3 h-8 w-40" />
          <div className="grid gap-3 sm:grid-cols-2">
            {[0, 1, 2, 3].map((item) => (
              <ItemRowSkeleton key={item} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function StorefrontSkeleton() {
  return (
    <main className="dk-background w-full pb-28 lg:pb-16" role="status" aria-label="Loading">
      <Skeleton className="h-14 w-full rounded-none" />
      <Skeleton className="h-[264px] w-full rounded-none sm:h-[320px]" />
      <div className="mx-auto w-full max-w-6xl px-4">
        <div className="relative z-10 mx-auto -mt-10 h-[104px] w-full max-w-3xl rounded-[24px] bg-surface shadow-pop ring-1 ring-border">
          <Skeleton className="h-10 w-32 rounded-full" />
          <Skeleton className="mt-3 h-8 w-1/2" />
        </div>
        <div className="pt-4 lg:grid lg:grid-cols-[200px_minmax(0,1fr)_340px] lg:gap-6">
          <div aria-hidden className="hidden lg:block">
            <Skeleton className="h-11 w-full rounded-xl" />
            <Skeleton className="mt-2 h-11 w-full rounded-xl" />
            <Skeleton className="mt-2 h-11 w-full rounded-xl" />
          </div>
          <MenuSkeleton />
          <div aria-hidden className="hidden lg:block">
            <Skeleton className="h-64 w-full rounded-[24px]" />
          </div>
        </div>
      </div>
    </main>
  );
}

/** Sticky top bar: identity + call + basket, always reachable. */
function ShopBar({ profile, phone, cart, onCart }: { profile: StoreProfile; phone: string | null; cart: ReturnType<typeof useCart>; onCart: () => void }) {
  return (
    <div className="sticky top-0 z-40 bg-white/80 backdrop-blur-md border-b border-border">
      <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-2 px-4">
        {profile.logoUrl ? (
          <img src={profile.logoUrl} alt="" width={34} height={34} className="h-8.5 w-8.5 shrink-0 rounded-lg object-cover ring-2 ring-white" />
        ) : (
          <span aria-hidden className="flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-lg bg-brand text-[17px] font-extrabold">
            {profile.name.trim().charAt(0).toUpperCase() || "?"}
          </span>
        )}
        <span className="min-w-0 flex-1 truncate text-[17px] font-extrabold tracking-tight text-ink">
          {profile.name}
        </span>
        {phone ? (
          <a href={`tel:${phone}`} aria-label={`Call ${profile.name}`} className="flex min-h-touch items-center gap-2 rounded-full border border-border-strong bg-white px-3 text-sm font-extrabold text-ink transition hover:bg-brand-soft active:scale-95">
            <Phone className="h-5 w-5" aria-hidden />
            <span className="hidden md:inline">Call {phone}</span>
            <span className="md:hidden">Call</span>
          </a>
        ) : null}
        <button type="button" onClick={onCart} aria-label={cart.count > 0 ? `View order, ${cart.count} items` : "Your order is empty"} className="relative flex min-h-touch min-w-touch items-center justify-center rounded-full bg-brand text-white shadow-card transition active:scale-95">
          <ShoppingBasket className="h-6 w-6" aria-hidden />
          {cart.count > 0 ? (
            <span className="absolute -end-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-white px-1 text-[11px] font-extrabold text-brand ring-2 ring-brand">{cart.count}</span>
          ) : null}
        </button>
      </div>
    </div>
  );
}

/** Hero: cover photo (or brand pattern) with shop name, badges, call/WhatsApp. */
function Hero({ profile, branch, showCover, modern }: { profile: StoreProfile; branch?: PublicBranch; showCover: boolean; modern: boolean }) {
  const availability = branch?.availability;
  const isOpen = availability?.isOpen ?? null;
  const phone = branch?.phone ?? profile.phone ?? null;
  const area = [branch?.address?.locality, branch?.address?.city].filter(Boolean).join(", ");

  if (!modern) {
    // Classic (editor promise): big photo on top, shop name under it.
    return (
      <header className="bg-warm">
        {showCover ? (
          profile.coverUrl ? (
            <img src={profile.coverUrl} alt="" width={1600} height={520} className="h-[200px] w-full object-cover sm:h-[260px]" />
          ) : (
            <div aria-hidden className="dk-hero-pattern h-[200px] w-full bg-brand sm:h-[260px]" style={{ backgroundImage: `radial-gradient(circle at 85% -10%, rgb(255 255 255 / 0.22) 0 120px, transparent 121px), linear-gradient(135deg, var(--sf-primary) 0%, var(--sf-deep) 100%)` }} />
          )
        ) : null}
        <div className="mx-auto w-full max-w-6xl px-4 pb-14 pt-5">
          <div className="flex items-end gap-3">
            {profile.logoUrl ? (
              <img src={profile.logoUrl} alt="" width={72} height={72} className="h-[72px] w-[72px] shrink-0 rounded-[20px] object-cover shadow-pop ring-4 ring-white/85" />
            ) : null}
            <div className="min-w-0">
              <h1 className="text-3xl font-extrabold leading-tight tracking-tight text-ink sm:text-[40px]">{profile.name}</h1>
              {profile.descriptionShort ? (
                <p className="mt-0.5 line-clamp-2 max-w-xl text-[15px] font-medium text-muted">{profile.descriptionShort}</p>
              ) : null}
            </div>
          </div>
          <div className="mt-3.5 flex flex-wrap items-center gap-2">
            {isOpen !== null ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-surface px-3 py-1.5 text-sm font-extrabold text-ink shadow-card ring-1 ring-border">
                <span aria-hidden className={`h-2.5 w-2.5 rounded-full ${isOpen ? "bg-success" : "bg-danger"}`} />
                <Clock className="h-4 w-4" aria-hidden />
                {isOpen ? "Open now" : "Closed"}
              </span>
            ) : null}
            {branch ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-3 py-1.5 text-sm font-bold text-brand">
                <MapPin className="h-4 w-4" aria-hidden /> {branch.name}{area ? ` · ${area}` : ""}
              </span>
            ) : null}
            {phone ? (
              <a href={`tel:${phone}`} className="flex min-h-touch items-center justify-center gap-2 rounded-full border border-border-strong bg-surface px-4 py-2.5 text-base font-extrabold text-ink transition hover:bg-brand-soft active:scale-95">
                <Phone className="h-5 w-5" aria-hidden />
                <span className="hidden sm:inline">Call {phone}</span>
                <span className="sm:hidden">Call</span>
              </a>
            ) : null}
          </div>
        </div>
      </header>
    );
  }
  return (
    <header className="relative overflow-hidden bg-brand text-white">
      {profile.coverUrl && showCover ? (
        <img src={profile.coverUrl} alt="" width={1600} height={520} className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <div aria-hidden className="dk-hero-pattern absolute inset-0" style={{
          backgroundImage: `radial-gradient(circle at 85% -10%, rgb(255 255 255 / 0.22) 0 120px, transparent 121px), radial-gradient(circle at -10% 110%, rgb(255 255 255 / 0.14) 0 140px, transparent 141px), radial-gradient(rgb(255 255 255 / 0.13) 1.5px, transparent 1.6px), linear-gradient(135deg, var(--sf-primary) 0%, var(--sf-deep) 100%)`,
          backgroundSize: "auto, auto, 22px 22px, auto",
        }} />
      )}
      <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-ink/80 via-ink/20 to-transparent" />
      {!profile.coverUrl || !showCover ? (
        <UtensilsCrossed aria-hidden className="absolute -end-6 top-6 h-44 w-44 rotate-12 text-white/10 sm:h-56 sm:w-56" />
      ) : null}
      <div className={`relative mx-auto flex w-full max-w-6xl flex-col justify-end px-4 pb-14 ${modern ? "h-[200px] sm:h-[240px]" : "h-[264px] sm:h-[320px]"}`}>
        <div className="flex items-end gap-3">
          {profile.logoUrl ? (
            <img src={profile.logoUrl} alt="" width={72} height={72} className="h-[72px] w-[72px] shrink-0 rounded-[20px] object-cover shadow-pop ring-4 ring-white/85" />
          ) : null}
          <div className="min-w-0">
            <h1 className={`font-extrabold leading-tight tracking-tight drop-shadow ${modern ? "text-4xl uppercase sm:text-5xl" : "text-3xl sm:text-[40px]"}`}>{profile.name}</h1>
            {profile.descriptionShort ? (
              <p className="mt-0.5 line-clamp-2 max-w-xl text-[15px] font-medium text-white/90">{profile.descriptionShort}</p>
            ) : null}
          </div>
        </div>
        <div className="mt-3.5 flex flex-wrap items-center gap-2">
          {isOpen !== null ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-sm font-extrabold text-ink shadow-card">
              <span aria-hidden className={`h-2.5 w-2.5 rounded-full ${isOpen ? "bg-success" : "bg-danger"}`} />
              <Clock className="h-4 w-4" aria-hidden />
              {isOpen ? "Open now" : "Closed"}
            </span>
          ) : null}
          {branch ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-ink/35 px-3 py-1.5 text-sm font-bold text-white backdrop-blur">
              <MapPin className="h-4 w-4" aria-hidden /> {branch.name}{area ? ` · ${area}` : ""}
            </span>
          ) : null}
        </div>
        <div className="mt-6 flex flex-wrap gap-2">
          {phone ? (
            <a href={`tel:${phone}`} className="flex min-h-touch items-center justify-center gap-2 rounded-full border border-white px-4 py-2.5 text-base font-extrabold text-white transition hover:bg-white/10 active:scale-95">
              <Phone className="h-5 w-5" aria-hidden />
              <span className="hidden sm:inline">Call {phone}</span>
              <span className="sm:hidden">Call</span>
            </a>
          ) : null}
        </div>
      </div>
    </header>
  );
}

/** Order-type pill in the sticky row (mobile). */
function OrderTypePill({ choice, onClick }: { choice: OrderChoice | null; onClick: () => void }) {
  const Icon = choice === "pickup" ? ShoppingBag : Bike;
  return (
    <button type="button" onClick={onClick} className={cn(
      "flex min-h-touch shrink-0 items-center gap-2 rounded-full px-4 text-sm font-extrabold shadow-card transition active:scale-95",
      choice ? "bg-brand text-white" : "border-2 border-border-strong bg-white text-brand",
    )} aria-label={choice ? `Order type: ${choiceLabel(choice)}. Tap to change` : "Choose delivery or pickup"}>
      <Icon className="h-5 w-5" aria-hidden />
      {choice ? choiceLabel(choice) : "Delivery or pickup?"}
      <ChevronDown className="h-4 w-4" aria-hidden />
    </button>
  );
}

/** Category photo tiles — wayfinding through the menu shape (OpenMenu style). */
function CategoryTiles({ groupNav, activeSection, scrollToSection }: { groupNav: { idx: number; name: string; count: number; imageUrl: string | null }[]; activeSection: number; scrollToSection: (idx: number) => void }) {
  if (groupNav.length <= 1) return null;
  return (
    <nav aria-label="Food groups" className="pt-6 pb-2">
      <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-1 lg:mx-0 lg:flex-wrap lg:px-0">
        {groupNav.map(({ idx, name, count, imageUrl }) => (
          <button key={idx} type="button" onClick={() => scrollToSection(idx)} aria-current={activeSection === idx ? "true" : undefined} className="group w-[84px] shrink-0 text-center">
            <span className={cn("relative block h-[76px] w-[84px] overflow-hidden rounded-[20px] shadow-card ring-2 transition group-active:scale-95", activeSection === idx ? "ring-brand" : "ring-transparent")}>
              {imageUrl ? (
                <img src={imageUrl} alt="" width={168} height={152} loading="lazy" className="h-full w-full object-cover" />
              ) : (
                <span aria-hidden className="flex h-full w-full items-center justify-center text-white" style={{
                  backgroundImage: `radial-gradient(rgb(255 255 255 / 0.16) 1.2px, transparent 1.3px), linear-gradient(140deg, var(--sf-primary), var(--sf-deep))`,
                  backgroundSize: "16px 16px, auto",
                }}>
                  <span className="text-[26px] font-extrabold">{name.trim().charAt(0).toUpperCase() || "?"}</span>
                </span>
              )}
              <span className="absolute bottom-1.5 end-1.5 rounded-full bg-ink/55 px-1.5 py-0.5 text-[11px] font-extrabold text-white">{count}</span>
            </span>
            <span className={cn("mt-1.5 block truncate text-[13px] font-bold leading-tight", activeSection === idx ? "text-brand" : "text-ink")}>{name}</span>
          </button>
        ))}
      </div>
    </nav>
  );
}

/** Inner component: needs CartProvider ancestor (useCart) and does menu + choice logic. */
function StorefrontInner({
  slug,
  _branchCode,
  profile,
  branch,
  _unknownBranch,
}: {
  slug: string;
  _branchCode: string | undefined;
  profile: StoreProfile;
  branch?: PublicBranch;
  _unknownBranch: boolean;
}) {
  const cart = useCart();
  const theme = useMemo(() => sanitizeConfig(profile.theme), [profile.theme]);
  const sectionOrder = orderedSections(theme);
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [selectedItem, setSelectedItem] = useState<PublicMenuItem | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [activeSection, setActiveSection] = useState(0);
  const chipsRef = useRef<HTMLDivElement>(null);
  const [storedChoice, setStoredChoice] = useState<OrderChoice | null>(null);
  const [choiceLoadedFor, setChoiceLoadedFor] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState<boolean | null>(null);

  useEffect(() => {
    if (!branch) return;
    setStoredChoice(loadChoice(slug, branch.code));
    setChoiceLoadedFor(branch.code);
    setSheetOpen(null);
  }, [slug, branch?.code]); // eslint-disable-line react-hooks/exhaustive-deps

  const choice = choiceStillValid(storedChoice, branch) ? storedChoice : null;
  const options = useMemo(() => orderOptions(branch), [branch]);
  const closed = isBranchClosed(branch);
  const choiceReady = !!branch && choiceLoadedFor === branch.code;
  const autoOpenSheet = choiceReady && !!profile.digitalMenuEnabled && !choice && options.length > 0;
  const showSheet = sheetOpen ?? autoOpenSheet;

  const menuEnabled = !!profile && profile.digitalMenuEnabled;
  const menuQuery = useQuery({
    queryKey: ["public", "menu", slug, branch?.code ?? null, choice ? channelName(choice) : null],
    queryFn: () => getMenu(slug, branch?.code ?? null, choice ? channelName(choice) : null),
    enabled: menuEnabled,
    placeholderData: (prev) => prev,
  });
  const menu = menuQuery.data;
  const shopCurrency =
    cart.lines.find((l) => l.currency)?.currency ??
    menu?.sections.flatMap((sec) => sec.items).find((i) => i.currency)?.currency ??
    null;
  const menuLoading = menuEnabled && menuQuery.isLoading;
  const menuUpdating = menuQuery.isPlaceholderData && menuQuery.isFetching;
  const menuError = menuQuery.isError;
  const menuMissing = menuError && menuQuery.error instanceof ApiProblem && menuQuery.error.isNotFound;

  const totalItems = useMemo(() => menu?.sections.reduce((sum, s) => sum + s.items.length, 0) ?? 0, [menu]);
  const filteredSections = useMemo(() => {
    if (!menu) return [];
    const q = search.trim().toLowerCase();
    return menu.sections
      .map((section, idx) => ({ idx, section: q ? { ...section, items: section.items.filter((item) => item.name.toLowerCase().includes(q) || (item.description ?? "").toLowerCase().includes(q)) } : section }))
      .filter(({ section }) => section.items.length > 0);
  }, [menu, search]);

  const sectionIds = filteredSections.map(({ idx }) => idx).join(",");
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined" || !sectionIds) return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) if (entry.isIntersecting) setActiveSection(Number(entry.target.id.replace("menu-section-", "")));
    }, { rootMargin: "-96px 0px -65% 0px" });
    for (const id of sectionIds.split(",")) { const el = document.getElementById(`menu-section-${id}`); if (el) observer.observe(el); }
    return () => observer.disconnect();
  }, [sectionIds]);

  useEffect(() => {
    const container = chipsRef.current;
    const chip = container?.querySelector<HTMLElement>(`[data-chip="${activeSection}"]`);
    if (container && chip) container.scrollTo({ left: Math.max(0, chip.offsetLeft - 16), behavior: "smooth" });
  }, [activeSection]);

  const choose = (next: OrderChoice) => {
    setStoredChoice(next);
    if (branch) saveChoice(slug, branch.code, next);
    setSheetOpen(false);
  };

  const goCheckout = () => {
    setDrawerOpen(false);
    const params = new URLSearchParams();
    if (branch?.code) params.set("branch", branch.code);
    if (choice) params.set("type", choice);
    const qs = params.toString();
    navigate(`/s/${slug}/checkout${qs ? `?${qs}` : ""}`);
  };

  const scrollToSection = (idx: number) => {
    setActiveSection(idx);
    document.getElementById(`menu-section-${idx}`)?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  };

  const availability = branch?.availability;
  // Footer contact link only ("Message the shop") — never an ordering
  // path. Orders are placed on this page first; WhatsApp then carries
  // the placed order's message. Hidden when no usable number.
  const whatsAppHref = whatsAppLink(branch?.whatsAppNumber ?? profile.whatsAppNumber);
  const noOnlineOrdering = !closed && options.length === 0;
  const phone = branch?.phone ?? profile.phone ?? null;
  const area = [branch?.address?.locality, branch?.address?.city].filter(Boolean).join(", ");

  const unavailable = choice && menu && !menuLoading ? unavailableLines(cart.lines, menu) : [];
  const checkoutBlockedReason = closed
    ? `${closedReason(branch)}. You cannot place an order yet.`
    : noOnlineOrdering
      ? "This shop does not take online orders for delivery or pickup. Please call the shop."
      : unavailable.length > 0 && choice
        ? `Remove the ${unavailable.length === 1 ? "item" : "items"} not available for ${choiceLabel(choice)}, or switch the order type.`
        : null;
  const addDisabledReason = closed
    ? "Closed now"
    : menuUpdating
      ? "Updating menu…"
      : noOnlineOrdering
        ? "Call the shop to order"
        : null;

  const plainQtyByCode = new Map<string, number>();
  for (const line of cart.lines) {
    if (!line.variantOrderCode && line.modifiers.length === 0 && !line.notes) {
      plainQtyByCode.set(line.orderCode, (plainQtyByCode.get(line.orderCode) ?? 0) + line.quantity);
    }
  }
  const setPlainQty = (item: PublicMenuItem, qty: number) => {
    const line = cart.lines.find((l) => l.orderCode === item.orderCode && !l.variantOrderCode && l.modifiers.length === 0 && !l.notes);
    if (line) cart.setQty(line.key, qty);
  };

  const statusLine = availability ? (
    availability.isOpen ? (
      <>
        Open now
        {availability.nextClosingUtc ? ` · till ${formatClock(availability.nextClosingUtc)}` : null}
      </>
    ) : closedReason(branch)
  ) : null;

  const deliveryFact = branch?.channels?.delivery && branch.deliveryFeeAmount != null
    ? branch.deliveryFeeAmount === 0
      ? "Free delivery"
      : `Delivery fee ${money(branch.deliveryFeeAmount, shopCurrency)}`
    : null;

  const branchesBlock = profile.branches.length > 1 ? (
    <nav aria-label="Branches" className="mt-3 border-t border-border pt-3">
      <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-ink">
        <MapPin className="h-4 w-4 text-brand" aria-hidden /> Pick your nearest branch
      </p>
      <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
        {profile.branches.map((b) => (
          <Link key={b.code} to={`/s/${slug}/b/${b.code}`} className={cn(
            "flex min-h-touch shrink-0 items-center gap-1.5 rounded-full border-2 px-3.5 text-sm font-bold transition active:scale-95",
            b.code === branch?.code ? "border-brand bg-brand-soft text-brand" : "border-border bg-warm text-ink hover:border-border-strong",
          )}>
            {b.code === branch?.code ? <Check className="h-4 w-4" aria-hidden /> : null}
            <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-full ${b.availability?.isOpen ? "bg-success" : "bg-danger"}`} />
            {branchLabel(b)}
            <span className="sr-only">{b.availability?.isOpen ? "(open now)" : "(closed now)"}</span>
          </Link>
        ))}
      </div>
    </nav>
  ) : null;

  const infoCards: Record<string, React.ReactNode> = {
    branches: theme.showBranches && profile.branches.length > 1 ? (
      <div className="rounded-[24px] bg-surface p-6 shadow-card ring-1 ring-border">
        <h2 className="mb-2 text-lg font-extrabold tracking-tight text-ink">Our branches</h2>
        <ul className="space-y-2">
          {profile.branches.map((b) => (
            <li key={b.code}>
              <Link to={`/s/${slug}/b/${b.code}`} className="flex min-h-touch items-center gap-2 font-semibold text-brand">
                <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-full ${b.availability?.isOpen ? "bg-success" : "bg-danger"}`} />
                {branchLabel(b)}
                <span className="text-sm font-medium text-muted">{b.availability?.isOpen ? "Open now" : "Closed now"}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    ) : null,
    hours: theme.showHours && branch ? (
        <div className="rounded-[24px] bg-surface p-6 shadow-card ring-1 ring-border">
          <h2 className="mb-2 text-lg font-extrabold tracking-tight text-ink">Opening hours</h2>
          {statusLine ? <p className="flex items-center gap-2 text-base text-ink"><Clock className="h-5 w-5 text-brand" aria-hidden /> {statusLine}</p> : null}
          {availability?.todayIntervals && availability.todayIntervals.length > 0 ? (
            <p className="mt-1 text-base text-muted">Today: {availability.todayIntervals.map((i) => `${formatIntervalTime(i.opensAt)} – ${formatIntervalTime(i.closesAt)}`).join(", ")}</p>
          ) : null}
          {branch.channels?.dineIn ? (
            <p className="mt-2 flex items-center gap-2 text-base text-ink"><QrCode className="h-5 w-5 shrink-0 text-brand" aria-hidden /> Eating here? Scan the QR code on your table to order.</p>
          ) : null}
        </div>
    ) : null,
    contact: (
      <div className="rounded-[24px] bg-surface p-6 shadow-card ring-1 ring-border sm:col-span-2">
        <h2 className="mb-2 text-lg font-extrabold tracking-tight text-ink">Find us</h2>
        {fullAddress(branch) ? (
          <p className="flex items-start gap-2 text-base text-ink"><MapPin className="mt-0.5 h-5 w-5 shrink-0 text-brand" aria-hidden /><span>{fullAddress(branch)}{branch?.address?.landmark ? <span className="block text-sm text-muted">Near {branch.address.landmark}</span> : null}</span></p>
        ) : null}
        {branch?.channels?.delivery ? (
          <p className="mt-2 text-base text-muted">{branch.deliveryFeeAmount != null ? (branch.deliveryFeeAmount === 0 ? "Delivery is free." : `Delivery fee ${money(branch.deliveryFeeAmount, shopCurrency)}.`) : null}{branch.deliveryRadiusKm != null ? ` We deliver within ${branch.deliveryRadiusKm} km.` : null}</p>
        ) : null}
        <div className="mt-5 flex flex-wrap gap-2">
          {phone ? (
            <a href={`tel:${phone}`} className="flex-1 flex min-h-touch items-center justify-center gap-2 rounded-full border border-border-strong bg-white px-4 py-2.5 text-base font-extrabold text-ink transition hover:bg-brand-soft active:scale-95">
              <Phone className="h-5 w-5" aria-hidden /> Call us
            </a>
          ) : null}
        </div>
        {profile.websiteUrl && /^https?:\/\//i.test(profile.websiteUrl) ? (
          <p className="mt-3 text-base">
            <a href={profile.websiteUrl} target="_blank" rel="noreferrer" className="font-extrabold text-brand underline">
              Visit our website
            </a>
          </p>
        ) : null}
      </div>
    ),
    about: theme.showAbout && profile.descriptionFull ? (
        <div className="rounded-[24px] bg-surface p-6 shadow-card ring-1 ring-border sm:col-span-3">
          <h2 className="mb-2 text-lg font-extrabold tracking-tight text-ink">About us</h2>
          <p className="whitespace-pre-line text-base text-ink">{profile.descriptionFull}</p>
        </div>
    ) : null,
  };
  // H4: true section order — cards before "menu" in the chosen order render
  // before the menu, cards after it render after, each group in order.
  const menuIndex = sectionOrder.indexOf("menu");
  const infoKeysBefore = sectionOrder.filter((k, i) => k !== "menu" && (menuIndex === -1 || i < menuIndex) && infoCards[k]);
  const infoKeysAfter = sectionOrder.filter((k, i) => k !== "menu" && menuIndex !== -1 && i > menuIndex && infoCards[k]);
  const renderInfo = (keys: string[]) =>
    keys.length === 0 ? null : (
      <section aria-label="Shop information" className="grid gap-3 pt-10 sm:grid-cols-2 lg:grid-cols-3">
        {keys.map((k) => (
          <div key={k} className="contents">{infoCards[k]}</div>
        ))}
      </section>
    );

  const groupNav = (menu?.sections ?? []).map((s, idx) => ({ idx, name: s.name ?? "Menu", count: s.items.length, imageUrl: s.items.find((i) => i.imageUrl)?.imageUrl ?? null }));

  return (
    <main className="dk-background sf-root w-full pb-28 lg:pb-0" style={themeCssVars(theme) as CSSProperties}>
      <ShopBar profile={profile} phone={phone} cart={cart} onCart={() => setDrawerOpen(true)} />
      <Hero profile={profile} branch={branch} showCover={theme.showCover} modern={theme.template === "modern"} />

      <div className="mx-auto w-full max-w-6xl px-4">
        {(options.length > 0 && profile.digitalMenuEnabled) || branchesBlock ? (
          <section aria-label="How to order" className="relative z-10 mx-auto -mt-10 w-full max-w-3xl rounded-[28px] bg-surface p-5 shadow-pop ring-1 ring-border">
            {options.length > 0 && profile.digitalMenuEnabled ? (
              <>
                <p className="mb-2.5 text-sm font-extrabold uppercase tracking-wide text-muted">How do you want your food?</p>
                <div className="grid grid-cols-2 gap-3" role="group" aria-label="Order type">
                  {options.map((opt) => {
                    const selected = choice === opt.choice;
                    const Icon = opt.choice === "delivery" ? Bike : ShoppingBag;
                    return (
                      <button key={opt.choice} type="button" disabled={!opt.available} aria-pressed={selected} onClick={() => choose(opt.choice)} className={cn(
                        "flex min-h-[100px] flex-col items-center justify-center gap-2 rounded-[22px] border-2 px-3 py-3.5 text-start transition active:scale-[0.98]",
                        selected ? "border-brand bg-brand-soft text-brand shadow-card" : "border-border bg-white text-ink hover:border-border-strong",
                        !opt.available && "cursor-not-allowed opacity-50",
                      )}>
                        <span className={cn("flex h-14 w-14 shrink-0 items-center justify-center rounded-full", selected ? "bg-white text-brand" : "bg-brand-soft text-brand")}>
                          <Icon className="h-7 w-7" aria-hidden />
                        </span>
                        <span className="min-w-0">
                          <span className="flex items-center gap-1.5 text-lg font-extrabold leading-tight">{choiceLabel(opt.choice)}{selected ? <Check className="h-5 w-5" aria-hidden /> : null}</span>
                          <span className="block text-[13px] font-semibold leading-tight">{!opt.available ? opt.reason ?? "Not available now" : opt.choice === "delivery" ? deliveryFact ?? "To your home" : "Come and take it"}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            ) : null}
            {branchesBlock}
          </section>
        ) : null}

        {groupNav.length > 1 ? <CategoryTiles groupNav={groupNav} activeSection={activeSection} scrollToSection={scrollToSection} /> : null}
      </div>

      {infoKeysBefore.length > 0 ? <div className="mx-auto w-full max-w-6xl px-4">{renderInfo(infoKeysBefore)}</div> : null}
      <div className="mx-auto w-full max-w-6xl px-4 pt-2 lg:grid lg:grid-cols-[200px_minmax(0,1fr)_340px] lg:items-start lg:gap-6">
        <nav aria-label="Food groups" className="sticky top-[96px] hidden rounded-[24px] bg-surface p-2 shadow-card ring-1 ring-border lg:block">
          <p className="px-3 pb-1.5 pt-2 text-xs font-extrabold uppercase tracking-wide text-muted">Menu</p>
          <ul className="space-y-1">{groupNav.map(({ idx, name, count }) => (
            <li key={idx}><button type="button" onClick={() => scrollToSection(idx)} aria-current={activeSection === idx ? "true" : undefined} className={cn(
              "flex min-h-touch w-full items-center justify-between gap-2 rounded-xl px-3 text-start text-[15px] font-bold transition",
              activeSection === idx ? "bg-brand text-white shadow-card" : "text-ink hover:bg-brand-soft",
            )}><span className="min-w-0 truncate">{name}</span><span className={cn("rounded-full px-2 py-0.5 text-xs font-extrabold", activeSection === idx ? "bg-white/20" : "bg-brand-soft text-brand")}>{count}</span></button></li>
          ))}</ul>
        </nav>

        <div className="min-w-0">
          <div className="sticky top-90 z-30 -mx-4 bg-warm/80 px-4 py-2.5 backdrop-blur lg:mx-0 lg:px-0">
            <div className="flex items-center gap-2">
              <OrderTypePill choice={choice} onClick={() => setSheetOpen(true)} />
              <div ref={chipsRef} className="no-scrollbar flex gap-2 overflow-x-auto lg:hidden" aria-label="Food groups">
                {groupNav.map(({ idx, name, count }) => (
                  <button key={idx} type="button" data-chip={idx} onClick={() => scrollToSection(idx)} aria-current={activeSection === idx ? "true" : undefined} className={cn(
                    "min-h-touch shrink-0 rounded-full border-2 px-4 text-sm font-extrabold shadow-card transition active:scale-95",
                    activeSection === idx ? "border-brand bg-brand-soft text-brand" : "border-transparent bg-surface text-ink",
                  )}>{name}<span className="ms-1.5 text-xs font-extrabold opacity-70">{count}</span></button>
                ))}
              </div>
            </div>
          </div>

          {closed ? (
            <p role="status" className="mt-3 flex items-center gap-2.5 rounded-[20px] bg-ink px-4 py-3.5 text-base font-bold text-white shadow-card ring-1 ring-border"><Clock className="h-5 w-5 shrink-0 text-accent" aria-hidden /> {closedReason(branch)}. You can see the menu now and order when we open.</p>
          ) : noOnlineOrdering && profile.digitalMenuEnabled ? (
            <p role="status" className="mt-3 rounded-[20px] bg-surface px-4 py-3.5 text-base font-bold text-ink shadow-card ring-1 ring-border">This shop does not take online orders for delivery or pickup. Please call the shop to order.</p>
          ) : null}

          {unavailable.length > 0 && choice ? (
            <div role="alert" className="mt-3 rounded-[20px] border-2 border-danger/30 bg-danger/5 px-4 py-3.5">
              <p className="text-base font-bold text-ink">{unavailable.length === 1 ? "1 item" : `${unavailable.length} items`} in your order {unavailable.length === 1 ? "is" : "are"} not available for {choiceLabel(choice)}: {unavailable.map((l) => l.name).join(", ")}.</p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                <Button variant="outline" className="rounded-full font-extrabold" onClick={() => setDrawerOpen(true)}>View order</Button>
                <Button variant="outline" className="rounded-full font-extrabold" onClick={() => setSheetOpen(true)}>Switch order type</Button>
              </div>
            </div>
          ) : null}

          {(menuLoading || menuUpdating) && choice ? <p role="status" className="mt-2 text-sm font-semibold text-muted">Updating menu for {choiceLabel(choice)}…</p> : null}

          <div className="pt-3">
            {!profile.digitalMenuEnabled ? (
              <div className="rounded-[24px] border border-border bg-surface p-6 text-center shadow-card ring-1 ring-border">
                <p className="text-base text-ink">This shop takes orders by phone. Please call us to order.</p>
                <div className="mt-5 flex flex-wrap gap-2">
                  {phone ? <a href={`tel:${phone}`} className="flex-1 flex min-h-touch items-center justify-center gap-2 rounded-full border border-border-strong bg-white px-4 py-2.5 text-base font-extrabold text-ink transition hover:bg-brand-soft active:scale-95"><Phone className="h-5 w-5" aria-hidden /> Call us</a> : null}

                </div>
              </div>
            ) : menuLoading && !menu ? (
              <div role="status" aria-label="Loading…"><MenuSkeleton /></div>
            ) : menuMissing || (menuError && !menu) ? (
              <div className="space-y-4"><div className="rounded-[24px] border border-border bg-surface p-6 text-center shadow-card ring-1 ring-border"><p className="text-base text-ink">The menu is not ready yet. Please call the restaurant.</p></div><div className="mt-4 flex flex-wrap gap-2">{phone ? <a href={`tel:${phone}`} className="flex-1 flex min-h-touch items-center justify-center gap-2 rounded-full border border-border-strong bg-white px-4 py-2.5 text-base font-extrabold text-ink transition hover:bg-brand-soft active:scale-95"><Phone className="h-5 w-5" aria-hidden /> Call us</a> : null}</div></div>
            ) : menu ? (
              <>
                {totalItems > 8 ? (
                  <div className="relative mb-3"><Search className="pointer-events-none absolute start-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted" aria-hidden /><Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search food…" className="min-h-[56px] rounded-full border-border bg-surface ps-12 pe-11 text-base shadow-card" aria-label="Search food…" />{search ? <button type="button" onClick={() => setSearch("")} aria-label="Clear search" className="absolute end-1 top-1/2 flex min-h-touch min-w-touch -translate-y-1/2 items-center justify-center rounded-full text-muted"><X className="h-5 w-5" aria-hidden /></button> : null}</div>
                ) : null}
                {search.trim() ? <p role="status" className="py-1 text-sm text-muted">{filteredSections.reduce((n, f) => n + f.section.items.length, 0)} food found for “{search.trim()}”</p> : null}
                {filteredSections.length === 0 ? (
                  <div className="py-10 text-center"><p className="text-base text-muted">{search ? "No food found. Try another word." : "No food on the menu yet."}</p>{search ? <Button variant="outline" className="mt-4" onClick={() => setSearch("")}>See all food</Button> : null}</div>
                ) : (
                  filteredSections.map(({ section, idx }) => (
                    <section key={`${section.name ?? "menu"}-${idx}`} id={`menu-section-${idx}`} className="scroll-mt-20 pt-8">
                      <h2 className="mb-4 flex items-center gap-2.5 text-2xl font-extrabold tracking-tight text-ink"><span aria-hidden className="h-7 w-1.5 shrink-0 rounded-full bg-brand" />{section.name ?? "Menu"}</h2>
                      <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">{section.items.map((item) => (
                        <ItemCard key={item.orderCode} item={item} plainQty={plainQtyByCode.get(item.orderCode) ?? 0} disabledReason={addDisabledReason} onSelect={setSelectedItem} onQuickAdd={(it) => cart.add(buildCartLine(it, { quantity: 1 }))} onPlainQty={setPlainQty} />
                      ))}</div>
                    </section>
                  ))
                )}
              </>
            ) : null}
          </div>
        </div>

        <aside aria-label="Your order" className="sticky top-[96px] hidden overflow-hidden rounded-[28px] bg-surface shadow-pop ring-1 ring-border lg:block">
          <div className="bg-brand px-5 py-4 text-white">
            <h2 className="flex items-center gap-2 text-lg font-extrabold tracking-tight"><ShoppingBasket className="h-5 w-5" aria-hidden /> Your order</h2>
            <p className="mt-0.5 text-sm font-medium text-white/85">{choice ? (choice === "delivery" ? "Delivery — we bring it to your home" : "Pickup — you come and take it") : "Choose delivery or pickup to order"}</p>
          </div>
          <div className="p-5 pt-2">
            {cart.lines.length === 0 ? (
              <div className="py-8 text-center"><span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-brand-soft text-brand"><UtensilsCrossed className="h-8 w-8" aria-hidden /></span><p className="mt-3 text-base font-semibold text-muted">Your order is empty. Tap Add on any food you like.</p></div>
            ) : (
              <>
                <CartLinesList lines={cart.lines} unavailableKeys={new Set(unavailable.map((l) => l.key))} onSetQty={cart.setQty} onRemove={cart.remove} />
                <div className="flex items-center justify-between border-t-2 border-dashed border-border pt-3"><span className="text-base font-bold text-ink">Food total</span><span className="text-2xl font-extrabold tracking-tight text-brand">{money(cart.displayTotal, shopCurrency)}</span></div>
                <p className="mt-1 text-sm text-muted">The shop checks the prices and confirms your final total.</p>
                {checkoutBlockedReason && cart.lines.length > 0 ? <p role="alert" className="mt-2 text-sm font-bold text-danger">{checkoutBlockedReason}</p> : null}
                <Button size="lg" className="mt-4 min-h-[56px] w-full rounded-full text-lg font-extrabold shadow-card" disabled={cart.lines.length === 0 || !!checkoutBlockedReason} onClick={goCheckout}>Place order <ArrowRight className="h-5 w-5" aria-hidden /></Button>
              </>
            )}
          </div>
        </aside>
      </div>
      {infoKeysAfter.length > 0 ? (
        <div className="mx-auto w-full max-w-6xl px-4">{renderInfo(infoKeysAfter)}</div>
      ) : null}

      <footer className="mt-12 bg-brand text-white">
        <div className="mx-auto w-full max-w-6xl px-4 py-10">
          <p className="text-2xl font-extrabold tracking-tight">{profile.name}</p>
          {area ? <p className="mt-1 flex items-center gap-1.5 text-[15px] font-medium text-white/85"><MapPin className="h-4 w-4" aria-hidden /> {fullAddress(branch) || area}</p> : null}
          {statusLine ? <p className="mt-1 flex items-center gap-1.5 text-[15px] font-medium text-white/85"><Clock className="h-4 w-4" aria-hidden /> {statusLine}</p> : null}
          <div className="mt-5 max-w-md flex flex-wrap gap-2">
            {phone ? <a href={`tel:${phone}`} className="flex-1 flex min-h-touch items-center justify-center gap-2 rounded-full border border-white/30 bg-white/10 px-4 py-2.5 text-base font-extrabold text-white transition hover:bg-white/20 active:scale-95"><Phone className="h-5 w-5" aria-hidden /> Call us</a> : null}
            {whatsAppHref ? <a href={whatsAppHref} target="_blank" rel="noreferrer" className="flex-1 flex min-h-touch items-center justify-center gap-2 rounded-full bg-white px-4 py-2.5 text-base font-extrabold text-brand shadow-card transition hover:bg-brand-soft active:scale-95"><MessageCircle className="h-5 w-5" aria-hidden /> Message the shop</a> : null}
          </div>
          <p className="mt-8 border-t border-white/15 pt-4 text-sm font-medium text-white/70">Order online from {profile.name} — powered by Dastarkhwan</p>
        </div>
      </footer>

      <OrderTypeSheet open={showSheet} shopName={profile.name} options={options} current={choice} deliveryFee={branch?.deliveryFeeAmount ?? undefined} dineInHint={!!branch?.channels?.dineIn} onChoose={choose} onJustBrowse={() => setSheetOpen(false)} onClose={() => setSheetOpen(false)} />
      <ItemSheet item={selectedItem} open={selectedItem !== null} onClose={() => setSelectedItem(null)} disabledReason={addDisabledReason} onAdd={(line) => cart.add(line)} />
      <div className="lg:hidden"><CartBar count={cart.count} total={cart.displayTotal} currency={shopCurrency} onView={() => setDrawerOpen(true)} /></div>
      <CartDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} lines={cart.lines} unavailableKeys={new Set(unavailable.map((l) => l.key))} onSetQty={cart.setQty} onRemove={cart.remove} checkoutBlockedReason={checkoutBlockedReason} onCheckout={goCheckout} checkoutLabel="Place order" />
    </main>
  );
}

export default function StorefrontPage() {
  const { slug = "", branchCode } = useParams<{ slug: string; branchCode?: string }>();
  const profileQuery = useQuery({ queryKey: ["public", "profile", slug], queryFn: () => getProfile(slug) });
  const profile = profileQuery.data;

  useEffect(() => {
    if (!profile) return;
    return applyShareMeta({
      title: `${profile.name} — order online`,
      description: profile.descriptionShort?.trim() || profile.descriptionFull?.trim() || `See the menu and order from ${profile.name}.`,
      imageUrl: profile.coverUrl || profile.logoUrl,
    });
  }, [profile]);

  const { branch, unknownBranch } = useMemo(() => (profile ? resolveBranch(profile.branches, branchCode) : { branch: undefined, unknownBranch: false }), [profile, branchCode]);

  if (profileQuery.isLoading) return <StorefrontSkeleton />;
  if (profileQuery.isError || !profile) {
    return <main className="dk-background mx-auto max-w-3xl p-4"><ErrorState message="We could not find this shop." onRetry={() => void profileQuery.refetch()} /></main>;
  }
  if (unknownBranch) {
    return (
      <main className="dk-background mx-auto max-w-3xl p-4">
        <div role="alert" className="rounded-[24px] border border-border bg-surface p-6 text-center shadow-card ring-1 ring-border">
          <h1 className="mb-2 text-xl font-bold text-ink">{profile.name}</h1>
          <p className="text-base text-ink">We could not find this branch. The link may be old — please pick a branch from the shop page.</p>
          <Link to={`/s/${slug}`} className="mt-4 inline-block"><Button>Go to the shop page</Button></Link>
        </div>
      </main>
    );
  }

  return (
    <CartProvider slug={slug} branchCode={effectiveBranchCode(profile, branchCode)}>
      <StorefrontInner slug={slug} _branchCode={branchCode} profile={profile} branch={branch} _unknownBranch={unknownBranch} />
    </CartProvider>
  );
}

function effectiveBranchCode(profile: StoreProfile, branchCode: string | undefined): string | null {
  return profile
    ? branchCode
      ? (profile.branches.find((b) => b.code === branchCode)?.code ?? branchCode)
      : (profile.branches.find((b) => b.isMain)?.code ?? profile.branches[0]?.code ?? null)
    : (branchCode ?? null);
}
