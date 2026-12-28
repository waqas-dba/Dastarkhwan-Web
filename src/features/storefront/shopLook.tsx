import { useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Clock, Mail, Megaphone, MessageCircle, Phone } from "lucide-react";
import { cn } from "@/lib/utils";
import { Dialog } from "@/components/ui/dialog";
import {
  orderedSections,
  sanitizeConfig,
  themeCssVars,
  type StorefrontConfig,
  type StorefrontSectionKey,
} from "@/features/storefront-theme/theme";
import { branchLabel, formatIntervalTime, OpenDot, ShopLogo, statusLineOf, telHref, todayHoursLabel, upcomingSpecialLabel } from "./shopInfo";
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
  return {
    backgroundImage: `linear-gradient(rgb(0 0 0 / 0.3), rgb(0 0 0 / 0.3)), linear-gradient(130deg, color-mix(in srgb, var(--sf-deep) 93%, transparent), color-mix(in srgb, var(--sf-primary) 86%, transparent)), url("${mediaVariantUrl(profile.coverUrl, 1200)}")`,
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
}: {
  profile: StoreProfile | null | undefined;
  branch?: PublicBranch | null;
  branchLabelKind?: "your" | "name";
}) {
  if (!profile) return null;
  const config = shopLookOf(profile);
  const linkClass =
    "inline-flex min-h-touch items-center rounded-control px-0.5 text-label font-bold underline-offset-4 hover:underline sm:text-sm lg:min-h-10";
  const status = branch ? statusLineOf(branch) : null;
  // Branch-own numbers preferred, shop fallback labelled as the
  // shop's in the aria-label (mirroring the branch rows; visible text
  // stays "Call"/"WhatsApp" for packing and starts the accessible
  // name). An undialable/unusable branch number falls back too.
  const branchPhone = branch && telHref(branch.phone) ? branch.phone : null;
  const callPhone = branch ? (branchPhone ?? profile.phone ?? null) : null;
  const callHref = telHref(callPhone);
  const branchWhatsApp =
    branch && whatsAppContactLink(branch.whatsAppNumber) ? branch.whatsAppNumber : null;
  const whatsAppNumber = branch ? (branchWhatsApp ?? profile.whatsAppNumber ?? null) : null;
  const whatsAppHref = whatsAppContactLink(whatsAppNumber);
  // Compact packing (QA P2-2): identity + branch facts flow as one
  // text block that wraps in ~2 lines on a phone; the information
  // links and branch actions then pack into shared wrapping rows
  // (nav/actions wrappers are display:contents so their items pack
  // together instead of stacking as blocks), then the © line —
  // instead of seven stacked rows. Every interactive target stays
  // >=44px up to 1023px (40px floor at lg). The footer hours trigger
  // is labelled "Hours" (clock icon + word) to fit the packed row;
  // hero/branch rows keep "Opening hours".
  return (
    <footer className="sf-shop-footer mt-6">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-0.5 px-2 py-1.5 sm:px-7 sm:py-2">
        <p className="min-w-0 flex-1 basis-full py-0.5 text-sm leading-snug sm:basis-56">
          <ShopLogo logoUrl={profile.logoUrl} name={profile.name} className="me-2 inline-block h-6 w-6 rounded-card object-cover align-middle ring-1 ring-white/20" fallbackClassName="me-2 inline-flex h-6 w-6 items-center justify-center rounded-card bg-white/15 align-middle text-xs font-extrabold" />
          <span className="font-extrabold">{profile.name}</span>
          {branch ? (
            <>
              {" · "}
              <span className="font-bold">
                {branchLabelKind === "your" ? `Your branch: ${branchLabel(branch)}` : branchLabel(branch)}
              </span>
              {status ? (
                <span className="text-white/90">
                  {" · "}
                  {branch.availability ? (
                    <span className="me-1.5 inline-block align-middle">
                      <OpenDot open={branch.availability.isOpen} />
                    </span>
                  ) : null}
                  {status}
                </span>
              ) : null}
            </>
          ) : null}
        </p>
        <nav className="contents" aria-label="Shop information">
          <Link to={`/s/${profile.slug}/contact`} className={linkClass}>Contact</Link>
          <Link to={`/s/${profile.slug}/branches`} className={linkClass}>Branches</Link>
          {profile.hasPublishedPrivacyPolicy ? (
            <Link to={`/s/${profile.slug}/privacy`} className={linkClass}>Privacy</Link>
          ) : null}
          {profile.hasPublishedOrderingTerms ? (
            <Link to={`/s/${profile.slug}/ordering-terms`} className={linkClass}>Ordering Terms</Link>
          ) : null}
        </nav>
        {branch ? (
          <div className="contents">
            {config.showHours ? (
              <ViewHoursButton
                branch={branch}
                icon
                label="Hours"
                className="inline-flex min-h-touch items-center gap-1 rounded-control px-0.5 text-label font-bold text-white/90 underline-offset-4 hover:text-white hover:underline sm:text-sm lg:min-h-10"
              />
            ) : null}
            {callHref && callPhone ? (
              <a
                href={callHref}
                aria-label={branchPhone ? `Call ${callPhone}` : `Call the shop ${callPhone}`}
                className={linkClass}
              >
                <Phone className="me-1 h-4 w-4" aria-hidden />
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
                className={linkClass}
              >
                <MessageCircle className="me-1 h-4 w-4" aria-hidden />
                WhatsApp
              </a>
            ) : null}
          </div>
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
        <p className="w-full py-0.5 text-xs leading-tight text-white/85">© {new Date().getFullYear()} {profile.name} · Powered by <span className="font-bold text-white">Dastarkhwan</span></p>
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
}: {
  profile: StoreProfile | null | undefined;
  branch?: PublicBranch | null;
  branchLabelKind?: "your" | "name";
}) {
  return <ShopFooter profile={profile} branch={branch} branchLabelKind={branchLabelKind} />;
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

function AboutSection({ profile }: { profile: StoreProfile }) {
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
export function WeeklyHours({ branch }: { branch: PublicBranch }) {
  const status = statusLineOf(branch);
  const rows = weeklyHoursOf(branch, formatIntervalTime);
  return (
    <div>
      {status ? (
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

/** Render menu and optional About in the saved order. The location gate and
 * location control remain the sole branch-selection experience. */
export function ShopSections({
  config,
  profile,
  menu,
}: {
  config: StorefrontConfig;
  profile: StoreProfile;
  menu: ReactNode;
}) {
  const renderers: Partial<Record<StorefrontSectionKey, ReactNode>> = {
    menu,
    about: <AboutSection profile={profile} />,
  };
  return (
    <>
      {orderedSections(config).map((key) => (
        <div key={key} data-shop-section-order={key}>
          {renderers[key] ?? null}
        </div>
      ))}
    </>
  );
}
