import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Bike, Check, Clock, MapPin, MessageCircle, Phone, QrCode, Search, X } from "lucide-react";
import { Badge, Skeleton } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ErrorState } from "@/components/shared";
import { ApiProblem } from "@/lib/api/problem";
import { pkr } from "@/lib/format";
import { applyShareMeta } from "@/lib/shareMeta";
import { cn } from "@/lib/utils";
import {
  DEFAULT_STOREFRONT_CONFIG,
  orderedSections,
  sanitizeConfig,
  themeTokens,
  type StorefrontConfig,
} from "@/features/storefront-theme/theme";
import { getMenu, getProfile, whatsAppLink } from "./api";
import { buildCartLine, CartProvider, useCart } from "./cart";
import {
  CartBar,
  CartDrawer,
  CartLinesList,
  ItemCard,
  ItemSheet,
  OrderTypePill,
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

function formatIntervalTime(raw: string | null | undefined): string {
  if (!raw) return "";
  if (raw.includes("T")) return formatClock(raw);
  // "09:00:00"-style branch-local wall time.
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

/* ---- Loading skeletons -------------------------------------------------
 * Mirror the real layout block for block (cover h-44/sm:h-52 reserved even before
 * we know whether a cover image exists — the known CLS residual — logo,
 * name, status, sticky pill/chips, item rows with 96px photo + Add), so
 * arriving data causes ~zero layout shift. */

function ItemRowSkeleton() {
  return (
    <div aria-hidden className="flex gap-3 rounded-xl border border-line bg-surface p-3">
      <div className="min-w-0 flex-1">
        <Skeleton className="h-6 w-3/5" />
        <Skeleton className="mt-1 h-5 w-full" />
        <Skeleton className="mt-1 h-5 w-4/5" />
        <Skeleton className="mt-2 h-6 w-20" />
      </div>
      <div className="flex shrink-0 flex-col items-end gap-2">
        <Skeleton className="h-24 w-24 rounded-xl" />
        <Skeleton className="h-11 w-24 rounded-lg" />
      </div>
    </div>
  );
}

function MenuSkeleton() {
  return (
    <div aria-hidden>
      <Skeleton className="mb-1 h-11 w-full rounded-full" />
      <div className="flex gap-2 py-2">
        <Skeleton className="h-11 w-32 shrink-0 rounded-full" />
        <Skeleton className="h-11 w-24 shrink-0 rounded-full" />
        <Skeleton className="h-11 w-28 shrink-0 rounded-full" />
      </div>
      {[0, 1].map((section) => (
        <div key={section} className="pt-5">
          <Skeleton className="mb-3 h-7 w-40" />
          <div className="space-y-3">
            {[0, 1, 2].map((item) => (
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
    <main className="mx-auto w-full max-w-3xl pb-28 lg:max-w-6xl" role="status" aria-label="Loading">
      <Skeleton className="h-44 w-full rounded-none sm:h-52" />
      <div className="px-4">
        <Skeleton className="-mt-8 h-16 w-16 rounded-xl" />
        <Skeleton className="mt-3 h-9 w-64" />
        <Skeleton className="mt-2 h-5 w-72 max-w-full" />
        <Skeleton className="mt-1 h-5 w-32 sm:hidden" />
        <div className="mt-2 flex flex-col items-start gap-2 sm:flex-row sm:flex-wrap">
          <Skeleton className="h-8 w-28 rounded-full" />
          <Skeleton className="h-8 w-36 rounded-full" />
          <Skeleton className="h-9 w-48 rounded-full" />
        </div>
        <Skeleton className="mt-4 h-5 w-48" />
        <Skeleton className="mt-2 h-11 w-64 rounded-full" />
      </div>
      <div className="px-4 pt-4 lg:grid lg:grid-cols-[180px_minmax(0,1fr)_320px] lg:gap-6">
        <div aria-hidden className="hidden lg:block">
          <Skeleton className="h-11 w-full rounded-lg" />
          <Skeleton className="mt-2 h-11 w-full rounded-lg" />
          <Skeleton className="mt-2 h-11 w-full rounded-lg" />
        </div>
        <MenuSkeleton />
        <div aria-hidden className="hidden lg:block">
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      </div>
    </main>
  );
}

function ContactButtons({ profile, branch }: { profile: StoreProfile; branch?: PublicBranch }) {
  const phone = branch?.phone ?? profile.phone;
  const wa = whatsAppLink(branch?.whatsAppNumber ?? profile.whatsAppNumber);
  if (!phone && !wa) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {phone ? (
        <a href={`tel:${phone}`} className="flex-1">
          <Button variant="outline" className="w-full">
            <Phone className="h-5 w-5" aria-hidden /> Call us
          </Button>
        </a>
      ) : null}
      {wa ? (
        <a href={wa} target="_blank" rel="noreferrer" className="flex-1">
          <Button variant="accent" className="w-full">
            <MessageCircle className="h-5 w-5" aria-hidden /> WhatsApp
          </Button>
        </a>
      ) : null}
    </div>
  );
}

function StorefrontInner({ slug, branchCode }: { slug: string; branchCode?: string }) {
  const navigate = useNavigate();
  const cart = useCart();
  const [search, setSearch] = useState("");
  const [selectedItem, setSelectedItem] = useState<PublicMenuItem | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [activeSection, setActiveSection] = useState(0);
  const chipsRef = useRef<HTMLDivElement>(null);

  const profileQuery = useQuery({
    queryKey: ["public", "profile", slug],
    queryFn: () => getProfile(slug),
  });
  const profile = profileQuery.data;

  /* Tab title + share meta follow the loaded store (D-144; crawlers get
   * the server-injected equivalent). */
  useEffect(() => {
    if (!profile) return;
    return applyShareMeta({
      title: `${profile.name} — order online`,
      description:
        profile.descriptionShort?.trim() ||
        profile.descriptionFull?.trim() ||
        `See the menu and order from ${profile.name}.`,
      imageUrl: profile.coverUrl || profile.logoUrl,
    });
  }, [profile]);

  // S-4: an unknown branch code is a not-found, never the main branch.
  const { branch, unknownBranch } = useMemo(
    () => (profile ? resolveBranch(profile.branches, branchCode) : { branch: undefined, unknownBranch: false }),
    [profile, branchCode],
  );

  /* Order-type choice: remembered per store+branch on this device. */
  const [storedChoice, setStoredChoice] = useState<OrderChoice | null>(null);
  const [choiceLoadedFor, setChoiceLoadedFor] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState<boolean | null>(null); // null = auto
  useEffect(() => {
    if (!branch) return;
    setStoredChoice(loadChoice(slug, branch.code));
    setChoiceLoadedFor(branch.code);
    setSheetOpen(null);
  }, [slug, branch?.code]); // eslint-disable-line react-hooks/exhaustive-deps

  const choice: OrderChoice | null = choiceStillValid(storedChoice, branch)
    ? storedChoice
    : null;
  const options = useMemo(() => orderOptions(branch), [branch]);
  const closed = isBranchClosed(branch);
  const choiceReady = !!branch && choiceLoadedFor === branch.code;
  const autoOpenSheet =
    choiceReady &&
    !!profile?.digitalMenuEnabled &&
    !choice &&
    options.length > 0;
  const showSheet = sheetOpen ?? autoOpenSheet;

  const choose = (next: OrderChoice) => {
    setStoredChoice(next);
    if (branch) saveChoice(slug, branch.code, next);
    setSheetOpen(false);
  };

  /* Menu: one fetch — the `?channel=` projection once a type is chosen,
   * the full menu before that. Order codes are channel-agnostic (backend
   * D-143), so they are placement codes and survive a type switch. */
  const menuEnabled = !!profile && profile.digitalMenuEnabled;
  const menuQuery = useQuery({
    queryKey: ["public", "menu", slug, branch?.code ?? null, choice ? channelName(choice) : null],
    queryFn: () => getMenu(slug, branch?.code ?? null, choice ? channelName(choice) : null),
    enabled: menuEnabled,
    placeholderData: (prev) => prev,
  });
  const menu = menuQuery.data;
  const menuLoading = menuEnabled && menuQuery.isLoading;
  const menuError = menuQuery.isError;
  const menuMissing = menuError && menuQuery.error instanceof ApiProblem && menuQuery.error.isNotFound;

  const totalItems = useMemo(
    () => menu?.sections.reduce((sum, s) => sum + s.items.length, 0) ?? 0,
    [menu],
  );
  const filteredSections = useMemo(() => {
    if (!menu) return [];
    const q = search.trim().toLowerCase();
    return menu.sections
      .map((section, idx) => ({
        idx,
        section: q
          ? {
              ...section,
              items: section.items.filter(
                (item) =>
                  item.name.toLowerCase().includes(q) ||
                  (item.description ?? "").toLowerCase().includes(q),
              ),
            }
          : section,
      }))
      .filter(({ section }) => section.items.length > 0);
  }, [menu, search]);

  /* Scrollspy for the sticky chips / desktop rail. */
  const sectionIds = filteredSections.map(({ idx }) => idx).join(",");
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined" || !sectionIds) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setActiveSection(Number(entry.target.id.replace("menu-section-", "")));
          }
        }
      },
      { rootMargin: "-96px 0px -65% 0px" },
    );
    for (const id of sectionIds.split(",")) {
      const el = document.getElementById(`menu-section-${id}`);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [sectionIds]);

  useEffect(() => {
    const container = chipsRef.current;
    const chip = container?.querySelector<HTMLElement>(`[data-chip="${activeSection}"]`);
    if (container && chip) {
      container.scrollTo({ left: Math.max(0, chip.offsetLeft - 16), behavior: "smooth" });
    }
  }, [activeSection]);

  if (profileQuery.isLoading) return <StorefrontSkeleton />;
  if (profileQuery.isError || !profile) {
    return (
      <main className="mx-auto max-w-3xl p-4">
        <ErrorState
          message="We could not find this shop."
          onRetry={() => void profileQuery.refetch()}
        />
      </main>
    );
  }
  if (unknownBranch) {
    return (
      <main className="mx-auto max-w-3xl p-4">
        <div role="alert" className="rounded-xl border border-line bg-surface p-6 text-center">
          <h1 className="mb-2 text-xl font-bold text-ink">{profile.name}</h1>
          <p className="text-base text-ink">
            We could not find this branch. The link may be old — please pick a branch from the shop page.
          </p>
          <Link to={`/s/${slug}`} className="mt-4 inline-block">
            <Button>Go to the shop page</Button>
          </Link>
        </div>
      </main>
    );
  }

  const availability = branch?.availability;
  const whatsAppHref = branch?.channels?.whatsAppOrdering
    ? whatsAppLink(branch?.whatsAppNumber ?? profile.whatsAppNumber)
    : null;
  const noOnlineOrdering = !closed && options.length === 0;

  const unavailable =
    choice && menu && !menuQuery.isPlaceholderData
      ? unavailableLines(cart.lines, menu)
      : [];
  const unavailableKeys = new Set(unavailable.map((l) => l.key));
  const checkoutBlockedReason = closed
    ? `${closedReason(branch)}. You cannot place an order yet.`
    : noOnlineOrdering
      ? "This shop does not take online orders for delivery or pickup. Please call the shop."
      : unavailable.length > 0 && choice
        ? `Remove the ${unavailable.length === 1 ? "item" : "items"} not available for ${choiceLabel(choice)}, or switch the order type.`
        : null;
  const addDisabledReason = closed
    ? "Closed now"
    : noOnlineOrdering
      ? whatsAppHref
        ? "Order on WhatsApp"
        : "Call the shop to order"
      : null;

  const plainQtyByCode = new Map<string, number>();
  for (const line of cart.lines) {
    if (!line.variantOrderCode && line.modifiers.length === 0 && !line.notes) {
      plainQtyByCode.set(line.orderCode, (plainQtyByCode.get(line.orderCode) ?? 0) + line.quantity);
    }
  }
  const setPlainQty = (item: PublicMenuItem, qty: number) => {
    const line = cart.lines.find(
      (l) =>
        l.orderCode === item.orderCode &&
        !l.variantOrderCode &&
        l.modifiers.length === 0 &&
        !l.notes,
    );
    if (line) cart.setQty(line.key, qty);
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
    document
      .getElementById(`menu-section-${idx}`)
      ?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  };

  /* Theme (Phase 8): colours, template and show* switches are honoured;
   * the page anatomy itself is the fixed research layout. */
  const theme: StorefrontConfig | null = profile.theme ? sanitizeConfig(profile.theme) : null;
  const tokens = themeTokens(theme ?? DEFAULT_STOREFRONT_CONFIG);
  const modern = theme?.template === "modern";
  const showCover = theme ? theme.showCover : true;
  const visibleInfo = theme
    ? orderedSections(theme)
    : (["hours", "contact", "branches", "about"] as const);

  const statusLine = availability ? (
    availability.isOpen ? (
      <>
        Open now
        {availability.nextClosingUtc
          ? ` · till ${formatClock(availability.nextClosingUtc)}`
          : ""}
      </>
    ) : (
      closedReason(branch)
    )
  ) : null;

  const area = [branch?.address?.locality, branch?.address?.city].filter(Boolean).join(", ");
  const phone = branch?.phone ?? profile.phone;
  const deliveryFact =
    branch?.channels?.delivery && branch.deliveryFeeAmount != null
      ? branch.deliveryFeeAmount === 0
        ? "Free delivery"
        : `Delivery fee ${pkr(branch.deliveryFeeAmount)}`
      : null;

  const branchesBlock =
    profile.branches.length > 1 && visibleInfo.includes("branches") ? (
      <nav aria-label="Branches" className="px-4 pt-4">
        <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-ink">
          <MapPin className="h-4 w-4 text-brand" aria-hidden /> Pick your nearest branch
        </p>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {profile.branches.map((b) => (
            <Link
              key={b.code}
              to={`/s/${slug}/b/${b.code}`}
              className={cn(
                "flex min-h-touch shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold",
                b.code === branch?.code
                  ? "border-brand bg-brand-soft text-brand-deep"
                  : "border-strong bg-surface text-ink",
              )}
            >
              {b.code === branch?.code ? <Check className="h-4 w-4" aria-hidden /> : null}
              {branchLabel(b)}
            </Link>
          ))}
        </div>
      </nav>
    ) : null;

  const infoBlock = (
    <section aria-label="Shop information" className="space-y-6 pt-8">
      {visibleInfo.includes("hours") && branch ? (
        <div>
          <h2 className="mb-2 text-lg font-bold text-ink">Opening hours</h2>
          {statusLine ? (
            <p className="flex items-center gap-2 text-base text-ink">
              <Clock className="h-5 w-5 text-brand" aria-hidden /> {statusLine}
            </p>
          ) : null}
          {availability?.todayIntervals && availability.todayIntervals.length > 0 ? (
            <p className="mt-1 text-base text-muted">
              Today:{" "}
              {availability.todayIntervals
                .map(
                  (i) => `${formatIntervalTime(i.opensAt)} – ${formatIntervalTime(i.closesAt)}`,
                )
                .join(", ")}
            </p>
          ) : null}
          {branch.channels?.dineIn ? (
            <p className="mt-2 flex items-center gap-2 text-base text-ink">
              <QrCode className="h-5 w-5 shrink-0 text-brand" aria-hidden />
              Eating here? Scan the QR code on your table to order.
            </p>
          ) : null}
        </div>
      ) : null}

      {visibleInfo.includes("contact") ? (
        <div>
          <h2 className="mb-2 text-lg font-bold text-ink">Find us</h2>
          {fullAddress(branch) ? (
            <p className="flex items-start gap-2 text-base text-ink">
              <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-brand" aria-hidden />
              <span>
                {fullAddress(branch)}
                {branch?.address?.landmark ? (
                  <span className="block text-sm text-muted">
                    Near {branch.address.landmark}
                  </span>
                ) : null}
              </span>
            </p>
          ) : null}
          {branch?.channels?.delivery ? (
            <p className="mt-2 text-base text-muted">
              {branch.deliveryFeeAmount != null
                ? branch.deliveryFeeAmount === 0
                  ? "Delivery is free."
                  : `Delivery fee ${pkr(branch.deliveryFeeAmount)}.`
                : null}
              {branch.deliveryRadiusKm != null
                ? ` We deliver within ${branch.deliveryRadiusKm} km.`
                : null}
            </p>
          ) : null}
          <div className="mt-4">
            <ContactButtons profile={profile} branch={branch} />
          </div>
        </div>
      ) : null}

      {visibleInfo.includes("about") && profile.descriptionFull ? (
        <div>
          <h2 className="mb-2 text-lg font-bold text-ink">About us</h2>
          <p className="whitespace-pre-line text-base text-ink">{profile.descriptionFull}</p>
        </div>
      ) : null}
    </section>
  );

  const menuBlock = !profile.digitalMenuEnabled ? (
    <div className="rounded-xl border border-line bg-surface p-5 text-center">
      <p className="text-base text-ink">
        This shop takes orders by phone or WhatsApp. Please call or message us.
      </p>
      <div className="mt-4">
        <ContactButtons profile={profile} branch={branch} />
      </div>
    </div>
  ) : menuLoading && !menu ? (
    <div role="status" aria-label="Loading…">
      <MenuSkeleton />
    </div>
  ) : menuMissing || (menuError && !menu) ? (
    <div className="space-y-4">
      <div className="rounded-xl border border-line bg-surface p-5 text-center">
        <p className="text-base text-ink">The menu is not ready yet. Please call the restaurant.</p>
      </div>
      <ContactButtons profile={profile} branch={branch} />
    </div>
  ) : menu ? (
    <>
      {totalItems > 8 ? (
        <div className="relative mb-1">
          <Search
            className="pointer-events-none absolute start-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted"
            aria-hidden
          />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search food…"
            className="rounded-full ps-10 pe-11"
            aria-label="Search food…"
          />
          {search ? (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="Clear search"
              className="absolute end-1 top-1/2 flex min-h-touch min-w-touch -translate-y-1/2 items-center justify-center rounded-full text-muted"
            >
              <X className="h-5 w-5" aria-hidden />
            </button>
          ) : null}
        </div>
      ) : null}
      {search.trim() ? (
        <p role="status" className="py-1 text-sm text-muted">
          {filteredSections.reduce((n, f) => n + f.section.items.length, 0)} food found for
          “{search.trim()}”
        </p>
      ) : null}

      {filteredSections.length === 0 ? (
        <div className="py-8 text-center">
          <p className="text-base text-muted">
            {search ? "No food found. Try another word." : "No food on the menu yet."}
          </p>
          {search ? (
            <Button variant="outline" className="mt-3" onClick={() => setSearch("")}>
              See all food
            </Button>
          ) : null}
        </div>
      ) : (
        filteredSections.map(({ section, idx }) => (
          <section
            key={`${section.name ?? "menu"}-${idx}`}
            id={`menu-section-${idx}`}
            className="scroll-mt-28 pt-6"
          >
            <h2 className="mb-3 flex items-baseline gap-2 text-xl font-extrabold tracking-tight text-ink">
              <span aria-hidden className="h-5 w-1.5 shrink-0 translate-y-0.5 rounded-full bg-accent" />
              {section.name ?? "Menu"}
              <span className="text-sm font-medium text-muted">
                {section.items.length} {section.items.length === 1 ? "item" : "items"}
              </span>
            </h2>
            <div className="space-y-3">
              {section.items.map((item) => (
                <ItemCard
                  key={item.orderCode}
                  item={item}
                  plainQty={plainQtyByCode.get(item.orderCode) ?? 0}
                  disabledReason={addDisabledReason}
                  onSelect={setSelectedItem}
                  onQuickAdd={(it) => cart.add(buildCartLine(it, { quantity: 1 }))}
                  onPlainQty={setPlainQty}
                />
              ))}
            </div>
          </section>
        ))
      )}
    </>
  ) : null;

  const groupNav = (menu?.sections ?? []).map((s, idx) => ({
    idx,
    name: s.name ?? "Menu",
    count: s.items.length,
  }));

  return (
    <main
      className="sf-root mx-auto w-full max-w-3xl pb-28 lg:max-w-6xl lg:pb-16"
      style={
        {
          "--sf-primary": tokens.primary,
          "--sf-deep": tokens.deep,
          "--sf-soft": tokens.soft,
          "--sf-accent": tokens.accent,
          "--sf-accent-fg": tokens.accentForeground,
        } as CSSProperties
      }
    >
      {/* Cover → name, status, key facts */}
      <header>
        {showCover ? (
          profile.coverUrl ? (
            <img
              src={profile.coverUrl}
              alt=""
              width={1200}
              height={400}
              className="h-44 w-full object-cover sm:h-52"
            />
          ) : (
            <div
              aria-hidden
              className="flex h-44 w-full items-center justify-center border-b-4 sm:h-52"
              style={{
                background: `linear-gradient(135deg, ${tokens.primary} 0%, ${tokens.deep} 100%)`,
                borderColor: tokens.accent,
              }}
            >
              <span className="text-6xl font-bold text-white/90">
                {profile.name.trim().charAt(0).toUpperCase() || "?"}
              </span>
            </div>
          )
        ) : null}
        <div
          className={cn("px-4", modern && "py-4 text-white")}
          style={modern ? { backgroundColor: tokens.primary } : undefined}
        >
          {profile.logoUrl ? (
            <img
              src={profile.logoUrl}
              alt=""
              width={64}
              height={64}
              className={cn(
                "aspect-square h-16 w-16 rounded-xl border-2 object-cover",
                showCover && !modern && "-mt-8",
                modern ? "border-white/40" : "border-surface",
              )}
            />
          ) : null}
          <h1 className={cn("mt-2 text-3xl font-extrabold tracking-tight", modern ? "text-white" : "text-ink")}>
            {profile.name}
          </h1>
          {profile.descriptionShort ? (
            <p className={modern ? "text-sm text-white/85" : "text-sm text-muted"}>
              {profile.descriptionShort}
            </p>
          ) : null}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {availability ? (
              <Badge tone={availability.isOpen ? "success" : "danger"}>
                <Clock className="h-3.5 w-3.5" aria-hidden />
                {statusLine}
              </Badge>
            ) : null}
            {area ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2.5 py-1 text-sm font-medium text-brand-deep">
                <MapPin className="h-4 w-4" aria-hidden /> {area}
              </span>
            ) : null}
            {deliveryFact ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2.5 py-1 text-sm font-medium text-brand-deep">
                <Bike className="h-4 w-4" aria-hidden /> {deliveryFact}
              </span>
            ) : null}
            {phone ? (
              <a
                href={`tel:${phone}`}
                className="inline-flex min-h-9 items-center gap-1 rounded-full border border-strong bg-surface px-2.5 py-1 text-sm font-semibold text-ink"
              >
                <Phone className="h-4 w-4 text-brand" aria-hidden /> Call {phone}
              </a>
            ) : null}
          </div>
        </div>
      </header>

      {branchesBlock}

      <div className="px-4 pt-2 lg:grid lg:grid-cols-[180px_minmax(0,1fr)_320px] lg:items-start lg:gap-6">
        {/* Desktop group rail */}
        <nav aria-label="Food groups" className="sticky top-24 hidden lg:block">
          <ul className="space-y-1">
            {groupNav.map(({ idx, name, count }) => (
              <li key={idx}>
                <button
                  type="button"
                  onClick={() => scrollToSection(idx)}
                  aria-current={activeSection === idx ? "true" : undefined}
                  className={cn(
                    "flex min-h-touch w-full items-center justify-between gap-2 rounded-lg px-3 text-start text-base font-semibold",
                    activeSection === idx
                      ? "bg-brand text-white"
                      : "text-ink hover:bg-brand-soft",
                  )}
                >
                  <span className="min-w-0 truncate">{name}</span>
                  <span className="text-xs font-bold opacity-70">{count}</span>
                </button>
              </li>
            ))}
          </ul>
        </nav>

        {/* Centre: sticky pill + chips, banners, menu, info */}
        <div className="min-w-0">
          <div className="sticky top-0 z-30 -mx-4 bg-warm/95 px-4 py-2 backdrop-blur lg:mx-0 lg:px-0">
            <div className="flex items-center gap-2">
              <OrderTypePill choice={choice} onClick={() => setSheetOpen(true)} />
              <div
                ref={chipsRef}
                className="flex gap-2 overflow-x-auto lg:hidden"
                aria-label="Food groups"
              >
                {groupNav.map(({ idx, name, count }) => (
                  <button
                    key={idx}
                    type="button"
                    data-chip={idx}
                    onClick={() => scrollToSection(idx)}
                    aria-current={activeSection === idx ? "true" : undefined}
                    className={cn(
                      "min-h-touch shrink-0 rounded-full border px-4 text-sm font-semibold",
                      activeSection === idx
                        ? "border-brand bg-brand text-white"
                        : "border-strong bg-surface text-ink",
                    )}
                  >
                    {name}
                    <span className="ms-1.5 text-xs font-bold opacity-70">{count}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {closed ? (
            <p
              role="status"
              className="mt-3 rounded-xl border border-line bg-surface px-4 py-3 text-base font-medium text-ink"
            >
              {closedReason(branch)}. You can see the menu now and order when we open.
            </p>
          ) : noOnlineOrdering && profile.digitalMenuEnabled ? (
            <p
              role="status"
              className="mt-3 rounded-xl border border-line bg-surface px-4 py-3 text-base font-medium text-ink"
            >
              This shop does not take online orders for delivery or pickup. Please call the shop
              {whatsAppHref ? " or message on WhatsApp" : ""}.
            </p>
          ) : null}

          {unavailable.length > 0 && choice ? (
            <div
              role="alert"
              className="mt-3 rounded-xl border border-danger/40 bg-danger/5 px-4 py-3"
            >
              <p className="text-base font-medium text-ink">
                {unavailable.length === 1 ? "1 item" : `${unavailable.length} items`} in your
                order {unavailable.length === 1 ? "is" : "are"} not available for{" "}
                {choiceLabel(choice)}: {unavailable.map((l) => l.name).join(", ")}.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => setDrawerOpen(true)}>
                  View order
                </Button>
                <Button variant="outline" onClick={() => setSheetOpen(true)}>
                  Switch order type
                </Button>
              </div>
            </div>
          ) : null}

          {menuQuery.isFetching && choice ? (
            <p role="status" className="mt-2 text-sm text-muted">
              Updating menu for {choiceLabel(choice)}…
            </p>
          ) : null}

          <div className="pt-2">{menuBlock}</div>
          {infoBlock}
        </div>

        {/* Desktop order panel — same components as the mobile drawer */}
        <aside
          aria-label="Your order"
          className="sticky top-24 hidden rounded-xl border border-line bg-surface p-4 lg:block"
        >
          <h2 className="text-lg font-bold text-ink">Your order</h2>
          <p className="mt-1 text-sm text-muted">
            {choice
              ? choice === "delivery"
                ? "Delivery — we bring it to your home"
                : "Pickup — you come and take it"
              : "Choose delivery or pickup to order"}
          </p>
          {cart.lines.length === 0 ? (
            <p className="py-4 text-base text-muted">
              Your order is empty. Tap Add on any food you like.
            </p>
          ) : (
            <>
              <CartLinesList
                lines={cart.lines}
                unavailableKeys={unavailableKeys}
                onSetQty={cart.setQty}
                onRemove={cart.remove}
              />
              <div className="flex items-center justify-between border-t border-line pt-3">
                <span className="text-base font-semibold text-ink">Total</span>
                <span className="text-lg font-bold text-ink">{pkr(cart.displayTotal)}</span>
              </div>
              <p className="mt-1 text-sm text-muted">
                The shop checks the prices and confirms your final total.
              </p>
            </>
          )}
          {checkoutBlockedReason && cart.lines.length > 0 ? (
            <p role="alert" className="mt-2 text-sm font-medium text-danger">
              {checkoutBlockedReason}
            </p>
          ) : null}
          <Button
            size="lg"
            className="mt-4 w-full"
            disabled={cart.lines.length === 0 || !!checkoutBlockedReason}
            onClick={goCheckout}
          >
            Place order
          </Button>
        </aside>
      </div>

      <OrderTypeSheet
        open={showSheet}
        shopName={profile.name}
        options={options}
        current={choice}
        deliveryFee={branch?.deliveryFeeAmount}
        dineInHint={!!branch?.channels?.dineIn}
        whatsAppHref={whatsAppHref}
        onChoose={choose}
        onJustBrowse={() => setSheetOpen(false)}
        onClose={() => setSheetOpen(false)}
      />
      <ItemSheet
        item={selectedItem}
        open={selectedItem !== null}
        onClose={() => setSelectedItem(null)}
        onAdd={(line) => cart.add(line)}
      />
      <div className="lg:hidden">
        <CartBar count={cart.count} total={cart.displayTotal} onView={() => setDrawerOpen(true)} />
      </div>
      <CartDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        lines={cart.lines}
        unavailableKeys={unavailableKeys}
        checkoutBlockedReason={checkoutBlockedReason}
        onSetQty={cart.setQty}
        onRemove={cart.remove}
        checkoutLabel="Place order"
        onCheckout={goCheckout}
      />
    </main>
  );
}

export default function StorefrontPage() {
  const { slug = "", branchCode } = useParams<{ slug: string; branchCode?: string }>();
  // The cart must be keyed by the EFFECTIVE branch — the one the inner page
  // resolves (route code, else main, else first) — not by the raw route
  // param. At /s/{slug} the param is absent, so the cart was stored under
  // "default", while checkout reads ?branch={effective code}: the customer
  // reached checkout with an empty cart and could never order (found by the
  // completion-program Playwright battery, 2026-12-10). React Query dedupes
  // this profile fetch with the inner page's identical query. Until it
  // lands, the provider keys by the route param; no menu is rendered (so
  // nothing can be added) before the profile resolves, and CartProvider
  // re-loads its lines when the key changes.
  const profileQuery = useQuery({
    queryKey: ["public", "profile", slug],
    queryFn: () => getProfile(slug),
  });
  const profile = profileQuery.data;
  const effectiveBranchCode = profile
    ? branchCode
      ? (profile.branches.find((b) => b.code === branchCode)?.code ?? branchCode)
      : (profile.branches.find((b) => b.isMain)?.code ?? profile.branches[0]?.code ?? null)
    : (branchCode ?? null);
  return (
    <CartProvider slug={slug} branchCode={effectiveBranchCode}>
      <StorefrontInner slug={slug} branchCode={branchCode} />
    </CartProvider>
  );
}
