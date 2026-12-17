import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Clock,
  Plus,
  Phone,
  Search,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { Skeleton } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ErrorState } from "@/components/shared";
import { ApiProblem } from "@/lib/api/problem";
import { applyShareMeta } from "@/lib/shareMeta";
import { cn } from "@/lib/utils";
import { getBranches, getMenu, getProfile } from "./api";
import { buildCartLine, CartProvider, clearStoredCart, menuItemForCartLine, replaceCartLine, useCart, type CartLine } from "./cart";
import { CartDrawer, DealInfo, ItemPriceLabel, ItemSheet, WhatsAppFloatingButton, itemNeedsChoices } from "./components";
import { LocationSheet } from "./LocationSheet";
import { LocationGate } from "./LocationGate";
import {
  loadLocation,
  mergeBranches,
  saveLocation,
  validateLocation,
  type SavedLocation,
} from "./location";
import {
  channelName,
  choiceLabel,
  choiceStillValid,
  closedReason,
  isBranchClosed,
  orderOptions,
  resolveBranch,
  unavailableLines,
} from "./orderType";
import { resolveMediaUrl } from "@/lib/mediaUrl";
import { ShopNavbar, ShopHero } from "./ShopHeader";
import { areaOf } from "./shopInfo";
import { ShopSections, shopLookOf, shopLookRootProps } from "./shopLook";
import type { PublicBranch, PublicMenuItem, StoreProfile } from "./types";

/* ── Loading skeletons ──────────────────────────────────────────────── */

function ItemRowSkeleton() {
  return (
    <div aria-hidden className="flex items-start gap-2 rounded-card bg-surface p-2 shadow-sm">
      <div className="min-w-0 flex-1">
        <Skeleton className="h-5 w-3/5" />
        <Skeleton className="mt-1 h-4 w-full" />
        <Skeleton className="mt-1 h-4 w-1/2" />
      </div>
      <Skeleton className="h-10 w-10 shrink-0 rounded-full" />
    </div>
  );
}

function MenuSkeleton() {
  return (
    <div aria-hidden>
      <Skeleton className="mb-2 h-4 w-1/2 rounded-control" />
      <div className="flex gap-2 py-1">
        <Skeleton className="h-10 w-24 shrink-0 rounded-control" />
        <Skeleton className="h-10 w-20 shrink-0 rounded-control" />
      </div>
      {[0, 1].map((section) => (
        <div key={section} className="pt-4">
          <Skeleton className="mb-2 h-5 w-40" />
          <div className="space-y-2">
            {[0, 1].map((item) => (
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
    <main className="w-full pb-8" role="status" aria-label="Loading">
      <Skeleton className="h-12 w-full rounded-none" />
      <Skeleton className="mb-4 h-16 w-48 rounded-control" />
      <Skeleton className="mb-2 h-6 w-24 rounded-control" />
      <div className="mx-auto w-full max-w-6xl px-4">
        <MenuSkeleton />
      </div>
    </main>
  );
}

/** One category tab in the sticky menu bar, styled like the reference
 *  storefront: plain text, the active one bold and dark. Tapping scrolls
 *  to that menu section. */
function CategoryTab({
  idx,
  name,
  active,
  onSelect,
}: {
  idx: number;
  name: string;
  active: boolean;
  onSelect: (idx: number) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onSelect(idx)}
      aria-current={active ? "true" : undefined}
      className={cn(
        "sf-category-tab flex min-h-touch shrink-0 items-center whitespace-nowrap px-3 text-sm capitalize transition-colors",
        active ? "font-extrabold text-brand-deep" : "font-semibold text-muted",
      )}
    >
      {name}
    </button>
  );
}

function StorefrontInner({
  slug,
  profile,
  branch,
  branches,
}: {
  slug: string;
  profile: StoreProfile;
  branch?: PublicBranch;
  /** The one branch list (public branches endpoint, profile fallback). */
  branches: PublicBranch[];
}) {
  const cart = useCart();
  const theme = useMemo(() => shopLookOf(profile), [profile]);
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [selectedItem, setSelectedItem] = useState<PublicMenuItem | null>(null);
  // E-14: cart "Change" reopens the item sheet prefilled from the line.
  const [editingLine, setEditingLine] = useState<CartLine | null>(null);
  const [editNote, setEditNote] = useState<string | null>(null);
  const [searchParams] = useSearchParams();
  const [drawerOpen, setDrawerOpen] = useState(() => searchParams.get("cart") === "1");
  // No sticky cart bar (owner 2026-12-16): the Add button itself confirms.
  const [addedCode, setAddedCode] = useState<string | null>(null);
  const markAdded = (code: string) => {
    setAddedCode(code);
    window.setTimeout(() => setAddedCode((c) => (c === code ? null : c)), 1600);
  };
  const [activeSection, setActiveSection] = useState(0);
  const [selectedCategoryIdx, setSelectedCategoryIdx] = useState<number | null>(null);
  const [choiceLoadedFor, setChoiceLoadedFor] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState<boolean | null>(null);
  const [savedLocation, setSavedLocation] = useState<SavedLocation | null>(null);
  const [locationNotice, setLocationNotice] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"list" | "grid" | "compact">("compact");

  useEffect(() => {
    if (!branch) return;
    // Saved location is revalidated against the live branch list every
    // visit: a branch that vanished or stopped offering the method reopens
    // the popup with a plain explanation — never a silent stale order.
    const saved = loadLocation(slug);
    const verdict = validateLocation(saved, branches);
    if (saved && verdict.valid && verdict.branch.code === branch.code) {
      setSavedLocation(saved);
      setLocationNotice(null);
    } else {
      setSavedLocation(verdict.valid ? saved : null);
      setLocationNotice(saved && !verdict.valid ? verdict.reason : null);
    }
    setChoiceLoadedFor(branch.code);
    setSheetOpen(null);
    setSelectedCategoryIdx(null);
  }, [slug, branch?.code]); // eslint-disable-line react-hooks/exhaustive-deps

  const locationConfirmed =
    !!savedLocation && !!branch && savedLocation.branchCode === branch.code &&
    choiceStillValid(savedLocation.method, branch);
  const choice = locationConfirmed ? savedLocation.method : null;
  const options = useMemo(() => orderOptions(branch), [branch]);
  const closed = isBranchClosed(branch);
  void choiceLoadedFor;
  // Mandatory location gate (owner 2026-12-16): LocationGate owns the
  // first visit and does not render this page until a valid
  // city+branch is confirmed, so there is no auto-open browse sheet
  // here any more. This sheet is only the change-location entry for a
  // customer already inside (dismissible), plus the harmless
  // no-location Add fallback in gate-exempt shops.
  const showSheet = sheetOpen === true;

  const menuEnabled = !!profile && profile.digitalMenuEnabled;
  const menuQuery = useQuery({
    queryKey: ["public", "menu", slug, branch?.code ?? null, choice ? channelName(choice) : null],
    queryFn: () => getMenu(slug, branch?.code ?? null, choice ? channelName(choice) : null),
    enabled: menuEnabled,
    placeholderData: (prev) => prev,
  });
  const menu = menuQuery.data;
  const menuLoading = menuEnabled && menuQuery.isLoading;
  const menuUpdating = menuQuery.isPlaceholderData && menuQuery.isFetching;
  const menuError = menuQuery.isError;
  const menuMissing = menuError && menuQuery.error instanceof ApiProblem && menuQuery.error.isNotFound;

  const totalItems = useMemo(() => menu?.sections.reduce((sum, s) => sum + s.items.length, 0) ?? 0, [menu]);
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
                  item.name.toLowerCase().includes(q) || (item.description ?? "").toLowerCase().includes(q),
              ),
            }
          : section,
      }))
      .filter(({ section }) => section.items.length > 0);
  }, [menu, search]);

  const sectionIds = filteredSections.map(({ idx }) => idx).join(",");
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined" || !sectionIds) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setActiveSection(Number(entry.target.id.replace("menu-section-", "")));
        }
      },
      { rootMargin: "-120px 0px -65% 0px" },
    );
    for (const id of sectionIds.split(",")) {
      const el = document.getElementById(`menu-section-${id}`);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [sectionIds]);

  const confirmLocation = (next: SavedLocation) => {
    // One saved truth: the location carries the method and the branch.
    saveLocation(slug, next);
    setSavedLocation(next);
    setLocationNotice(null);
    setSheetOpen(false);
    // Branch switch goes through the branch URL: that branch's own cart
    // loads and is revalidated against its menu — items are never
    // silently removed or repriced (checkout flags anything unavailable).
    if (branch && next.branchCode !== branch.code) {
      navigate(`/s/${slug}/b/${next.branchCode}`);
    }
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
    setSelectedCategoryIdx(idx);
    setActiveSection(idx);
    document.getElementById(`menu-section-${idx}`)?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  };

  const noOnlineOrdering = !closed && !options.some((o) => o.available);
  const phone = branch?.whatsAppNumber ?? profile.whatsAppNumber ?? null;

  const unavailable = choice && menu && !menuLoading ? unavailableLines(cart.lines, menu) : [];
  const checkoutBlockedReason = !locationConfirmed
    ? "Choose delivery or pickup and your branch before ordering."
    : closed
      ? `${closedReason(branch)}. You cannot place an order yet.`
    : noOnlineOrdering
      ? "This shop does not take online orders for delivery or pickup. Please call the shop."
      : unavailable.length > 0
        ? `Remove the ${unavailable.length === 1 ? "item" : "items"} not available for ${choice ? choiceLabel(choice) : "this order type"}, or switch the order type.`
        : null;
  const addDisabledReason = closed
    ? "Closed now"
    : !locationConfirmed
      ? "Choose location first"
      : menuUpdating
        ? "Updating menu…"
        : noOnlineOrdering
          ? "Call the shop to order"
          : null;

  const unavailableKeys = new Set(unavailable.map((l) => l.key));

  // E-14: Change actually edits. The sheet opens over the cart drawer
  // (nested dialog: scroll, category and drawer place are preserved,
  // focus returns to Change on close) prefilled with the line's size,
  // extras and note; saving replaces that one line — a different
  // configuration stays its own line, an identical one merges.
  const editCartLine = (line: CartLine) => {
    const item = menuItemForCartLine(menu, line);
    if (!item) {
      setEditNote(
        `${line.name} cannot be changed now — it is finished or no longer on this menu. Please remove it, or add it again from the menu. Nothing was changed.`,
      );
      return;
    }
    setEditNote(null);
    setEditingLine(line);
    setSelectedItem(item);
  };

  // The Add button is ALWAYS on an available food's card (owner report
  // 2026-12-16: it was missing). Ordering stays gated exactly as before —
  // only the button's behaviour changes: before a location is confirmed
  // tapping Add opens the location popup instead of the button silently
  // not existing; when ordering is off (closed / call-to-order / menu
  // updating) the button stays, disabled, with the plain reason on it.
  const addNeedsLocation = !closed && !locationConfirmed && options.some((o) => o.available);
  const addBlockedReason = addNeedsLocation ? null : addDisabledReason;
  const handleCardAdd = (item: PublicMenuItem) => {
    if (addNeedsLocation) {
      setSheetOpen(true);
      return;
    }
    if (addBlockedReason) return;
    if (itemNeedsChoices(item)) setSelectedItem(item);
    else {
      cart.add(buildCartLine(item, { quantity: 1 }));
      markAdded(item.orderCode);
    }
  };
  const cardAddLabel = (item: PublicMenuItem) =>
    addNeedsLocation
      ? `Add ${item.name} to cart — choose delivery or pickup first`
      : addBlockedReason
        ? `${item.name}: ${addBlockedReason}`
        : itemNeedsChoices(item)
          ? `Choose options for ${item.name}`
          : `Add ${item.name} to cart`;

  return (
    <main className="sf-root w-full pb-8" {...shopLookRootProps(profile)}>
      <ShopNavbar
        profile={profile}
        cartCount={cart.count}
        onCart={() => setDrawerOpen(true)}
        homeHref={branch ? `/s/${slug}/b/${branch.code}` : `/s/${slug}`}
        locationLabel={
          locationConfirmed && branch
            ? `${choiceLabel(savedLocation.method)} · ${branch.name}${areaOf(branch) ? `, ${areaOf(branch)}` : ""}`
            : null
        }
        method={locationConfirmed ? savedLocation.method : null}
        onChangeLocation={() => setSheetOpen(true)}
      />
      <ShopHero profile={profile} branch={branch} config={theme} />

      <div className="mx-auto w-full max-w-6xl px-4">
        {closed ? (
          <p
            role="status"
            className="mt-3 flex items-center gap-2 rounded-card bg-ink px-3 py-2.5 text-sm font-bold text-white shadow-card ring-1 ring-line"
          >
            <Clock className="h-5 w-5 shrink-0 text-accent" aria-hidden /> {closedReason(branch)}. Browse and order when we open.
          </p>
        ) : noOnlineOrdering && profile.digitalMenuEnabled ? (
          <p
            role="status"
            className="mt-3 rounded-card bg-surface px-3 py-2.5 text-sm font-bold text-ink shadow-card ring-1 ring-line"
          >
            This shop does not take online orders. Please call us.
          </p>
        ) : null}

        {unavailable.length > 0 && choice ? (
          <div role="alert" className="mt-3 rounded-card border border-danger/30 bg-danger/5 px-3 py-2.5">
            <p className="text-sm font-bold text-ink">
              {unavailable.length === 1 ? "1 item" : `${unavailable.length} items`} not available for {choiceLabel(choice)}:{" "}
              {unavailable.map((l) => l.name).join(", ")}.
            </p>
          </div>
        ) : null}

        {(menuLoading || menuUpdating) && choice ? (
          <p role="status" className="mt-2 text-sm font-semibold text-muted">
            Updating menu for {choiceLabel(choice)}…
          </p>
        ) : null}

        <ShopSections
          config={theme}
          slug={slug}
          profile={profile}
          branch={branch}
          branches={branches}
          menu={
            <>
      {/* Sticky category tabs only. The Delivery | Pickup + branch
          location strip below the hero was removed on the owner's
          order (2026-12-15); method/branch choice lives in the top
          bar location button + location popup. */}
      {(menu?.sections ?? []).length > 1 ? (
        <div className="sticky top-0 z-40 border-b border-line bg-surface py-1">
          {(menu?.sections ?? []).length > 1 ? (
            <div className="flex items-center gap-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {(menu?.sections ?? []).map((section, idx) => (
                <CategoryTab
                  key={idx}
                  idx={idx}
                  name={section.name ?? "Menu"}
                  active={selectedCategoryIdx === idx || activeSection === idx}
                  onSelect={scrollToSection}
                />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

        <div className="pt-1" id="menu">
          {!profile.digitalMenuEnabled ? (
            <div className="sf-info-card rounded-card border border-line bg-surface p-4 text-center shadow-sm ring-1 ring-line">
              <p className="text-base font-semibold text-ink">This shop takes orders by phone. Please call us.</p>
              {phone ? (
                <a
                  href={`tel:${phone}`}
                  className="mx-auto mt-3 flex min-h-touch sm:min-h-10 w-fit items-center gap-2 rounded-control border border-strong bg-surface px-5 text-base font-extrabold text-ink transition hover:bg-brand-soft"
                >
                  <Phone className="h-5 w-5" aria-hidden /> Call {phone}
                </a>
              ) : null}
            </div>
          ) : menuLoading && !menu ? (
            <div role="status" aria-label="Loading…">
              <MenuSkeleton />
            </div>
          ) : menuMissing || (menuError && !menu) ? (
            <div role="alert" className="sf-info-card rounded-card border border-line bg-surface p-4 text-center shadow-sm ring-1 ring-line">
              <p className="text-base font-semibold text-ink">
                {menuMissing
                  ? "The menu is not ready yet. Please try again in a little while, or call the restaurant."
                  : "We could not load the menu. Please check your connection and try again."}
              </p>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                <Button
                  size="lg"
                  className="min-h-touch sm:min-h-10 rounded-control px-6 font-extrabold"
                  onClick={() => void menuQuery.refetch()}
                  disabled={menuQuery.isFetching}
                >
                  {menuQuery.isFetching ? "Trying again…" : "Try again"}
                </Button>
                {phone ? (
                  <a
                    href={`tel:${phone}`}
                    className="flex min-h-touch sm:min-h-10 items-center gap-2 rounded-control border border-strong bg-surface px-5 text-base font-extrabold text-ink transition hover:bg-brand-soft"
                  >
                    <Phone className="h-5 w-5" aria-hidden /> Call us
                  </a>
                ) : null}
              </div>
            </div>
          ) : menu ? (
            <>
              {totalItems > 8 ? (
                <div className="relative mb-2">
                  <Search className="pointer-events-none absolute start-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search food…"
                    className="min-h-[44px] rounded-control border-line bg-surface ps-10 text-sm shadow-card"
                    aria-label="Search food…"
                  />
                  {search ? (
                    <button
                      type="button"
                      onClick={() => setSearch("")}
                      aria-label="Clear search"
                      className="absolute end-1 top-1/2 flex min-h-touch min-w-touch -translate-y-1/2 items-center justify-center rounded-control text-muted"
                    >
                      <X className="h-4 w-4" aria-hidden />
                    </button>
                  ) : null}
                </div>
              ) : null}
              {search.trim() ? (
                <p role="status" className="py-1 text-sm text-muted">
                  {filteredSections.reduce((n, f) => n + f.section.items.length, 0)} food found for “{search.trim()}”
                </p>
              ) : null}
              {filteredSections.length === 0 ? (
                <div className="py-4 text-center">
                  <p className="text-base text-muted">{search ? "No food found. Try another word." : "No food on the menu yet."}</p>
                  {search ? (
                    <Button variant="outline" size="sm" className="mt-1" onClick={() => setSearch("")}>
                      See all food
                    </Button>
                  ) : null}
                </div>
              ) : (
                <>
                  {/* View toggle: list / grid */}
                  <div className="mb-1 flex items-center justify-end gap-2 px-2">
                                        <div className="flex items-center gap-1 rounded-control border border-line bg-warm p-1">
                      <button
                        type="button"
                        onClick={() => setViewMode("grid")}
                        aria-pressed={viewMode === "grid"}
                        aria-label="Picture view"
                        className={cn(
                          "flex min-h-touch min-w-touch items-center justify-center rounded-control transition active:scale-95",
                          viewMode === "grid"
                            ? "bg-brand text-on-brand shadow-card"
                            : "bg-transparent text-muted",
                        )}
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden>
                          <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewMode("list")}
                        aria-pressed={viewMode === "list"}
                        aria-label="List view"
                        className={cn(
                          "flex min-h-touch min-w-touch items-center justify-center rounded-control transition active:scale-95",
                          viewMode === "list"
                            ? "bg-brand text-on-brand shadow-card"
                            : "bg-transparent text-muted",
                        )}
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden>
                          <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
                          <line x1="3" y1="9" x2="21" y2="9" />
                          <line x1="3" y1="15" x2="21" y2="15" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewMode("compact")}
                        aria-pressed={viewMode === "compact"}
                        aria-label="Compact view"
                        className={cn(
                          "flex min-h-touch min-w-touch items-center justify-center rounded-control transition active:scale-95",
                          viewMode === "compact"
                            ? "bg-brand text-on-brand shadow-card"
                            : "bg-transparent text-muted",
                        )}
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" className="h-4 w-4" aria-hidden>
                          <line x1="4" y1="6" x2="20" y2="6" />
                          <line x1="4" y1="12" x2="20" y2="12" />
                          <line x1="4" y1="18" x2="14" y2="18" />
                        </svg>
                      </button>
                    </div>
                  </div>

                  {filteredSections.map(({ section, idx }) => (
                    <section key={`${section.name ?? "menu"}-${idx}`} id={`menu-section-${idx}`} className="mb-8 scroll-mt-[150px] sm:scroll-mt-[110px]">
                      <div className="mb-4 mt-8 flex items-center gap-2.5">
                        <span aria-hidden className="h-4 w-1 rounded-control bg-accent" />
                        <h3 className="sf-section-title font-serif text-[10px] font-bold uppercase leading-tight tracking-[0.18em] text-brand-deep">
                          {section.name ?? "Menu"}
                        </h3>
                        <span aria-hidden className="h-px flex-1 bg-line" />
                      </div>
                      {viewMode === "compact" ? (
                        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                          {section.items.map((item) => (
                            <div
                              key={item.orderCode}
                              role="button"
                              tabIndex={0}
                              aria-label={item.name}
                              onKeyDown={(e) => {
                                if (e.target !== e.currentTarget) return;
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  setSelectedItem(item);
                                }
                              }}
                              className={cn(
                                "cursor-pointer rounded-control border border-line bg-surface p-3 shadow-sm transition-shadow hover:shadow-md",
                                item.isAvailable === false && "opacity-60",
                              )}
                              onClick={() => setSelectedItem(item)}
                            >
                              <div className="flex flex-col items-start sm:flex-row sm:items-center">
                                <div className="relative mb-3 h-32 w-full shrink-0 overflow-hidden rounded-control bg-warm sm:mb-0 sm:mr-3 sm:h-24 sm:w-24">
                                  {item.imageUrl ? (
                                    <img src={resolveMediaUrl(item.imageUrl) ?? undefined} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
                                  ) : (
                                    <div className="flex h-full w-full items-center justify-center bg-brand-soft text-brand-deep">
                                      <UtensilsCrossed className="h-8 w-8" aria-hidden />
                                    </div>
                                  )}
                                  {item.isAvailable === false ? (
                                    <span className="absolute inset-0 flex items-center justify-center bg-surface/80 text-sm font-extrabold uppercase tracking-wide text-muted">Finished</span>
                                  ) : null}
                                </div>
                                <div className="flex min-w-0 flex-1 flex-col self-stretch">
                                  <div className="flex w-full items-start justify-between gap-2">
                                    <h3 className="min-w-0 break-words font-serif text-base font-bold leading-snug text-ink sm:text-lg">{item.name}</h3>
                                    <span className="shrink-0 whitespace-nowrap font-bold tabular-nums text-brand-deep">
                                      {item.variants.length > 0 ? <span className="align-top text-[10px] font-bold uppercase tracking-wide text-muted">Starting </span> : null}
                                      <ItemPriceLabel item={item} />
                                    </span>
                                  </div>
                                  {item.description ? (
                                    <p className="mb-2 mt-1 line-clamp-2 break-words text-sm leading-snug text-muted">{item.description}</p>
                                  ) : null}
                                  <DealInfo item={item} />
                                  <ChoiceChips item={item} />
                                  {item.isAvailable !== false ? (
                                    <button
                                      type="button"
                                      disabled={!!addBlockedReason}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleCardAdd(item);
                                      }}
                                      aria-label={cardAddLabel(item)}
                                      className="mt-auto min-h-touch self-end rounded-md bg-brand px-4 py-2 text-sm font-medium text-on-brand transition hover:bg-brand-deep active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
                                    >
                                      {addedCode === item.orderCode ? "Added ✓" : (addBlockedReason ?? "Add to Cart")}
                                    </button>
                                  ) : null}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : viewMode === "list" ? (
                        <div className="sf-menu-grid grid grid-cols-1 gap-0 sm:grid-cols-2 sm:gap-3 lg:grid-cols-3">
                          {section.items.map((item) => (
                            <div
                              key={item.orderCode}
                              role="button"
                              tabIndex={0}
                              aria-disabled={item.isAvailable === false}
                              aria-label={item.name}
                              onClick={() => setSelectedItem(item)}
                              onKeyDown={(e) => {
                                if (e.target !== e.currentTarget) return;
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  setSelectedItem(item);
                                }
                              }}
                              className={cn(
                                "sf-item-card flex w-full cursor-pointer items-start gap-4 border-b border-line bg-surface p-4 text-left last:border-b-0 sm:rounded-card sm:border sm:border-line sm:shadow-card sm:transition sm:hover:border-brand",
                                item.isAvailable === false && "opacity-60",
                              )}
                            >
                              <div className="flex min-h-[130px] min-w-0 flex-1 flex-col sm:min-h-[160px]">
                                <h4 className="mb-1 line-clamp-2 break-words font-serif text-base font-bold leading-snug text-ink sm:text-lg">
                                  {item.name}
                                </h4>
                                <ChoiceChips item={item} />
                                {item.description ? (
                                  <p className="mb-2 mt-1 line-clamp-2 break-words text-[11px] leading-relaxed text-muted sm:text-xs">
                                    {item.description}
                                  </p>
                                ) : null}
                                <DealInfo item={item} />
                                <p className="mt-auto whitespace-nowrap pt-3 text-[18px] font-bold tabular-nums leading-none text-brand-deep sm:text-[20px]">
                                  {item.variants.length > 0 ? <span className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-muted">Starting</span> : null}
                                  <ItemPriceLabel item={item} />
                                </p>
                              </div>
                              <div className="relative shrink-0">
                                <div className="relative flex h-[130px] w-[130px] items-center justify-center overflow-hidden rounded-card bg-warm sm:h-[160px] sm:w-[160px]">
                                  {item.imageUrl ? (
                                    <img
                                      src={resolveMediaUrl(item.imageUrl) ?? undefined}
                                      alt=""
                                      loading="lazy"
                                      referrerPolicy="no-referrer"
                                      className="pointer-events-none h-full w-full object-cover"
                                    />
                                  ) : (
                                    <div className="flex h-full w-full items-center justify-center bg-brand-soft text-brand-deep">
                                      <UtensilsCrossed className="h-6 w-6" aria-hidden />
                                    </div>
                                  )}
                                </div>
                                {item.isAvailable === false ? (
                                  <span className="absolute inset-0 flex items-center justify-center rounded-card bg-surface/80 text-sm font-extrabold uppercase tracking-wide text-muted">
                                    Finished
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={!!addBlockedReason}
                                    title={addBlockedReason ?? undefined}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleCardAdd(item);
                                    }}
                                    aria-label={cardAddLabel(item)}
                                    className="absolute -bottom-2 -right-2 z-10 flex h-11 w-11 items-center justify-center rounded-control bg-brand text-on-brand shadow-card ring-2 ring-surface transition hover:scale-110 hover:bg-brand-deep active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
                                  >
                                    {addedCode === item.orderCode ? <span aria-hidden className="text-base font-extrabold">✓</span> : <Plus className="h-5 w-5" aria-hidden />}
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div>
                            {/* Grid view wraps onto the next row when
                                products exceed the row width (owner
                                report 2026-12-15). */}
                            <div className="grid grid-cols-2 gap-2 min-[480px]:gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                              {section.items.map((item) => (
                                <div
                                  key={item.orderCode}
                                  className="min-w-0"
                                >
                                  <div className="sf-item-card relative flex h-full flex-col overflow-hidden rounded-card bg-surface text-left ring-1 ring-line transition duration-200 hover:-translate-y-0.5 hover:shadow-card">
                                    <button type="button" onClick={() => setSelectedItem(item)} className="flex min-w-0 flex-1 flex-col">
                                      <div className="relative aspect-square w-full shrink-0 overflow-hidden rounded-card bg-warm">
                                        {item.imageUrl ? (
                                          <img
                                            src={resolveMediaUrl(item.imageUrl) ?? undefined}
                                            alt=""
                                            loading="lazy"
                                      referrerPolicy="no-referrer"
                                            className="absolute inset-0 h-full w-full object-cover object-top transition duration-500 hover:scale-105"
                                          />
                                        ) : (
                                          <div className="absolute inset-0 flex h-full w-full items-center justify-center bg-brand-soft text-brand-deep">
                                            <UtensilsCrossed className="h-6 w-6" aria-hidden />
                                          </div>
                                        )}
                                      </div>
                                      <div className="flex min-h-0 flex-1 flex-col items-start gap-1 px-3 pb-[60px] pt-2 text-left">
                                        <h4 className="line-clamp-2 break-words font-serif text-base font-bold leading-snug text-ink sm:text-lg" title={item.name}>
                                          {item.name}
                                        </h4>
                                        {item.description ? (
                                          <p className="line-clamp-2 w-full break-words text-left text-[13px] font-normal leading-snug text-ink">
                                            {item.description}
                                          </p>
                                        ) : null}
                                        <DealInfo item={item} />
                                        <ChoiceChips item={item} />
                                        <p className="mt-auto flex h-[45px] w-full items-center justify-end whitespace-nowrap text-right text-[19px] font-bold tabular-nums text-brand-deep">
                                          {item.variants.length > 0 ? <span className="align-top text-[10px] font-bold uppercase tracking-wide text-muted">Starting </span> : null}<ItemPriceLabel item={item} />
                                        </p>
                                      </div>
                                    </button>
                                    {item.isAvailable === false ? (
                                      <span className="absolute bottom-2 end-2 z-10 rounded-badge bg-warm px-3 py-1 text-sm font-extrabold text-muted">
                                        Finished
                                      </span>
                                    ) : (
                                      <button
                                        type="button"
                                        disabled={!!addBlockedReason}
                                        onClick={() => handleCardAdd(item)}
                                        aria-label={cardAddLabel(item)}
                                        className="absolute inset-x-3 bottom-3 z-10 flex min-h-touch items-center justify-center gap-1 rounded-card bg-brand text-[15px] font-extrabold text-on-brand transition hover:bg-brand-deep active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
                                      >
                                        {addedCode === item.orderCode ? "Added ✓" : (addBlockedReason ?? "Add To Cart")}
                                      </button>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                        </div>
                      )}
                    </section>
                  ))}
                </>
              )}
            </>
          ) : null}
        </div>
            </>
          }
        />
      </div>

      <footer className="sf-shop-footer mt-8">
        <div className="mx-auto max-w-6xl px-4 py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-3">
              {profile.logoUrl ? (
                <img src={resolveMediaUrl(profile.logoUrl) ?? undefined} alt="" className="h-11 w-11 shrink-0 rounded-card object-cover ring-1 ring-white/20" />
              ) : (
                <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-card bg-white/15 text-lg font-extrabold">
                  {profile.name.trim().charAt(0).toUpperCase() || "?"}
                </span>
              )}
              <div className="min-w-0">
                <p className="truncate text-lg font-extrabold tracking-tight">{profile.name}</p>
                {profile.descriptionShort ? (
                  <p className="truncate text-sm text-white/75">{profile.descriptionShort}</p>
                ) : null}
              </div>
            </div>
            <nav className="flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label="Menu shortcuts">
              {(menu?.sections ?? []).map((section, idx) => (
                <a
                  key={idx}
                  href={`#menu-section-${idx}`}
                  className="inline-flex min-h-touch shrink-0 items-center whitespace-nowrap rounded-control px-3 text-sm font-bold underline-offset-4 transition hover:underline"
                >
                  {section.name ?? "Menu"}
                </a>
              ))}
            </nav>
          </div>
          <div className="mt-4 flex flex-col items-center justify-between gap-1 border-t border-white/15 pt-4 text-sm text-white/70 sm:flex-row">
            <p>© {new Date().getFullYear()} {profile.name}</p>
            <p>Powered by <span className="font-bold text-white">Dastarkhwan</span></p>
          </div>
        </div>
      </footer>

      <LocationSheet
        open={showSheet}
        shopName={profile.name}
        branches={branches}
        current={savedLocation}
        notice={locationNotice}
        onConfirm={confirmLocation}
        cartGuard={
          branch && cart.count > 0
            ? {
                branchCode: branch.code,
                branchName: branch.name,
                itemCount: cart.count,
                // Round-4 P1-2: clear storage SYNCHRONOUSLY too.
                // cart.clear() alone only schedules state; the branch
                // switch in the same tap re-keys the provider before
                // its write effect runs, so the old branch's stored
                // cart survived and resurrected on switch-back.
                onStartFresh: () => {
                  clearStoredCart(slug, branch.code);
                  cart.clear();
                },
              }
            : null
        }
        onJustBrowse={() => setSheetOpen(false)}
        onClose={() => setSheetOpen(false)}
      />
      <ItemSheet
        item={selectedItem}
        open={selectedItem !== null}
        onClose={() => {
          setSelectedItem(null);
          setEditingLine(null);
        }}
        disabledReason={addDisabledReason}
        initialLine={editingLine}
        onAdd={(line) => {
          if (editingLine) cart.replace(replaceCartLine(cart.lines, editingLine.key, line));
          else cart.add(line);
        }}
      />
      <CartDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        lines={cart.lines}
        unavailableKeys={unavailableKeys}
        note={editNote}
        identityLabel={
          branch
            ? `${choice ? `${choiceLabel(choice)} · ` : ""}${branch.name}`
            : undefined
        }
        onSetQty={cart.setQty}
        onRemove={cart.remove}
        onEdit={editCartLine}
        checkoutBlockedReason={checkoutBlockedReason}
        onCheckout={goCheckout}
        checkoutLabel="Continue"
      />
      <WhatsAppFloatingButton phone={phone} />
    </main>
  );
}


/** Plain chips so sizes/add-ons are visible on the menu itself, not only
 *  after tapping: "2 sizes" / "Add-ons". */
function ChoiceChips({ item }: { item: PublicMenuItem }) {
  if (item.variants.length === 0 && item.modifierGroups.length === 0) return null;
  return (
    <p className="mt-1.5 flex flex-wrap gap-1 text-xs font-bold text-brand-deep">
      {item.variants.length > 0 ? (
        <span className="rounded-badge bg-brand-soft px-2 py-0.5">{item.variants.length} {item.variants.length === 1 ? "size" : "sizes"}</span>
      ) : null}
      {item.modifierGroups.length > 0 ? (
        <span className="rounded-badge bg-brand-soft px-2 py-0.5">Add-ons</span>
      ) : null}
    </p>
  );
}

export default function StorefrontPage() {
  const { slug = "", branchCode } = useParams<{ slug: string; branchCode?: string }>();
  const navigate = useNavigate();
  const profileQuery = useQuery({ queryKey: ["public", "profile", slug], queryFn: () => getProfile(slug), staleTime: 60_000 });
  const profile = profileQuery.data;
  // One branch source for the whole page: the dedicated public branches
  // endpoint (no menu or other UI data). The profile's copy is only the
  // fallback while it loads or if it fails.
  const branchesQuery = useQuery({
    queryKey: ["public", "branches", slug],
    queryFn: () => getBranches(slug),
    enabled: !!slug,
    staleTime: 60_000,
  });
  const branches = useMemo(
    () => mergeBranches(branchesQuery.data, profile?.branches),
    [branchesQuery.data, profile],
  );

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

  const { branch, unknownBranch } = useMemo(() => {
    if (!profile) return { branch: undefined, unknownBranch: false };
    if (branchCode) return resolveBranch(branches, branchCode);
    // No branch in the URL: a valid saved branch is this customer's
    // branch (refresh / home link must not re-ask); a stale saved
    // branch falls back to the default branch and the gate re-asks
    // with a plain note instead of a not-found page.
    const savedCode = loadLocation(slug)?.branchCode;
    const effective =
      savedCode && branches.some((b) => b.code === savedCode) ? savedCode : undefined;
    return resolveBranch(branches, effective);
  }, [profile, branches, branchCode, slug]);

  if (profileQuery.isLoading) return <StorefrontSkeleton />;
  if (profileQuery.isError || !profile) {
    return (
      <main className="mx-auto max-w-3xl p-4">
        <ErrorState message="We could not find this shop." onRetry={() => void profileQuery.refetch()} />
      </main>
    );
  }
  if (unknownBranch) {
    return (
      <main className="sf-root mx-auto max-w-3xl p-4" {...shopLookRootProps(profile)}>
        <div role="alert" className="sf-info-card rounded-card border border-line bg-surface p-4 text-center shadow-sm ring-1 ring-line">
          <h1 className="mb-1 text-xl font-bold text-ink">{profile.name}</h1>
          <p className="text-base text-ink">We could not find this branch. Pick one from the shop page.</p>
          <Link to={`/s/${slug}`} className="mt-1 inline-block">
            <Button size="sm">Go to the shop page</Button>
          </Link>
        </div>
      </main>
    );
  }

  return (
    <LocationGate
      slug={slug}
      profile={profile}
      branches={branches}
      branchesLoading={branchesQuery.isLoading}
      branchesError={branchesQuery.isError}
      onRetryBranches={() => void branchesQuery.refetch()}
      // Only a branch named in the URL is "required" (preselect +
      // re-ask if it differs from the saved branch). The default
      // main branch on a plain /s/:slug visit must not preselect
      // itself in a multi-branch shop.
      requiredBranchCode={branchCode ? (branch?.code ?? null) : null}
      onConfirmed={(next) => {
        if (branch && next.branchCode !== branch.code) {
          navigate(`/s/${slug}/b/${next.branchCode}`);
        }
      }}
    >
      {() => (
        <CartProvider slug={slug} branchCode={branch?.code ?? null}>
          <StorefrontInner slug={slug} profile={profile} branch={branch} branches={branches} />
        </CartProvider>
      )}
    </LocationGate>
  );
}
