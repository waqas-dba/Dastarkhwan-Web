import { useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useShopRoute } from "./shopRoute";
import { Clock, Mail, Megaphone, MessageCircle, Phone } from "lucide-react";
import { cn } from "@/lib/utils";
import { Dialog } from "@/components/ui/dialog";
import {
  sanitizeConfig,
  themeCssVars,
  type StorefrontConfig,
} from "@/features/storefront-theme/theme";
import { areaOf, formatIntervalTime, OpenDot, ShopLogo, statusLineOf, telHref, todayHoursLabel, upcomingSpecialLabel } from "./shopInfo";
import { money } from "@/lib/format";
import { whatsAppContactLink } from "@/lib/whatsapp";
import { weeklyHoursOf } from "./orderType";
import type { PublicBranch, StoreProfile } from "./types";
import "./storefront.css";
import { mediaSrcSet, mediaVariantUrl, resolveMediaUrl } from "@/lib/mediaUrl";

/**
 * The published shop-look config, honoured on the public pages.
 *
 * The backend serves the whole published config on the public profile
 * (StorePublicProfileDto.Theme: v, template, primary/accent colour,
 * showHours/showAbout, Menu/About order) — the draft
 * never leaves the tenant plane. Every public page (shop, checkout,
 * order status, table) roots itself with shopLookRootProps so template
 * and colours apply consistently; the shop page additionally renders
 * the about/hours/branches/contact sections in the owner's chosen
 * order with the toggles applied (orderedSections drops hidden ones).
 */

export function shopLookOf(profile: StoreProfile | null | undefined): StorefrontConfig {
  return sanitizeConfig(profile?.theme);
}

/** v6 configured-only gates: the Hours page/link exists only when the
 *  owner shows hours AND at least one branch publishes a weekly
 *  timetable; the About page/link only when the owner shows About AND
 *  about text is set. Unconfigured = absent everywhere, never a dead
 *  link or an empty page. */
export function hoursConfigured(profile: StoreProfile | null | undefined): boolean {
  if (!profile || !shopLookOf(profile).showHours) return false;
  return profile.branches.some((b) => (b.weeklyHours?.days?.length ?? 0) > 0);
}

export function aboutConfigured(profile: StoreProfile | null | undefined): boolean {
  if (!profile || !shopLookOf(profile).showAbout) return false;
  return !!(profile.descriptionFull?.trim() || profile.descriptionShort?.trim());
}

/** Configured social links only, plain words (never icon-only). */
export function socialLinksOf(
  profile: Pick<StoreProfile, "facebookUrl" | "instagramUrl" | "tiktokUrl" | "youtubeUrl"> | null | undefined,
): { label: string; href: string }[] {
  if (!profile) return [];
  const rows: [string, string | null | undefined][] = [
    ["Facebook", profile.facebookUrl],
    ["Instagram", profile.instagramUrl],
    ["TikTok", profile.tiktokUrl],
    ["YouTube", profile.youtubeUrl],
  ];
  return rows
    .filter(([, href]) => !!href?.trim())
    .map(([label, href]) => ({ label, href: href!.trim() }));
}

/** The owner's message for customers. The server projects it only
 *  while enabled + unexpired; the enabled/ends legs are re-checked
 *  here defensively when present. It is a message, never a status —
 *  the open/closed pill stays exactly as availability says. */
export function announcementOf(
  profile: StoreProfile | null | undefined,
  now: Date = new Date(),
): string | null {
  const text = profile?.announcementText?.trim();
  if (!text) return null;
  if (profile?.announcementEnabled === false) return null;
  if (profile?.announcementEndsAtUtc) {
    const ends = Date.parse(profile.announcementEndsAtUtc);
    // At the stop instant it is already off (mirrors the backend).
    if (Number.isFinite(ends) && now.getTime() >= ends) return null;
  }
  // 80 code units, never splitting a surrogate pair (emoji) in half.
  const cut = text.slice(0, 80);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

export function ShopAnnouncement({ profile }: { profile: StoreProfile | null | undefined }) {
  const text = announcementOf(profile);
  if (!text) return null;
  return (
    <p
      role="note"
      data-shop-announcement
      className="mx-auto mt-3 flex w-full max-w-6xl items-center gap-2 px-4 text-sm font-bold text-brand-deep sm:px-6"
    >
      <span className="flex w-full items-center gap-2 rounded-card bg-brand-soft px-3 py-2.5">
        <Megaphone className="h-5 w-5 shrink-0" aria-hidden />
        {text}
      </span>
    </p>
  );
}

/** Root props every public page spreads on its <main className="sf-root">. */
export function shopLookRootProps(profile: StoreProfile | null | undefined): {
  "data-template": StorefrontConfig["template"];
  style: CSSProperties;
} {
  const config = shopLookOf(profile);
  return {
    "data-template": config.template,
    style: themeCssVars(config) as CSSProperties,
  };
}

/** Classic journey pages get a cover strip above the masthead band when
 *  the owner shows the cover and has one; Modern folds the cover into
 *  the header background instead (journeyHeaderStyle). showCover off =
 *  no cover anywhere, exactly as published. */
export function ShopCoverStrip({
  profile,
  config,
}: {
  profile: StoreProfile | null | undefined;
  config: StorefrontConfig;
}) {
  if (profile?.showCover === false || !profile?.coverUrl || config.template !== "classic") return null;
  return (
    <div aria-hidden className="h-24 w-full overflow-hidden sm:h-32">
      <img src={resolveMediaUrl(profile.coverUrl) ?? undefined} srcSet={mediaSrcSet(profile.coverUrl)} sizes="100vw" width={1200} height={400} alt="" decoding="async" className="h-full w-full object-cover" referrerPolicy="no-referrer" />
    </div>
  );
}

/** Modern journey header background: the shop's cover under a deep
 *  overlay when shown, else the themed pattern from storefront.css.
 *  Q-12b review fix: a 30% black scrim sits over the colour overlay.
 *  Colour alone failed AA for the header's small text on a bright
 *  cover (worst allowlist colour, teal primary at 86% over pure
 *  white: white/85 text 3.5:1, white/75 3.1:1). With the scrim the
 *  worst case over a pure-white cover is white/75 at ~4.9:1 and the
 *  bg-white/15 badge at ~5.0:1 — every small-text variant >=4.5:1
 *  for every allowlist colour (pinned by the bright-cover test). */
export function journeyHeaderStyle(
  profile: StoreProfile | null | undefined,
  config: StorefrontConfig,
): CSSProperties | undefined {
  if (config.template !== "modern" || profile?.showCover === false || !profile?.coverUrl) return undefined;
  // v6 solid only: the cover is darkened by blending it with the
  // shop's deep colour (multiply), which keeps white header text AA
  // over even a pure-white cover without any gradient layer.
  return {
    backgroundImage: `url("${mediaVariantUrl(profile.coverUrl, 1200)}")`,
    backgroundColor: "color-mix(in srgb, var(--sf-deep) 88%, black)",
    backgroundBlendMode: "multiply",
    backgroundSize: "cover",
    backgroundPosition: "center",
  };
}

/**
 * Compact shared footer (all five shop surfaces). Identity + shop
 * information links always; branch facts only where the page already
 * knows the branch — menu/info pass the customer's saved branch
 * (labelled "Your branch"), checkout/order-status pass the order's
 * branch and table passes the table's branch (named only, never
 * "Your branch", never a guessed main branch). No branch = identity,
 * links and © only. No new query: the profile is already loaded on
 * every consumer.
 *
 * Legal links are this SHOP's own published policies only (owner
 * hybrid ruling 2026-12-21, checkpoint wins): "Privacy" and
 * "Ordering Terms" appear only when the shop has published that
 * policy (profile flags), linking the shop policy pages — an
 * unpublished policy is never linked, and the platform's legal
 * pages are not re-added here. "Powered by Dastarkhwan" stays
 * unconditional plain text.
 */
export function ShopFooter({
  profile,
  branch,
  branchLabelKind = "name",
  hideDeliveryFee = false,
}: {
  profile: StoreProfile | null | undefined;
  branch?: PublicBranch | null;
  branchLabelKind?: "your" | "name";
  /** Table QR: no delivery fee exists for a table order. */
  hideDeliveryFee?: boolean;
}) {
  const { base } = useShopRoute();
  if (!profile) return null;
  // v6 compact footer: one row — small identity | Hours / Branches /
  // Contact / About / Policies links | Call / WhatsApp actions — then
  // one bottom line (open status · branch, area, city · delivery fee)
  // with copyright + Powered by Dastarkhwan. Saffron top border in
  // storefront.css. Everything configured-only: Hours/About/policies/
  // Call/WhatsApp/email/socials exist only when set up; branch facts
  // only where the page already knows the branch (never guessed).
  const linkClass =
    "inline-flex min-h-touch items-center rounded-control px-2 text-sm font-semibold underline-offset-4 hover:underline lg:min-h-10";
  const actionClass =
    "inline-flex min-h-touch items-center gap-1.5 rounded-control border border-white/40 px-3 text-sm font-semibold underline-offset-4 hover:bg-white/10 hover:underline lg:min-h-10";
  const branchPhone = branch && telHref(branch.phone) ? branch.phone : null;
  const callPhone = branchPhone ?? profile.phone ?? null;
  const callHref = telHref(callPhone);
  const branchWhatsApp =
    branch && whatsAppContactLink(branch.whatsAppNumber) ? branch.whatsAppNumber : null;
  const whatsAppNumber = branchWhatsApp ?? profile.whatsAppNumber ?? null;
  const whatsAppHref = whatsAppContactLink(whatsAppNumber);
  const status = branch?.availability
    ? branch.availability.isOpen
      ? "Open now"
      : "Closed now"
    : null;
  const area = branch ? areaOf(branch) : "";
  const fee =
    !hideDeliveryFee && branch?.deliveryFeeAmount != null
      ? branch.deliveryFeeAmount === 0
        ? "No delivery fee"
        : `Delivery fee ${money(branch.deliveryFeeAmount, profile.currency)}`
      : null;
  const bottomFacts = [
    status,
    branch
      ? `${branchLabelKind === "your" ? "Your branch: " : ""}${branch.name}${area ? `, ${area}` : ""}`
      : null,
    fee,
  ].filter(Boolean);
  return (
    <footer className="sf-shop-footer mt-6">
      <div className="mx-auto max-w-6xl px-4 py-3 sm:px-6">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <p className="flex min-w-0 items-center gap-2 text-sm">
            <ShopLogo logoUrl={profile.logoUrl} name={profile.name} className="h-7 w-7 shrink-0 rounded-card object-cover ring-1 ring-white/20" fallbackClassName="flex h-7 w-7 shrink-0 items-center justify-center rounded-card bg-white/15 text-xs font-semibold" />
            <span className="min-w-0">
              <span className="block truncate font-semibold">{profile.name}</span>
              <span className="block text-xs text-white/85">Pay cash</span>
            </span>
          </p>
          <nav className="flex flex-wrap items-center" aria-label="Shop information">
            {hoursConfigured(profile) ? (
              <Link to={`${base}/hours`} className={linkClass}>Hours</Link>
            ) : null}
            <Link to={`${base}/branches`} className={linkClass}>Branches</Link>
            <Link to={`${base}/contact`} className={linkClass}>Contact</Link>
            {aboutConfigured(profile) ? (
              <Link to={`${base}/about`} className={linkClass}>About</Link>
            ) : null}
            {profile.hasPublishedPrivacyPolicy ? (
              <Link to={`${base}/privacy`} className={linkClass}>Privacy</Link>
            ) : null}
            {profile.hasPublishedOrderingTerms ? (
              <Link to={`${base}/ordering-terms`} className={linkClass}>Ordering Terms</Link>
            ) : null}
            {profile.email?.trim() ? (
              <a href={`mailto:${profile.email.trim()}`} className={linkClass}>
                <Mail className="me-1 h-4 w-4" aria-hidden />
                Email
              </a>
            ) : null}
            {socialLinksOf(profile).map((link) => (
              <a key={link.label} href={link.href} target="_blank" rel="noreferrer" className={linkClass}>
                {link.label}
              </a>
            ))}
          </nav>
          {callHref || whatsAppHref ? (
            <div className="ms-auto flex flex-wrap items-center gap-2">
              {callHref && callPhone ? (
                <a
                  href={callHref}
                  aria-label={branchPhone ? `Call ${callPhone}` : `Call the shop ${callPhone}`}
                  className={actionClass}
                >
                  <Phone className="h-4 w-4" aria-hidden />
                  Call
                </a>
              ) : null}
              {whatsAppHref && whatsAppNumber ? (
                <a
                  href={whatsAppHref}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={
                    branchWhatsApp
                      ? `WhatsApp ${whatsAppNumber}`
                      : `WhatsApp the shop ${whatsAppNumber}`
                  }
                  className={actionClass}
                >
                  <MessageCircle className="h-4 w-4" aria-hidden />
                  WhatsApp
                </a>
              ) : null}
            </div>
          ) : null}
        </div>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5 border-t border-white/15 pt-2 text-xs text-white/85">
          <p className="flex min-w-0 flex-wrap items-center gap-x-1.5">
            {branch?.availability ? <OpenDot open={branch.availability.isOpen} /> : null}
            <span>{bottomFacts.length > 0 ? bottomFacts.join(" · ") : profile.name}</span>
          </p>
          <p>
            © {new Date().getFullYear()} {profile.name} · Powered by{" "}
            <span className="font-semibold text-white">Dastarkhwan</span>
          </p>
        </div>
      </div>
    </footer>
  );
}

/** Journey pages (checkout / status / table) use the same one footer,
 *  passing their own branch (order branch / table branch, name only). */
export function ShopJourneyFooter({
  profile,
  branch,
  branchLabelKind,
  hideDeliveryFee,
}: {
  profile: StoreProfile | null | undefined;
  branch?: PublicBranch | null;
  branchLabelKind?: "your" | "name";
  hideDeliveryFee?: boolean;
}) {
  return <ShopFooter profile={profile} branch={branch} branchLabelKind={branchLabelKind} hideDeliveryFee={hideDeliveryFee} />;
}

function ShopSectionCard({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      data-shop-section={id.replace("shop-", "")}
      aria-labelledby={`${id}-title`}
      className="sf-info-card mt-6 rounded-card border border-line bg-surface p-4 shadow-card sm:p-5"
    >
      <h2 id={`${id}-title`} className="sf-section-title text-xl font-extrabold tracking-tight text-ink">
        {title}
      </h2>
      <div className="mt-3">{children}</div>
    </section>
  );
}

export function AboutSection({ profile }: { profile: StoreProfile }) {
  const text = profile.descriptionFull?.trim() || profile.descriptionShort?.trim();
  if (!text) return null;
  return (
    <ShopSectionCard id="shop-about" title={`About ${profile.name}`}>
      <p className="whitespace-pre-line text-base leading-relaxed text-ink">{text}</p>
    </ShopSectionCard>
  );
}

/** ONE reusable weekly-hours view (owner 2026-12-17 20:03: no
 *  timetable page/route/nav — hours live in this compact popup,
 *  shared by menu and footer). Backend authoritative: status and
 *  today's row come from the availability verdict (special override /
 *  overnight spill), other days from the regular week, all read in
 *  branch time. */
export function WeeklyHours({ branch, hideStatus = false }: { branch: PublicBranch; hideStatus?: boolean }) {
  const status = statusLineOf(branch);
  const rows = weeklyHoursOf(branch, formatIntervalTime);
  return (
    <div>
      {status && !hideStatus ? (
        <p className="flex items-center gap-2 text-base font-bold text-ink">
          {branch.availability ? <OpenDot open={branch.availability.isOpen} /> : null}
          <Clock className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden />
          {status}
          <span className="font-medium text-muted">· {branch.name}</span>
        </p>
      ) : null}
      {rows ? (
        <dl className="mt-3 divide-y divide-line">
          {rows.map((row) => (
            <div
              key={row.dayLabel}
              className={cn(
                "flex items-center justify-between gap-3 rounded-control px-2 py-2 text-base",
                row.isToday ? "bg-brand-soft font-extrabold text-ink" : "text-ink",
              )}
            >
              <dt>
                {row.dayLabel}
                {row.isToday ? <span className="ms-2 text-sm font-bold text-brand-deep">Today</span> : null}
                {row.todayNote ? (
                  <span className="block text-sm font-semibold text-muted">{row.todayNote}</span>
                ) : null}
              </dt>
              <dd className={row.isClosed ? "text-end font-semibold text-muted" : "text-end"}>
                {row.hoursLabel}
              </dd>
            </div>
          ))}
        </dl>
      ) : todayHoursLabel(branch) ? (
        <p className="mt-2 text-base text-ink">{todayHoursLabel(branch)}</p>
      ) : (
        <p className="mt-2 text-base text-muted">
          Opening hours are not published for this branch yet. Please call the shop to ask.
        </p>
      )}
      {upcomingSpecialLabel(branch) ? (
        <p className="mt-2 text-base font-semibold text-ink">{upcomingSpecialLabel(branch)}</p>
      ) : null}
    </div>
  );
}

/** Hero hours trigger + compact popup. Hides when the branch
 *  publishes no hours truth at all (configured-only). */
export function ViewHoursButton({
  branch,
  className,
  label = "Opening hours",
  icon = false,
  ariaLabel,
}: {
  branch: PublicBranch;
  className?: string;
  label?: string;
  /** Accessible name when several triggers share a page (branch
   *  rows); must start with the visible label. */
  ariaLabel?: string;
  /** Clock icon before the word (footer / info rows; hero keeps its
   *  locked word-only trigger). */
  icon?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  if (!branch.availability && !branch.weeklyHours) return null;
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-label={ariaLabel}
        className={className}
        onClick={() => {
          const root = triggerRef.current?.closest(".sf-root");
          setPortalTarget(root instanceof HTMLElement ? root : document.body);
          setOpen(true);
        }}
      >
        {icon ? <Clock className="h-4 w-4 shrink-0" aria-hidden /> : null}
        {label}
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Opening Hours" size="sm" compact mobileSheet portalTarget={portalTarget}>
        <WeeklyHours branch={branch} />
      </Dialog>
    </>
  );
}

/** v6: the menu page is menu only — About is its own info page
 *  (/s/:slug/about, linked from footer/menu when configured), never a
 *  section at the end of the menu. The published section order no
 *  longer moves About into the menu. */
export function ShopSections({
  menu,
}: {
  config?: StorefrontConfig;
  profile?: StoreProfile;
  menu: ReactNode;
}) {
  return <div data-shop-section-order="menu">{menu}</div>;
}
