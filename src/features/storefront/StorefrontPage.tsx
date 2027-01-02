import { memo, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Clock,
  Ellipsis,
  MapPin,
  MessageCircle,
  PackageSearch,
  Plus,
  Phone,
  Search,
  ShoppingBag,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { Sheet } from "@/components/ui/sheet";
import { hoursConfigured } from "./shopLook";
import { Skeleton, SlowLoadingNote } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ErrorState, problemMessage } from "@/components/shared";
import { ApiProblem } from "@/lib/api/problem";
import { useServerDown } from "@/lib/api/useServerDown";
import { applyShareMeta } from "@/lib/shareMeta";
import { cn } from "@/lib/utils";
import { firstPaintRetry, getMenu, getProfile } from "./api";
import { BranchSwitchCartBanner, buildCartLine, CartProvider, clearStoredCart, lineDisplayPrice, menuItemForCartLine, noteBranchSwitchCart, replaceCartLine, useCart, type CartLine } from "./cart";
import { money } from "@/lib/format";
import { CartDrawer, DealInfo, ItemPriceLabel, ItemSheet, MENU_GROUP_GRID_GAP_CLASS, MENU_GROUP_SECTION_CLASS, MenuGroupHeader, itemNeedsChoices } from "./components";
import { LocationSheet } from "./LocationSheet";
import { GroupTabs } from "./GroupTabs";
import { LocationGate } from "./LocationGate";
import {
  branchGateEligible,
  branchOffers,
  loadLocation,
  locationChannelName,
  locationMethodLabel,
  saveLocation,
  validateLocation,
  type SavedLocation,
} from "./location";
import {
  choiceLabel,
  choiceStillValid,
  closedReason,
  isBranchClosed,
  orderOptions,
  resolveBranch,
  unavailableLines,
} from "./orderType";
import { mediaSrcSet, resolveMediaUrl } from "@/lib/mediaUrl";
import { visibleRefetchInterval } from "@/lib/polling";
import { ShopNavbar, ShopHero } from "./ShopHeader";
import { areaOf, telHref } from "./shopInfo";
import { ShopAnnouncement, ShopFooter, ShopSections, shopLookOf, shopLookRootProps } from "./shopLook";
import {
  MENU_RENDER_INITIAL_BUDGET,
  budgetForSection,
  nextMenuBudget,
  windowMenuSections,
} from "./menuRenderWindow";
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
        <Skeleton className="h-11 w-24 shrink-0 rounded-control" />
        <Skeleton className="h-11 w-20 shrink-0 rounded-control" />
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
    <main id="main-content" tabIndex={-1} className="w-full pb-8 outline-none" role="status" aria-label="Loading">
      {/* WS-11 CLS: reserve the real header/hero geometry (3px strip +
          64px bar, 72px at lg; location bar below 1080px; hero
          h-32/sm:h-44) so content landing does not shift the page. */}
      <Skeleton className="h-[3px] w-full rounded-none" />
      <div className="flex min-h-[64px] items-center bg-surface px-4 lg:min-h-[72px]">
        <Skeleton className="h-6 w-40 rounded-control" />
      </div>
      <Skeleton className="h-11 w-full rounded-none min-[1080px]:hidden" />
      <Skeleton className="h-32 w-full rounded-none sm:h-44" />
      <div className="mx-auto w-full max-w-6xl px-4 pt-4">
        <MenuSkeleton />
      </div>
      <SlowLoadingNote />
    </main>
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
  // While the global server-down banner shows, its "Try again now"
  // is the single retry CTA (it refetches errored queries); local
  // error cards keep their plain message only.
  const serverDown = useServerDown();
  const theme = useMemo(() => shopLookOf(profile), [profile]);
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  // Q-15c (L10-07): filtering runs on the deferred value so typing
  // stays responsive on large menus. FQA-020: above 240 filtered
  // foods only a budget of cards is rendered at first (see
  // menuRenderWindow); at or below that, rendering is unchanged —
  // anchor scrolling / find-in-page / SR flow stay intact.
  const deferredSearch = useDeferredValue(search);
  // FQA-020 render budget: how many filtered foods are in the DOM.
  // Raised by the scroll sentinel, the "Show more foods" button and
  // category taps; reset when the search or branch changes so a new
  // result set starts from the first screenful again. A background
  // menu refetch deliberately does not reset it (no collapse under
  // a customer who has scrolled deep into a huge menu).
  const [renderBudget, setRenderBudget] = useState(MENU_RENDER_INITIAL_BUDGET);
  // Category tap whose section is not rendered yet: reveal first,
  // scroll once it exists (effect below).
  const [pendingSectionIdx, setPendingSectionIdx] = useState<number | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const [selectedItem, setSelectedItem] = useState<PublicMenuItem | null>(null);
  // E-14: cart "Change" reopens the item sheet prefilled from the line.
  const [editingLine, setEditingLine] = useState<CartLine | null>(null);
  const [editNote, setEditNote] = useState<string | null>(null);
  const [searchParams] = useSearchParams();
  const [drawerOpen, setDrawerOpen] = useState(() => searchParams.get("cart") === "1");
  // v7 mobile-app UI (phone): bottom nav sheets.
  const [searchSheetOpen, setSearchSheetOpen] = useState(false);
  const [moreSheetOpen, setMoreSheetOpen] = useState(false);
  const [trackSheetOpen, setTrackSheetOpen] = useState(false);
  const [trackOrderNumber, setTrackOrderNumber] = useState("");
  // No sticky cart bar (owner 2026-12-16): the Add button itself confirms.
  const [addedCode, setAddedCode] = useState<string | null>(null);
  // v6: after-add "View cart" toast (transient — never a sticky cart
  // bar). Header count stays the always-visible cart entry.
  const [viewCartToast, setViewCartToast] = useState(false);
  const toastTimer = useRef<number | null>(null);
  const showViewCartToast = () => {
    setViewCartToast(true);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setViewCartToast(false), 5000);
  };
  // Q-13c (L9-14): quick-add + sheet-add announced politely.
  const [cartAnnouncement, setCartAnnouncement] = useState("");
  const markAdded = (code: string, name?: string) => {
    setAddedCode(code);
    if (name) setCartAnnouncement(`${name} added to your order.`);
    showViewCartToast();
    window.setTimeout(() => setAddedCode((c) => (c === code ? null : c)), 1600);
  };
  const [activeSection, setActiveSection] = useState(0);
  const [selectedCategoryIdx, setSelectedCategoryIdx] = useState<number | null>(null);
  const [choiceLoadedFor, setChoiceLoadedFor] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState<boolean | null>(null);
  const [savedLocation, setSavedLocation] = useState<SavedLocation | null>(null);
  const [locationNotice, setLocationNotice] = useState<string | null>(null);
  // Q-04 (L2-12): view mode remembered per shop (Compact stays the
  // first-visit default); a stored value this build does not know
  // falls back to Compact, storage failure never breaks the menu.
  const [viewMode, setViewModeState] = useState<"list" | "grid" | "compact">(() => {
    try {
      const stored = window.localStorage.getItem(`dk.viewMode.${slug}`);
      return stored === "list" || stored === "grid" || stored === "compact"
        ? stored
        : "compact";
    } catch {
      return "compact";
    }
  });
  const setViewMode = (mode: "list" | "grid" | "compact") => {
    setViewModeState(mode);
    try {
      window.localStorage.setItem(`dk.viewMode.${slug}`, mode);
    } catch {
      /* storage blocked — the choice still applies to this visit */
    }
  };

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
    (savedLocation.method === "dinein"
      ? branchOffers(branch, "dinein")
      : choiceStillValid(savedLocation.method, branch));
  // FA-RW-12: dine-in is browse-only here — `choice` (the placement
  // order type) stays null, so cart/checkout can never be reached
  // with it; ordering happens at the table via its QR.
  const dineInConfirmed = locationConfirmed && savedLocation?.method === "dinein";
  const choice =
    locationConfirmed && savedLocation && savedLocation.method !== "dinein"
      ? savedLocation.method
      : null;
  const options = useMemo(() => orderOptions(branch), [branch]);
  const closed = isBranchClosed(branch);
  // Q-01/L2-09: when live refresh flips open/closed under a customer
  // already on the page, say so plainly (screen-reader live region;
  // the closed banner/Add reasons carry it visually). First render
  // is not a change and announces nothing.
  const [openStateNotice, setOpenStateNotice] = useState("");
  const [prevClosed, setPrevClosed] = useState<boolean | null>(null);
  useEffect(() => {
    if (prevClosed === null) {
      setPrevClosed(closed);
      return;
    }
    if (prevClosed !== closed) {
      setPrevClosed(closed);
      setOpenStateNotice(
        closed
          ? `${closedReason(branch)}. You cannot place an order yet.`
          : "The shop is open now. You can place an order.",
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closed]);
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
    queryKey: ["public", "menu", slug, branch?.code ?? null, locationConfirmed && savedLocation ? locationChannelName(savedLocation.method) : null],
    queryFn: ({ signal }) => getMenu(slug, branch?.code ?? null, locationConfirmed && savedLocation ? locationChannelName(savedLocation.method) : null, signal),
    retry: firstPaintRetry,
    enabled: menuEnabled,
    placeholderData: (prev) => prev,
    // Q-01: live refresh while visible (60s) + on return to the tab,
    // so open/closed, sold-out and prices never go stale on a page
    // left open. TanStack pauses the interval in background tabs.
    refetchInterval: visibleRefetchInterval(60_000),
    refetchOnWindowFocus: true,
  });
  const menu = menuQuery.data;
  const menuLoading = menuEnabled && menuQuery.isLoading;
  const menuUpdating = menuQuery.isPlaceholderData && menuQuery.isFetching;
  const menuError = menuQuery.isError;
  const menuMissing = menuError && menuQuery.error instanceof ApiProblem && menuQuery.error.isNotFound;

  const totalItems = useMemo(() => menu?.sections.reduce((sum, s) => sum + s.items.length, 0) ?? 0, [menu]);
  const filteredSections = useMemo(() => {
    if (!menu) return [];
    const q = deferredSearch.trim().toLowerCase();
    return menu.sections
      .map((section, idx) => ({
        idx,
        section: q
          ? {
              ...section,
              items: section.items.filter(
                (item) =>
                  item.name.toLowerCase().includes(q) ||
                  (item.description ?? "").toLowerCase().includes(q) ||
                  // Q-04 (L2-12): searching a category word or a deal
                  // component finds the food ("burgers", "fries" in a deal).
                  (section.name ?? "").toLowerCase().includes(q) ||
                  (item.components ?? []).some((c) => c.name.toLowerCase().includes(q)),
              ),
            }
          : section,
      }))
      .filter(({ section }) => section.items.length > 0);
  }, [menu, deferredSearch]);

  // FQA-020: the sections actually rendered. Identical to
  // filteredSections at/below the threshold; above it, sections
  // past the budget are omitted until revealed. Category tabs and
  // the search count still use the full filteredSections.
  const menuWindow = useMemo(
    () => windowMenuSections(filteredSections, renderBudget),
    [filteredSections, renderBudget],
  );

  useEffect(() => {
    setRenderBudget(MENU_RENDER_INITIAL_BUDGET);
    setPendingSectionIdx(null);
  }, [deferredSearch, branch?.code]);

  const scrollSectionIntoView = (idx: number) => {
    document.getElementById(`menu-section-${idx}`)?.scrollIntoView?.({
      behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      block: "start",
    });
  };

  // Reveal-then-scroll: runs after the raised budget has rendered,
  // so the anchor exists; rAF lets layout settle before scrolling.
  useEffect(() => {
    if (pendingSectionIdx === null) return;
    const idx = pendingSectionIdx;
    const scroll = () => {
      scrollSectionIntoView(idx);
      setPendingSectionIdx(null);
    };
    if (typeof window.requestAnimationFrame === "function") {
      const raf = window.requestAnimationFrame(scroll);
      return () => window.cancelAnimationFrame(raf);
    }
    scroll();
  }, [pendingSectionIdx, menuWindow.visible]);

  // Scroll sentinel: reveal the next chunk before the customer
  // reaches the end of what is rendered. Re-observing after each
  // reveal re-fires for a still-near sentinel (tall viewport), so
  // chunks keep coming until it is pushed out of range. The
  // "Show more foods" button below is the no-observer /
  // keyboard / screen-reader path to the same reveal.
  useEffect(() => {
    if (!menuWindow.hasMore || typeof IntersectionObserver === "undefined") return;
    const el = sentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setRenderBudget((b) => nextMenuBudget(b, menuWindow.totalItems));
        }
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [menuWindow.hasMore, menuWindow.totalItems, renderBudget]);

  // Active-section tracking observes only rendered sections;
  // not-yet-revealed sections have no element to observe, and the
  // effect re-runs as reveals add sections.
  const sectionIds = menuWindow.visible.map(({ idx }) => idx).join(",");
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
    // The pending notice makes the cart swap + revalidation outcome
    // visible on the destination page instead of foods silently
    // appearing/disappearing with the branch change.
    if (branch && next.branchCode !== branch.code) {
      noteBranchSwitchCart(slug, branch.code, next.branchCode);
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
    // FQA-020: a category past the render budget is not in the DOM
    // yet — raise the budget to cover its whole section, then the
    // pending-scroll effect lands on it once rendered. Categories
    // already rendered (every category on a normal menu) scroll
    // immediately, exactly as before; the budget never shrinks.
    const needed = budgetForSection(filteredSections, idx);
    if (menuWindow.hasMore && needed > renderBudget) {
      setRenderBudget(needed);
      setPendingSectionIdx(idx);
      return;
    }
    scrollSectionIntoView(idx);
  };

  const noOnlineOrdering = !closed && !options.some((o) => o.available);
  // E-12/L8-03: Call dials the configured phone (branch, then shop);
  // the WhatsApp number is only the last fallback for a call button.
  const callPhone =
    branch?.phone ?? profile.phone ?? branch?.whatsAppNumber ?? profile.whatsAppNumber ?? null;

  const unavailable = choice && menu && !menuLoading ? unavailableLines(cart.lines, menu) : [];
  const checkoutBlockedReason = !locationConfirmed
    ? "Choose delivery or pickup and your branch before ordering."
    : dineInConfirmed
      ? "This branch is dine-in only. Please scan the QR code on your table to order, or call the shop."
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
      : dineInConfirmed
        ? "Order at your table"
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
  const addNeedsLocation = !closed && !locationConfirmed && !!branch && branchGateEligible(branch);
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
      markAdded(item.orderCode, item.name);
    }
  };
  // BR-02 label-in-name (WCAG 2.5.3): the accessible name starts with
  // the visible button text so voice control ("Add to Cart") matches.
  const cardAddLabel = (item: PublicMenuItem) =>
    addedCode === item.orderCode
      ? `Added ✓ — ${item.name}`
      : addNeedsLocation
        ? `Add to Cart — ${item.name}, choose your location first`
        : addBlockedReason
          ? `${addBlockedReason} — ${item.name}`
          : itemNeedsChoices(item)
            ? `Add to Cart — choose options for ${item.name}`
            : `Add to Cart — ${item.name}`;

  return (
    // Q-04 (L2-12): bottom padding clears the fixed WhatsApp float
    // (button + its offset) so it never covers the last Add button
    // or footer content at scroll end.
    <main id="main-content" tabIndex={-1} className="sf-root sf-has-bottom-nav w-full outline-none" {...shopLookRootProps(profile)}>
      <ShopNavbar
        profile={profile}
        cartCount={cart.count}
        cartTotal={cart.lines.reduce((sum, l) => sum + lineDisplayPrice(l), 0)}
        statusLabel={branch?.availability ? `${branch.availability.isOpen ? "Open now" : "Closed now"} · ${branch.name}` : null}
        onCart={() => setDrawerOpen(true)}
        homeHref={branch ? `/s/${slug}/b/${branch.code}` : `/s/${slug}`}
        locationLabel={
          locationConfirmed && branch
            ? `${locationMethodLabel(savedLocation.method)} · ${branch.name}${areaOf(branch) ? `, ${areaOf(branch)}` : ""}`
            : null
        }
        method={locationConfirmed ? savedLocation.method : null}
        onChangeLocation={() => setSheetOpen(true)}
        mobileApp
      />
      <ShopHero profile={profile} branch={branch} config={theme} />
      <ShopAnnouncement profile={profile} />
      <p role="status" aria-live="polite" className="sr-only">{openStateNotice}</p>
      <p role="status" aria-live="polite" className="sr-only">{cartAnnouncement}</p>

      <div className="mx-auto w-full max-w-6xl px-4">
        {cart.storageNotice ? (
          <p role="status" className="mt-3 rounded-card bg-warning/10 px-3 py-2.5 text-sm font-bold text-ink">
            {cart.storageNotice}
          </p>
        ) : null}
        {closed ? (
          <p
            role="status"
            className="mt-3 flex items-center gap-2 rounded-card bg-ink px-3 py-2.5 text-sm font-bold text-white shadow-card ring-1 ring-line"
          >
            <Clock className="h-5 w-5 shrink-0 text-accent" aria-hidden /> {closedReason(branch)}. Browse and order when we open.
          </p>
        ) : dineInConfirmed && profile.digitalMenuEnabled ? (
          <p
            role="status"
            className="mt-3 rounded-card bg-surface px-3 py-2.5 text-sm font-bold text-ink shadow-card ring-1 ring-line"
          >
            Dine-in only at {branch?.name}. See the menu here, then scan the QR code on
            your table to order — or call us.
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

        {/* Branch-switch cart revalidation notice (pending record set
            by the switch; checked against this branch's menu). */}
        <BranchSwitchCartBanner
          slug={slug}
          branchCode={branch?.code ?? null}
          branchName={branch?.name ?? null}
          lines={cart.lines}
          menu={menuUpdating ? null : (menu ?? null)}
          unavailableCount={choice ? unavailable.length : 0}
        />

        {(menuLoading || menuUpdating) && choice ? (
          <p role="status" className="mt-2 text-sm font-semibold text-muted">
            Updating menu for {choiceLabel(choice)}…
          </p>
        ) : null}

        <ShopSections
          config={theme}
          profile={profile}
          menu={
            <>
      {/* Sticky category tabs only. The Delivery | Pickup + branch
          location strip below the hero was removed on the owner's
          order (2026-12-15); method/branch choice lives in the top
          bar location button + location popup. */}
      {/* Q-04 (L2-10): tabs are built from the FILTERED sections, so
          search + category compose — tapping a tab while searching
          scrolls to a section that is actually on screen, and
          categories with no match offer no dead tab. */}
      {filteredSections.length > 1 ? (
        <div className="sticky top-0 z-40 border-b border-line bg-surface py-1">
          <GroupTabs
            groups={filteredSections.map(({ section, idx }) => ({ idx, name: section.name ?? "Menu", count: section.items.length }))}
            activeIdx={selectedCategoryIdx ?? activeSection ?? filteredSections[0]?.idx ?? 0}
            onSelect={scrollToSection}
          />
        </div>
      ) : null}

        <div className="sf-menu-container pt-1" id="menu">
          <h2 className="sr-only">Menu</h2>
          {!profile.digitalMenuEnabled ? (
            <div className="sf-info-card rounded-card border border-line bg-surface p-4 text-center shadow-sm ring-1 ring-line">
              <p className="text-base font-semibold text-ink">This shop takes orders by phone. Please call us.</p>
              {callPhone ? (
                <a
                  href={telHref(callPhone) ?? undefined}
                  className="mx-auto mt-3 flex min-h-touch lg:min-h-10 w-fit items-center gap-2 rounded-control border border-strong bg-surface px-5 text-base font-extrabold text-ink transition hover:bg-brand-soft"
                >
                  <Phone className="h-5 w-5" aria-hidden /> Call {callPhone}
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
                  : // B-01: same distinction as the profile error —
                    // server unreachable vs offline vs permission.
                    `We could not load the menu. ${problemMessage(menuQuery.error)}`}
              </p>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                {!serverDown ? (
                  <Button
                    size="lg"
                    className="min-h-touch lg:min-h-10 rounded-control px-6 font-extrabold"
                    onClick={() => void menuQuery.refetch()}
                    disabled={menuQuery.isFetching}
                  >
                    {menuQuery.isFetching ? "Trying again…" : "Try again"}
                  </Button>
                ) : null}
                {callPhone ? (
                  <a
                    href={telHref(callPhone) ?? undefined}
                    className="flex min-h-touch lg:min-h-10 items-center gap-2 rounded-control border border-strong bg-surface px-5 text-base font-extrabold text-ink transition hover:bg-brand-soft"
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
                    type="search"
                    autoComplete="off"
                    enterKeyHint="search"
                    placeholder="Search food…"
                    className="min-h-[44px] rounded-control border-line bg-surface ps-10 text-base shadow-card lg:text-sm"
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
                            ? "bg-brand text-on-brand shadow-card ring-2 ring-inset ring-white"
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
                            ? "bg-brand text-on-brand shadow-card ring-2 ring-inset ring-white"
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
                            ? "bg-brand text-on-brand shadow-card ring-2 ring-inset ring-white"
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

                  {menuWindow.visible.map(({ section, idx }) => (
                    <section key={`${section.name ?? "menu"}-${idx}`} id={`menu-section-${idx}`} className={`${MENU_GROUP_SECTION_CLASS} scroll-mt-[150px] [content-visibility:auto] [contain-intrinsic-size:auto_800px] sm:scroll-mt-[110px]`}>
                      <MenuGroupHeader name={section.name ?? "Menu"} count={section.items.length} />
                      {viewMode === "compact" ? (
                        <div className={(section.items.length > 0 && section.items.every((i) => i.isDeal)) ? `sf-cards-grid grid grid-cols-2 ${MENU_GROUP_GRID_GAP_CLASS} lg:grid-cols-3` : `grid grid-cols-1 ${MENU_GROUP_GRID_GAP_CLASS} md:grid-cols-2`}>
                          {section.items.map((item) => (
                            // E-17: the card is NOT one big button wrapping
                            // the Add button (nested interactives break
                            // keyboard/SR). Mouse/touch tap anywhere still
                            // opens the popup; keyboard/SR use the food
                            // name button, Add stays separately operable.
                            // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- E-17: tap-anywhere is a mouse/touch convenience; keyboard/SR use the food-name button inside
                            <div
                              key={item.orderCode}
                              className={cn(
                                "sf-item-card cursor-pointer rounded-control border border-line bg-surface p-3 shadow-sm transition-shadow hover:shadow-md [content-visibility:auto] [contain-intrinsic-size:auto_180px]",
                                item.isDeal && "sf-deal-card p-2 sm:p-3",
                              )}
                              onClick={() => setSelectedItem(item)}
                            >
                              <div className="flex flex-col items-start sm:flex-row sm:items-center">
                                <div className={cn("relative mb-3 h-32 w-full shrink-0 overflow-hidden rounded-control bg-warm sm:mb-0 sm:me-3 sm:h-24 sm:w-24", item.isDeal && "mb-2 h-[60px] sm:h-28 sm:w-28")}>
                                  {item.imageUrl ? (
                                    <img src={resolveMediaUrl(item.imageUrl) ?? undefined} srcSet={mediaSrcSet(item.imageUrl)} sizes="(min-width: 640px) 96px, 100vw" width={640} height={360} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.display = "none"; }} className="h-full w-full object-cover" />
                                  ) : (
                                    <div className="flex h-full w-full items-center justify-center bg-brand-soft text-brand-deep">
                                      <UtensilsCrossed className="h-8 w-8" aria-hidden />
                                    </div>
                                  )}
                                  {item.isAvailable === false ? (
                                    <span className="absolute inset-0 flex items-center justify-center bg-surface/90 text-sm font-extrabold uppercase tracking-wide text-ink">Finished</span>
                                  ) : null}
                                </div>
                                <div className="flex min-w-0 flex-1 flex-col self-stretch">
                                  <div className="flex w-full flex-wrap items-start justify-between gap-x-2 gap-y-0.5">
                                    <h4 className={cn("min-w-0 break-words font-serif text-base font-bold leading-snug text-ink sm:text-lg", item.isDeal && "text-[18px] sm:text-[18px]")}>
                                      <button
                                        type="button"
                                        aria-label={`See ${item.name}`}
                                        onClick={(e) => { e.stopPropagation(); setSelectedItem(item); }}
                                        className="min-h-touch text-start"
                                      >
                                        {item.name}
                                      </button>
                                    </h4>
                                    <span className={cn("shrink-0 whitespace-nowrap font-semibold tabular-nums text-brand-deep", item.isDeal && "text-[18px]")}>
                                      {item.variants.length > 0 ? <span className="align-top text-caption font-bold uppercase tracking-wide text-muted">Starting </span> : null}
                                      <ItemPriceLabel item={item} />
                                    </span>
                                  </div>
                                  {item.description ? (
                                    <p className="mb-2 mt-1 line-clamp-2 break-words text-sm leading-snug text-muted">{item.description}</p>
                                  ) : null}
                                  <DealInfo item={item} onViewDeal={() => setSelectedItem(item)} />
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
                                      className={cn("mt-auto min-h-touch self-end rounded-md bg-brand px-4 py-2 text-sm font-semibold text-on-brand transition hover:bg-brand-deep active:scale-95 disabled:cursor-not-allowed disabled:opacity-50", item.isDeal && "w-full self-stretch sm:w-auto sm:self-end")}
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
                        <div className={(section.items.length > 0 && section.items.every((i) => i.isDeal)) ? `sf-cards-grid grid grid-cols-2 ${MENU_GROUP_GRID_GAP_CLASS} lg:grid-cols-3` : "sf-menu-grid grid grid-cols-1 gap-0 sm:grid-cols-2 sm:gap-3 lg:grid-cols-3"}>
                          {section.items.map((item) => (
                            // E-17: same single-interactive rule as compact.
                            // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- tap-anywhere convenience; keyboard/SR use the food-name button inside
                            <div
                              key={item.orderCode}
                              onClick={() => setSelectedItem(item)}
                              className={cn(
                                "sf-item-card flex w-full cursor-pointer items-start gap-4 border-b border-line bg-surface p-4 text-start last:border-b-0 sm:rounded-card sm:border sm:border-line sm:shadow-card sm:transition sm:hover:border-brand [content-visibility:auto] [contain-intrinsic-size:auto_170px]",
                                item.isDeal && "sf-deal-card",
                                (section.items.length > 0 && section.items.every((i) => i.isDeal)) && "flex-col-reverse gap-2 rounded-card border border-line p-2 shadow-card sm:flex-row sm:gap-4 sm:p-4",
                              )}
                            >
                              <div className="flex min-h-[130px] min-w-0 flex-1 flex-col sm:min-h-[160px]">
                                <h4 className={cn("mb-1 break-words font-serif text-base font-bold leading-snug text-ink sm:text-lg", item.isDeal && "text-[18px] sm:text-[18px]")}>
                                  <button
                                    type="button"
                                    aria-label={`See ${item.name}`}
                                    onClick={(e) => { e.stopPropagation(); setSelectedItem(item); }}
                                    className="min-h-touch text-start"
                                  >
                                    {item.name}
                                  </button>
                                </h4>
                                <ChoiceChips item={item} />
                                {item.description ? (
                                  <p className="mb-2 mt-1 line-clamp-2 break-words text-caption font-normal leading-relaxed text-muted sm:text-xs">
                                    {item.description}
                                  </p>
                                ) : null}
                                <DealInfo item={item} onViewDeal={() => setSelectedItem(item)} />
                                <p className={cn("mt-auto whitespace-nowrap pt-3 text-[18px] font-semibold tabular-nums leading-none text-brand-deep sm:text-[20px]", item.isDeal && "text-[18px] sm:text-[20px]")}>
                                  {item.variants.length > 0 ? <span className="mb-1 block text-caption font-bold uppercase tracking-wide text-muted">Starting</span> : null}
                                  <ItemPriceLabel item={item} />
                                </p>
                              </div>
                              <div className={cn("relative shrink-0", (section.items.length > 0 && section.items.every((i) => i.isDeal)) && "w-full sm:w-auto")}>
                                <div className={cn("relative flex h-28 w-28 items-center justify-center overflow-hidden rounded-card bg-warm sm:h-40 sm:w-40", item.isDeal && "sm:h-[156px] sm:w-[156px]", (section.items.length > 0 && section.items.every((i) => i.isDeal)) && "h-24 w-full sm:h-[156px] sm:w-[156px]")}>
                                  {item.imageUrl ? (
                                    <img
                                      src={resolveMediaUrl(item.imageUrl) ?? undefined}
                                      srcSet={mediaSrcSet(item.imageUrl)}
                                      sizes="(min-width: 640px) 160px, 130px"
                                      width={320}
                                      height={320}
                                      alt=""
                                      loading="lazy"
                                      decoding="async"
                                      referrerPolicy="no-referrer"
                                      onError={(e) => { e.currentTarget.style.display = "none"; }} className="pointer-events-none h-full w-full object-cover"
                                    />
                                  ) : (
                                    <div className="flex h-full w-full items-center justify-center bg-brand-soft text-brand-deep">
                                      <UtensilsCrossed className="h-6 w-6" aria-hidden />
                                    </div>
                                  )}
                                </div>
                                {item.isAvailable === false ? (
                                  <span className="absolute inset-0 flex items-center justify-center rounded-card bg-surface/90 text-sm font-extrabold uppercase tracking-wide text-ink">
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
                                    className="absolute -bottom-2 -end-2 z-10 flex h-11 w-11 items-center justify-center rounded-control bg-brand text-on-brand shadow-card ring-2 ring-surface transition hover:scale-110 hover:bg-brand-deep active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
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
                            <div className={(section.items.length > 0 && section.items.every((i) => i.isDeal)) ? `sf-cards-grid grid grid-cols-2 ${MENU_GROUP_GRID_GAP_CLASS} md:grid-cols-3 lg:grid-cols-3` : `sf-cards-grid grid grid-cols-1 ${MENU_GROUP_GRID_GAP_CLASS} min-[430px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-4`}>
                              {section.items.map((item) => (
                                <div
                                  key={item.orderCode}
                                  className="min-w-0 [content-visibility:auto] [contain-intrinsic-size:auto_320px]"
                                >
                                  <div className={cn("sf-item-card relative flex h-full flex-col overflow-hidden rounded-card border border-line bg-surface text-start transition duration-200 hover:-translate-y-0.5 hover:shadow-card", item.isDeal && "sf-deal-card")}>
                                    {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- E-17: tap-anywhere convenience; keyboard/SR use the food-name button inside */}
                                    <div onClick={() => setSelectedItem(item)} className="flex min-w-0 flex-1 cursor-pointer flex-col">
                                      <div className="relative aspect-square w-full shrink-0 overflow-hidden rounded-card bg-warm">
                                        {item.imageUrl ? (
                                          <img
                                            src={resolveMediaUrl(item.imageUrl) ?? undefined}
                                            srcSet={mediaSrcSet(item.imageUrl)}
                                            sizes="(min-width: 1280px) 20vw, (min-width: 1024px) 25vw, (min-width: 640px) 33vw, 50vw"
                                            width={640}
                                            height={640}
                                            alt=""
                                            loading="lazy"
                                            decoding="async"
                                      referrerPolicy="no-referrer"
                                            onError={(e) => { e.currentTarget.style.display = "none"; }} className="absolute inset-0 h-full w-full object-cover object-top transition duration-500 hover:scale-105"
                                          />
                                        ) : (
                                          <div className="absolute inset-0 flex h-full w-full items-center justify-center bg-brand-soft text-brand-deep">
                                            <UtensilsCrossed className="h-6 w-6" aria-hidden />
                                          </div>
                                        )}
                                      </div>
                                      <div className="flex min-h-0 flex-1 flex-col items-start gap-1 px-3 pb-[60px] pt-2 text-start">
                                        <h4 className={cn("break-words font-serif text-base font-bold leading-snug text-ink sm:text-lg", item.isDeal && "text-[18px] sm:text-[18px]")} title={item.name}>
                                          <button type="button" aria-label={`See ${item.name}`} onClick={(e) => { e.stopPropagation(); setSelectedItem(item); }} className="min-h-touch text-start">
                                            {item.name}
                                          </button>
                                        </h4>
                                        {item.description ? (
                                          <p className="line-clamp-2 w-full break-words text-start text-label font-normal leading-snug text-ink">
                                            {item.description}
                                          </p>
                                        ) : null}
                                        <DealInfo item={item} onViewDeal={() => setSelectedItem(item)} />
                                        <ChoiceChips item={item} />
                                        <p className={cn("mt-auto flex min-h-[45px] w-full flex-wrap items-center justify-end text-end text-[19px] font-semibold tabular-nums text-brand-deep", item.isDeal && "text-[18px]")}>
                                          {item.variants.length > 0 ? <span className="align-top text-caption font-bold uppercase tracking-wide text-muted">Starting </span> : null}<ItemPriceLabel item={item} />
                                        </p>
                                      </div>
                                    </div>
                                    {item.isAvailable === false ? (
                                      <span className="absolute bottom-2 end-2 z-10 rounded-badge bg-warm px-3 py-1 text-sm font-extrabold text-ink ring-1 ring-strong">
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
                                        {addedCode === item.orderCode ? "Added ✓" : (addBlockedReason ?? "Add to Cart")}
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
                  {/* FQA-020: only on huge menus. The sentinel
                      auto-reveals the next chunk on scroll; the
                      button is the plain, always-available path
                      (no IntersectionObserver, keyboard, SR) and
                      says honestly how many foods are still
                      unrendered. Neither exists at/below the
                      threshold, so normal menus are unchanged. */}
                  {menuWindow.hasMore ? (
                    <>
                      <div ref={sentinelRef} aria-hidden className="h-px" />
                      <div className="flex justify-center pb-2 pt-1">
                        <Button
                          variant="outline"
                          size="lg"
                          className="min-h-touch rounded-control px-6 font-extrabold lg:min-h-10"
                          onClick={() =>
                            setRenderBudget((b) => nextMenuBudget(b, menuWindow.totalItems))
                          }
                        >
                          Show more foods ({menuWindow.remainingItems} more)
                        </Button>
                      </div>
                    </>
                  ) : null}
                </>
              )}
            </>
          ) : null}
        </div>
            </>
          }
        />
      </div>

      <ShopFooter
        profile={profile}
        branch={branches.find((b) => b.code === savedLocation?.branchCode)}
        branchLabelKind="your"
      />

      {viewCartToast && cart.count > 0 && !drawerOpen ? (
        <div className="sf-added-toast fixed inset-x-4 bottom-4 z-50 flex items-center gap-2 bg-brand-deep px-3 py-2 text-white sm:inset-x-auto sm:end-6">
          <span className="text-sm font-semibold">Added ✓</span>
          <button
            type="button"
            onClick={() => {
              setViewCartToast(false);
              setDrawerOpen(true);
            }}
            className="min-h-touch rounded-control bg-white/15 px-3 text-sm font-semibold underline-offset-4 hover:underline"
          >
            View cart · Food {money(cart.lines.reduce((sum, l) => sum + lineDisplayPrice(l), 0), cart.lines.find((l) => l.currency)?.currency)}
          </button>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => setViewCartToast(false)}
            className="flex min-h-touch min-w-touch items-center justify-center rounded-control hover:bg-white/15"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
      ) : null}
      {/* v7 mobile-app bottom navigation (phone only, iPhone +
          Android): Menu / Search / Cart / Track / More — icon+word,
          56px targets, safe-area padded. Desktop/tablet keep the
          top nav and header cart. */}
      <nav
        aria-label="Shop navigation"
        className="sf-bottom-nav fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-line bg-surface sm:hidden"
      >
        {[
          {
            label: "Menu",
            Icon: UtensilsCrossed,
            active: true,
            onClick: () => document.getElementById("menu")?.scrollIntoView({ behavior: "smooth" }),
          },
          {
            label: "Search",
            Icon: Search,
            active: false,
            onClick: () => setSearchSheetOpen(true),
          },
          {
            label: "Cart",
            Icon: ShoppingBag,
            active: false,
            badge: cart.count,
            onClick: () => setDrawerOpen(true),
          },
          {
            label: "Track",
            Icon: PackageSearch,
            active: false,
            onClick: () => setTrackSheetOpen(true),
          },
          {
            label: "More",
            Icon: Ellipsis,
            active: false,
            onClick: () => setMoreSheetOpen(true),
          },
        ].map(({ label, Icon, active, badge, onClick }) => (
          <button
            key={label}
            type="button"
            onClick={onClick}
            aria-current={active ? "page" : undefined}
            // Label-in-name (WCAG 2.5.3, axe label-content-name-
            // mismatch): no aria-label — the accessible name IS the
            // visible text (badge count + "Cart", or "Cart" alone
            // when empty), like the header cart ticket.
            className={cn(
              "relative flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-xs font-semibold transition active:scale-95",
              active ? "text-brand-deep" : "text-muted",
            )}
          >
            {active ? (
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
        ))}
      </nav>

      <Sheet
        open={searchSheetOpen}
        onClose={() => setSearchSheetOpen(false)}
        title="Search food"
        initialFocusContainer
      >
        <div className="relative mb-3">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            type="search"
            autoComplete="off"
            enterKeyHint="search"
            placeholder="Search food…"
            aria-label="Search food"
            className="min-h-[52px] rounded-control border-line bg-surface ps-10 text-base"
          />
        </div>
        {search.trim() ? (
          filteredSections.length === 0 ? (
            <p className="py-3 text-center text-sm text-muted">No food found. Try another word.</p>
          ) : (
            <ul className="divide-y divide-line">
              {filteredSections
                .flatMap(({ section }) =>
                  section.items.map((item) => ({ item, group: section.name ?? "Menu" })),
                )
                .slice(0, 12)
                .map(({ item, group }) => (
                  <li key={item.orderCode}>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchSheetOpen(false);
                        setSelectedItem(item);
                      }}
                      className="flex min-h-[52px] w-full items-center justify-between gap-3 py-2 text-start"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-bold text-ink">{item.name}</span>
                        <span className="block text-xs text-muted">{group}</span>
                      </span>
                      <span className="shrink-0 text-sm font-semibold tabular-nums text-brand-deep">
                        <ItemPriceLabel item={item} />
                      </span>
                    </button>
                  </li>
                ))}
            </ul>
          )
        ) : (
          <p className="py-3 text-center text-sm text-muted">Type a food name, like biryani or burger.</p>
        )}
      </Sheet>

      <Sheet
        open={trackSheetOpen}
        onClose={() => setTrackSheetOpen(false)}
        title="Track your order"
        initialFocusContainer
      >
        <p className="mb-3 text-sm text-muted">
          Write your order number from your order confirmation. We will ask for your
          mobile number on the next screen.
        </p>
        <label htmlFor="track-order-number" className="mb-1 block text-sm font-bold text-ink">
          Order number
        </label>
        <Input
          id="track-order-number"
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
            setTrackSheetOpen(false);
            navigate(`/s/${slug}/order/${encodeURIComponent(trackOrderNumber.trim())}`);
          }}
        >
          Track order
        </Button>
      </Sheet>

      <Sheet
        open={moreSheetOpen}
        onClose={() => setMoreSheetOpen(false)}
        title={profile.name}
        initialFocusContainer
      >
        <nav aria-label="More shop pages" className="flex flex-col gap-1">
          {hoursConfigured(profile) ? (
            <Link to={`/s/${slug}/hours`} className="flex min-h-[56px] items-center gap-3 rounded-control px-3 text-base font-bold text-ink hover:bg-brand-soft">
              <Clock className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden /> Open time
            </Link>
          ) : null}
          <Link to={`/s/${slug}/branches`} className="flex min-h-[56px] items-center gap-3 rounded-control px-3 text-base font-bold text-ink hover:bg-brand-soft">
            <MapPin className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden /> Find us
          </Link>
          <Link to={`/s/${slug}/contact`} className="flex min-h-[56px] items-center gap-3 rounded-control px-3 text-base font-bold text-ink hover:bg-brand-soft">
            <MessageCircle className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden /> Contact us
          </Link>
          {profile.hasPublishedOrderingTerms ? (
            <Link to={`/s/${slug}/ordering-terms`} className="flex min-h-[56px] items-center gap-3 rounded-control px-3 text-base font-bold text-ink hover:bg-brand-soft">
              <PackageSearch className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden /> Ordering terms
            </Link>
          ) : null}
          {profile.hasPublishedPrivacyPolicy ? (
            <Link to={`/s/${slug}/privacy`} className="flex min-h-[56px] items-center gap-3 rounded-control px-3 text-base font-bold text-ink hover:bg-brand-soft">
              <PackageSearch className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden /> Privacy policy
            </Link>
          ) : null}
          <button
            type="button"
            onClick={() => {
              setMoreSheetOpen(false);
              setSheetOpen(true);
            }}
            className="flex min-h-[56px] items-center gap-3 rounded-control px-3 text-start text-base font-bold text-ink hover:bg-brand-soft"
          >
            <MapPin className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden />
            Change branch
            {locationConfirmed && branch ? (
              <span className="ms-auto truncate text-sm font-semibold text-muted">
                {locationMethodLabel(savedLocation.method)} · {branch.name}
              </span>
            ) : null}
          </button>
        </nav>
      </Sheet>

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
          if (editingLine) {
            cart.replace(replaceCartLine(cart.lines, editingLine.key, line));
            setCartAnnouncement(`${line.name} updated in your order.`);
          } else {
            cart.add(line);
            setCartAnnouncement(`${line.name} added to your order.`);
            showViewCartToast();
          }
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
        showSteps
      />
    </main>
  );
}


/** Plain chips so sizes/add-ons are visible on the menu itself, not only
 *  after tapping: "2 sizes" / "Extra choices". */
const ChoiceChips = memo(function ChoiceChips({ item }: { item: PublicMenuItem }) {
  if (item.variants.length === 0 && item.modifierGroups.length === 0) return null;
  return (
    <p className="mt-1.5 flex flex-wrap gap-1 text-xs font-bold text-brand-deep">
      {item.variants.length > 0 ? (
        <span className="rounded-badge bg-brand-soft px-2 py-0.5">{item.variants.length} {item.variants.length === 1 ? "size" : "sizes"}</span>
      ) : null}
      {item.modifierGroups.length > 0 ? (
        <span className="rounded-badge bg-brand-soft px-2 py-0.5">Extra choices</span>
      ) : null}
    </p>
  );
});

export default function StorefrontPage() {
  const { slug = "", branchCode } = useParams<{ slug: string; branchCode?: string }>();
  const navigate = useNavigate();
  const profileQuery = useQuery({
    queryKey: ["public", "profile", slug],
    queryFn: ({ signal }) => getProfile(slug, signal),
    retry: firstPaintRetry,
    staleTime: 60_000,
    // Q-01: live refresh while visible (60s) + on return to the tab,
    // so open/closed, sold-out and prices never go stale on a page
    // left open. TanStack pauses the interval in background tabs.
    refetchInterval: visibleRefetchInterval(60_000),
    refetchOnWindowFocus: true,
  });
  const profile = profileQuery.data;
  // The public profile already contains the authoritative branch list.
  const branches = useMemo(() => profile?.branches ?? [], [profile?.branches]);

  // E-15 menu waterfall: a returning customer whose saved selection
  // already validates will pass the gate immediately, so start the
  // menu request now instead of serialising it behind gate render +
  // inner-page mount. First-visit customers get NO prefetch — the
  // gate still blocks the menu until city+branch are confirmed.
  const queryClient = useQueryClient();
  const { branch: prefetchBranch } = useMemo(() => {
    if (!profile) return { branch: undefined };
    const saved = loadLocation(slug);
    if (!saved) return { branch: undefined };
    const verdict = validateLocation(saved, branches);
    if (!verdict.valid) return { branch: undefined };
    if (branchCode && verdict.branch.code !== branchCode) return { branch: undefined };
    return { branch: verdict.branch };
  }, [profile, branches, slug, branchCode]);
  useEffect(() => {
    if (!profile?.digitalMenuEnabled || !prefetchBranch) return;
    const saved = loadLocation(slug);
    if (!saved) return;
    const channel = locationChannelName(saved.method);
    void queryClient.prefetchQuery({
      queryKey: ["public", "menu", slug, prefetchBranch.code, channel],
      queryFn: ({ signal }) => getMenu(slug, prefetchBranch.code, channel, signal),
      retry: firstPaintRetry,
    });
  }, [profile, prefetchBranch, slug, queryClient]);

  useEffect(() => {
    if (!profile) return;
    return applyShareMeta({
      title: `${profile.name} — order online`,
      description:
        profile.descriptionShort?.trim() ||
        profile.descriptionFull?.trim() ||
        `See the menu and order from ${profile.name}.`,
      // A hidden cover must not leak into the share card either.
      imageUrl: (profile.showCover === false ? null : profile.coverUrl) || profile.logoUrl,
      faviconUrl: profile.logoUrl,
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
    // BR-05: only a real 404 means the shop does not exist. A network
    // / server failure must say so — never tell a customer the shop
    // is gone during an outage.
    const notFound =
      profileQuery.error instanceof ApiProblem && profileQuery.error.isNotFound;
    return (
      <main id="main-content" tabIndex={-1} className="mx-auto max-w-3xl p-4 outline-none">
        <h1 className="mb-3 text-xl font-bold text-ink">
          {notFound ? "Shop not found" : "We could not load this shop"}
        </h1>
        <ErrorState
          message={
            notFound
              ? "We could not find this shop. Please check the link."
              : // B-01: name the actual failure — server unreachable,
                // device offline, permission, or server fault —
                // instead of blaming the customer's connection for
                // every outage (problemMessage maps network.* /
                // 403 / 5xx to their plain words).
                problemMessage(profileQuery.error)
          }
          onRetry={() => void profileQuery.refetch()}
        />
      </main>
    );
  }
  if (unknownBranch) {
    return (
      <main id="main-content" tabIndex={-1} className="sf-root mx-auto max-w-3xl p-4 outline-none" {...shopLookRootProps(profile)}>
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
      branchesLoading={false}
      branchesError={false}
      onRetryBranches={() => void profileQuery.refetch()}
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
