import { Fragment, useMemo, useState, type CSSProperties } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Clock, Globe, MapPin, MessageCircle, Phone, Search } from "lucide-react";
import { Badge, Skeleton } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ErrorState } from "@/components/shared";
import { ApiProblem } from "@/lib/api/problem";
import { applyLanguage, type AppLanguage } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  DEFAULT_STOREFRONT_CONFIG,
  orderedSections,
  sanitizeConfig,
  themeTokens,
  type StorefrontConfig,
  type StorefrontSectionKey,
} from "@/features/storefront-theme/theme";
import { getMenu, getProfile, whatsAppLink } from "./api";
import { CartProvider, useCart } from "./cart";
import { CartBar, CartDrawer, ItemCard, ItemSheet } from "./components";
import type { PublicBranch, PublicMenuItem, StoreProfile } from "./types";

function formatTime(raw: string | null | undefined): string {
  if (!raw) return "";
  // Intervals arrive as "09:00:00"-style strings or full ISO timestamps.
  if (raw.includes("T")) {
    const d = new Date(raw);
    if (!Number.isNaN(d.getTime()))
      return new Intl.DateTimeFormat("en-PK", { hour: "numeric", minute: "2-digit" }).format(d);
    return raw;
  }
  return raw.slice(0, 5);
}

function branchLabel(branch: PublicBranch): string {
  const parts = [branch.address?.locality, branch.address?.city].filter(Boolean);
  return parts.length > 0 ? `${branch.name} · ${parts.join(", ")}` : branch.name;
}

/* ---- Loading skeletons -------------------------------------------------
 * These reserve the SAME space as the real storefront layout, block for
 * block, so arriving data causes ~zero layout shift (the completion
 * program's Lighthouse run measured CLS 0.579 desktop / 0.17 mobile from
 * the old generic placeholders, which reserved a fraction of the real
 * height). Dimensions are mirrored from the real components:
 * header logo h-16 (64px) + text-2xl title (32px line), hours Badge (24px),
 * contact Buttons min-h-touch (44px), search Input min-h-touch (44px),
 * category chips min-h-touch (44px) inside the sticky row's py-2,
 * section headings text-lg (28px line) with mb-3, and ItemCard rows
 * (p-3, h-24 image, name/description lines, 44px price/Add row). */

function ItemCardSkeleton() {
  return (
    <div aria-hidden className="flex gap-3 rounded-xl border border-line bg-surface p-3">
      <Skeleton className="h-24 w-24 shrink-0 rounded-lg" />
      <div className="min-w-0 flex-1">
        <Skeleton className="h-6 w-3/5" />
        <Skeleton className="mt-1 h-5 w-full" />
        <Skeleton className="mt-1 h-5 w-4/5" />
        <div className="mt-2 flex items-center justify-between gap-2">
          <Skeleton className="h-6 w-20" />
          <Skeleton className="h-11 w-24 rounded-lg" />
        </div>
      </div>
    </div>
  );
}

function MenuSkeleton() {
  return (
    <div aria-hidden>
      {/* Search — real Input is min-h-touch (44px) */}
      <Skeleton className="h-11 w-full rounded-lg" />
      {/* Category chips — real sticky row: mt-3, py-2, chips min-h-touch */}
      <div className="-mx-4 mt-3 flex gap-2 px-4 py-2">
        <Skeleton className="h-11 w-24 shrink-0 rounded-full" />
        <Skeleton className="h-11 w-28 shrink-0 rounded-full" />
        <Skeleton className="h-11 w-20 shrink-0 rounded-full" />
        <Skeleton className="h-11 w-24 shrink-0 rounded-full" />
      </div>
      {/* Two menu sections at real spacing: pt-5, heading h-7 + mb-3,
          item rows space-y-3 — enough to fill the first viewport on
          desktop as well as mobile. */}
      {[0, 1].map((section) => (
        <div key={section} className="pt-5">
          <Skeleton className="mb-3 h-7 w-40" />
          <div className="space-y-3">
            {[0, 1, 2].map((item) => (
              <ItemCardSkeleton key={item} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Whole-page placeholder while the profile loads: mirrors the real page
 *  shell (max-w-3xl, header, hours, contact, menu) instead of the generic
 *  SkeletonPage, whose four short blocks under-reserved the real height. */
function StorefrontSkeleton() {
  return (
    <main className="mx-auto max-w-3xl pb-28" role="status" aria-label="Loading">
      <div className="px-4 pt-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <Skeleton className="h-16 w-16 shrink-0 rounded-xl" />
            <div>
              <Skeleton className="h-8 w-44" />
              <Skeleton className="mt-1 h-5 w-28" />
            </div>
          </div>
          <Skeleton className="h-11 w-20 shrink-0 rounded-lg" />
        </div>
      </div>
      {/* Hours row — real block: mt-3 Badge (24px) */}
      <div className="px-4">
        <Skeleton className="mt-3 h-6 w-44 rounded-full" />
      </div>
      {/* Contact — real block: address line mt-2, buttons mt-4 at 44px */}
      <div className="px-4">
        <Skeleton className="mt-2 h-5 w-40" />
        <div className="mt-4 flex gap-2">
          <Skeleton className="h-11 flex-1 rounded-lg" />
          <Skeleton className="h-11 flex-1 rounded-lg" />
        </div>
      </div>
      <section className="px-4 pt-6">
        <MenuSkeleton />
      </section>
    </main>
  );
}

function ContactButtons({ profile, branch }: { profile: StoreProfile; branch?: PublicBranch }) {
  const { t } = useTranslation();
  const phone = branch?.phone ?? profile.phone;
  const wa = whatsAppLink(branch?.whatsAppNumber ?? profile.whatsAppNumber);
  return (
    <div className="flex flex-wrap gap-2">
      {phone ? (
        <a href={`tel:${phone}`} className="flex-1">
          <Button variant="outline" className="w-full">
            <Phone className="h-5 w-5" aria-hidden /> {t("storefront.callUs", "Call us")}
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
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const cart = useCart();
  const [search, setSearch] = useState("");
  const [selectedItem, setSelectedItem] = useState<PublicMenuItem | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const profileQuery = useQuery({
    queryKey: ["public", "profile", slug],
    queryFn: () => getProfile(slug),
  });
  const profile = profileQuery.data;

  const branch = useMemo<PublicBranch | undefined>(() => {
    if (!profile) return undefined;
    return (
      profile.branches.find((b) => b.code === branchCode) ??
      profile.branches.find((b) => b.isMain) ??
      profile.branches[0]
    );
  }, [profile, branchCode]);

  const menuQuery = useQuery({
    queryKey: ["public", "menu", slug, branch?.code ?? null],
    queryFn: () => getMenu(slug, branch?.code ?? null),
    enabled: !!profile && profile.digitalMenuEnabled,
  });
  const menu = menuQuery.data;

  const filteredSections = useMemo(() => {
    if (!menu) return [];
    const q = search.trim().toLowerCase();
    return menu.sections
      .map((s, idx) => ({ section: s, idx }))
      .map(({ section, idx }) => ({
        idx,
        section: q
          ? {
              ...section,
              items: section.items.filter(
                (item) =>
                  item.name.toLowerCase().includes(q) ||
                  (item.nameUrdu ?? "").includes(search.trim()) ||
                  (item.description ?? "").toLowerCase().includes(q),
              ),
            }
          : section,
      }))
      .filter(({ section }) => section.items.length > 0);
  }, [menu, search]);

  const lang: AppLanguage = i18n.language === "ur" ? "ur" : "en";
  const toggleLanguage = () => applyLanguage(lang === "ur" ? "en" : "ur");

  if (profileQuery.isLoading) return <StorefrontSkeleton />;
  if (profileQuery.isError || !profile) {
    return (
      <main className="mx-auto max-w-3xl p-4">
        <ErrorState
          message={t("storefront.shopNotFound", "We could not find this shop.")}
          onRetry={() => void profileQuery.refetch()}
        />
      </main>
    );
  }

  const availability = branch?.availability;
  const menuMissing =
    menuQuery.isError && menuQuery.error instanceof ApiProblem && menuQuery.error.isNotFound;

  const scrollToSection = (idx: number) => {
    document
      .getElementById(`menu-section-${idx}`)
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  // ---- Theme (Phase 8) -------------------------------------------------
  // Null theme = today's exact appearance: default tokens ARE the brand
  // tokens, and the legacy block order below is the original page order.
  const theme: StorefrontConfig | null = profile.theme ? sanitizeConfig(profile.theme) : null;
  const tokens = themeTokens(theme ?? DEFAULT_STOREFRONT_CONFIG);
  const modern = theme?.template === "modern";
  const showCover = theme ? theme.showCover : true;
  const sectionOrder: StorefrontSectionKey[] = theme
    ? orderedSections(theme)
    : ["hours", "contact", "branches", "menu"];

  const hoursBlock = branch ? (
    <div className="px-4">
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {availability ? (
          <Badge tone={availability.isOpen ? "success" : "danger"}>
            <Clock className="h-3.5 w-3.5" aria-hidden />
            {availability.isOpen ? t("common.open") : t("storefront.closedNow")}
          </Badge>
        ) : null}
        {availability?.todayIntervals && availability.todayIntervals.length > 0 ? (
          <span className="text-sm text-muted">
            {t("storefront.today", "Today")}:{" "}
            {availability.todayIntervals
              .map((i) => `${formatTime(i.opensAt)} – ${formatTime(i.closesAt)}`)
              .join(", ")}
          </span>
        ) : null}
      </div>
    </div>
  ) : null;

  const contactBlock = (
    <div className="px-4">
      {branch?.address?.city ? (
        <p className="mt-2 flex items-center gap-1 text-sm text-muted">
          <MapPin className="h-4 w-4" aria-hidden />
          {[branch.address.locality, branch.address.city].filter(Boolean).join(", ")}
        </p>
      ) : null}
      <div className="mt-4">
        <ContactButtons profile={profile} branch={branch} />
      </div>
    </div>
  );

  const branchesBlock =
    profile.branches.length > 1 ? (
      <div className="px-4">
        <nav aria-label={t("storefront.branches", "Branches")} className="mt-4">
          <p className="mb-2 text-sm font-medium text-ink">
            {t("storefront.pickBranch", "Pick your nearest branch")}
          </p>
          <div className="flex flex-wrap gap-2">
            {profile.branches.map((b) => (
              <Link
                key={b.code}
                to={`/s/${slug}/b/${b.code}`}
                className={cn(
                  "flex min-h-touch items-center rounded-lg border px-3 text-sm font-semibold",
                  b.code === branch?.code
                    ? "border-brand bg-brand-soft text-brand-deep"
                    : "border-strong bg-surface text-ink",
                )}
              >
                {branchLabel(b)}
              </Link>
            ))}
          </div>
        </nav>
      </div>
    ) : null;

  const aboutBlock = profile.descriptionFull ? (
    <section className="px-4 pt-6" aria-label={t("storefront.aboutUs", "About us")}>
      <h2 className="mb-2 text-lg font-bold text-ink">{t("storefront.aboutUs", "About us")}</h2>
      <p className="whitespace-pre-line text-base text-ink">{profile.descriptionFull}</p>
    </section>
  ) : null;

  const menuBlock = (
    <section className="px-4 pt-6">
      {!profile.digitalMenuEnabled ? (
        <div className="rounded-xl border border-line bg-surface p-5 text-center">
          <p className="text-base text-ink">
            {t(
              "storefront.noDigitalMenu",
              "This shop takes orders by phone or WhatsApp. Please call or message us.",
            )}
          </p>
        </div>
      ) : menuQuery.isLoading ? (
        <div role="status" aria-label={t("common.loading")}>
          <MenuSkeleton />
        </div>
      ) : menuMissing || (menuQuery.isError && !menu) ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-line bg-surface p-5 text-center">
            <p className="text-base text-ink">{t("storefront.menuNotReady")}</p>
          </div>
          <ContactButtons profile={profile} branch={branch} />
        </div>
      ) : menu ? (
        <>
          <div className="relative">
            <Search
              className="pointer-events-none absolute start-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted"
              aria-hidden
            />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("storefront.searchFood")}
              className="ps-10"
              aria-label={t("storefront.searchFood")}
            />
          </div>

          <div className="sticky top-0 z-30 -mx-4 mt-3 overflow-x-auto bg-warm px-4 py-2">
            <div className="flex gap-2">
              {menu.sections.map((s, idx) => (
                <button
                  key={`${s.name}-${idx}`}
                  type="button"
                  onClick={() => scrollToSection(idx)}
                  className="min-h-touch shrink-0 rounded-full border border-strong bg-surface px-4 text-sm font-semibold text-ink"
                >
                  {s.name}
                  {s.nameUrdu ? (
                    <span className="ms-1 font-urdu font-normal text-muted">
                      <bdi>{s.nameUrdu}</bdi>
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
          </div>

          {filteredSections.length === 0 ? (
            <p className="py-8 text-center text-base text-muted">
              {t("storefront.noFoodFound", "No food found. Try another word.")}
            </p>
          ) : (
            filteredSections.map(({ section, idx }) => (
                <section
                  key={`${section.name}-${idx}`}
                  id={`menu-section-${idx}`}
                  className="scroll-mt-20 pt-5"
                >
                  <h2 className="mb-3 text-lg font-bold text-ink">
                    {section.name}
                    {section.nameUrdu ? (
                      <span className="ms-2 font-urdu text-base font-normal text-muted">
                        <bdi>{section.nameUrdu}</bdi>
                      </span>
                    ) : null}
                  </h2>
                  <div className="space-y-3">
                    {section.items.map((item) => (
                      <ItemCard key={item.orderCode} item={item} onSelect={setSelectedItem} />
                    ))}
                  </div>
                </section>
            ))
          )}
        </>
      ) : null}
    </section>
  );

  const blocks: Record<StorefrontSectionKey, React.ReactNode> = {
    menu: menuBlock,
    about: aboutBlock,
    hours: hoursBlock,
    branches: branchesBlock,
    contact: contactBlock,
  };

  return (
    <main
      className="sf-root mx-auto max-w-3xl pb-28"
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
      {/* Header */}
      <header>
        {showCover && profile.coverUrl ? (
          <img
            src={profile.coverUrl}
            alt=""
            width={1200}
            height={400}
            loading="lazy"
            className="aspect-[3/1] w-full object-cover"
          />
        ) : null}
        <div
          className={modern ? "px-4 py-4 text-white" : "px-4 pt-4"}
          style={modern ? { backgroundColor: tokens.primary } : undefined}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              {profile.logoUrl ? (
                <img
                  src={profile.logoUrl}
                  alt=""
                  width={64}
                  height={64}
                  loading="lazy"
                  className={cn(
                    "aspect-square h-16 w-16 rounded-xl border object-cover",
                    modern ? "border-white/40" : "border-line",
                  )}
                />
              ) : null}
              <div>
                <h1 className={cn("text-2xl font-bold", modern ? "text-white" : "text-ink")}>
                  {profile.name}
                </h1>
                {profile.descriptionShort ? (
                  <p className={modern ? "text-sm text-white/85" : "text-sm text-muted"}>
                    {profile.descriptionShort}
                  </p>
                ) : null}
              </div>
            </div>
            <button
              type="button"
              onClick={toggleLanguage}
              className={cn(
                "flex min-h-touch shrink-0 items-center gap-1 rounded-lg border px-3 text-sm font-semibold",
                modern ? "border-white/60 text-white" : "border-strong text-ink",
              )}
            >
              <Globe className="h-4 w-4" aria-hidden />
              {lang === "ur" ? "English" : "اردو"}
            </button>
          </div>
        </div>
      </header>

      {/* Themed sections in the owner's order (legacy order when unthemed) */}
      {sectionOrder.map((key) => (
        <Fragment key={key}>{blocks[key]}</Fragment>
      ))}

      <ItemSheet
        item={selectedItem}
        open={selectedItem !== null}
        onClose={() => setSelectedItem(null)}
        onAdd={(line) => cart.add(line)}
      />
      <CartBar count={cart.count} total={cart.displayTotal} onView={() => setDrawerOpen(true)} />
      <CartDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        lines={cart.lines}
        onSetQty={cart.setQty}
        onRemove={cart.remove}
        checkoutLabel={t("storefront.checkout")}
        onCheckout={() => {
          setDrawerOpen(false);
          navigate(
            branch?.code
              ? `/s/${slug}/checkout?branch=${encodeURIComponent(branch.code)}`
              : `/s/${slug}/checkout`,
          );
        }}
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
    ? (profile.branches.find((b) => b.code === branchCode)?.code ??
      profile.branches.find((b) => b.isMain)?.code ??
      profile.branches[0]?.code ??
      null)
    : (branchCode ?? null);
  return (
    <CartProvider slug={slug} branchCode={effectiveBranchCode}>
      <StorefrontInner slug={slug} branchCode={branchCode} />
    </CartProvider>
  );
}
