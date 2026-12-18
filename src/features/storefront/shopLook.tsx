import { useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Clock, Globe, MapPin, MessageCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { Dialog } from "@/components/ui/dialog";
import {
  orderedSections,
  sanitizeConfig,
  themeCssVars,
  type StorefrontConfig,
  type StorefrontSectionKey,
} from "@/features/storefront-theme/theme";
import { whatsAppLink } from "./api";
import { branchLabel, CallLink, DirectionsLink, directionsUrl, formatIntervalTime, fullAddress, OpenDot, selectedBranchFirst, ShopLogo, statusLineOf, telHref, todayHoursLabel, upcomingSpecialLabel } from "./shopInfo";
import { weeklyHoursOf } from "./orderType";
import type { PublicBranch, StoreProfile } from "./types";
import "./storefront.css";
import { mediaSrcSet, mediaVariantUrl, resolveMediaUrl } from "@/lib/mediaUrl";

/**
 * The published shop-look config, honoured on the public pages.
 *
 * The backend serves the whole published config on the public profile
 * (StorePublicProfileDto.Theme: template, primary/accent colour,
 * showCover/showHours/showAbout/showBranches, sectionOrder) — the draft
 * never leaves the tenant plane. Every public page (shop, checkout,
 * order status, table) roots itself with shopLookRootProps so template
 * and colours apply consistently; the shop page additionally renders
 * the about/hours/branches/contact sections in the owner's chosen
 * order with the toggles applied (orderedSections drops hidden ones).
 */

export function shopLookOf(profile: StoreProfile | null | undefined): StorefrontConfig {
  return sanitizeConfig(profile?.theme);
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
  if (!config.showCover || !profile?.coverUrl || config.template !== "classic") return null;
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
  if (config.template !== "modern" || !config.showCover || !profile?.coverUrl) return undefined;
  return {
    backgroundImage: `linear-gradient(rgb(0 0 0 / 0.3), rgb(0 0 0 / 0.3)), linear-gradient(130deg, color-mix(in srgb, var(--sf-deep) 93%, transparent), color-mix(in srgb, var(--sf-primary) 86%, transparent)), url("${mediaVariantUrl(profile.coverUrl, 1200)}")`,
    backgroundSize: "cover",
    backgroundPosition: "center",
  };
}

/** E-12: ONE footer for every shop page (menu, Hours/Contact/Branches,
 *  checkout, order status, table) — selected-branch address, Call that
 *  dials the configured PHONE (WhatsApp number only as last fallback,
 *  and WhatsApp itself as its own separate link), today's status +
 *  Opening hours, About/Contact, and Privacy/Terms reachable from the
 *  shop. Every fact hides when unconfigured; nothing is invented.
 *  Privacy/Terms are same-host routes (default recorded for custom
 *  domains — the platform legal pages, draft banner intact). */
export function ShopFooter({
  profile,
  branch,
  menuSections,
}: {
  profile: StoreProfile | null | undefined;
  branch?: PublicBranch | null;
  /** Menu-page shortcuts, kept where the menu itself is on the page. */
  menuSections?: { label: string; href: string }[];
}) {
  if (!profile) return null;
  const slug = profile.slug;
  const address = fullAddress(branch ?? undefined);
  const callPhone =
    branch?.phone ?? profile.phone ?? branch?.whatsAppNumber ?? profile.whatsAppNumber ?? null;
  const wa = whatsAppLink(branch?.whatsAppNumber ?? profile.whatsAppNumber);
  const status = branch ? statusLineOf(branch) : null;
  const hasAbout = Boolean(profile.descriptionFull?.trim() || profile.descriptionShort?.trim());
  const linkClass =
    "inline-flex min-h-touch items-center gap-1.5 rounded-control px-2 text-sm font-bold underline-offset-4 transition hover:underline";
  return (
    <footer className="sf-shop-footer mt-8">
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-7">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <ShopLogo
              logoUrl={profile.logoUrl}
              name={profile.name}
              className="h-11 w-11 shrink-0 rounded-card object-cover ring-1 ring-white/20"
              fallbackClassName="flex h-11 w-11 shrink-0 items-center justify-center rounded-card bg-white/15 text-lg font-extrabold"
            />
            <div className="min-w-0">
              <p className="truncate text-lg font-extrabold tracking-tight">{profile.name}</p>
              {profile.descriptionShort ? (
                <p className="truncate text-sm text-white/90">{profile.descriptionShort}</p>
              ) : null}
            </div>
          </div>
          {menuSections && menuSections.length > 0 ? (
            <nav
              className="flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              aria-label="Menu shortcuts"
            >
              {menuSections.map((section) => (
                <a key={section.href} href={section.href} className={`${linkClass} shrink-0 whitespace-nowrap px-3`}>
                  {section.label}
                </a>
              ))}
            </nav>
          ) : null}
        </div>

        <div className="mt-4 flex flex-col gap-1 text-sm text-white/95">
          {address ? (
            <p className="flex items-start gap-2">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>
                {branch ? <span className="font-bold text-white">{branch.name} · </span> : null}
                {address}
              </span>
            </p>
          ) : null}
          {status ? (
            <p className="flex items-center gap-2">
              <Clock className="h-4 w-4 shrink-0" aria-hidden />
              <span>{status}</span>
            </p>
          ) : null}
        </div>

        <nav className="mt-2 flex flex-wrap items-center gap-x-1" aria-label="Shop">
          {callPhone ? (
            <a href={telHref(callPhone) ?? undefined} className={linkClass}>
              Call {callPhone}
            </a>
          ) : null}
          {wa ? (
            <a href={wa} target="_blank" rel="noreferrer" className={linkClass}>
              <MessageCircle className="h-4 w-4" aria-hidden /> Message on WhatsApp
            </a>
          ) : null}
          {branch ? <ViewHoursButton branch={branch} className={linkClass} /> : null}
          {directionsUrl(branch) ? (
            <a href={directionsUrl(branch) ?? undefined} target="_blank" rel="noreferrer" className={linkClass}>
              Directions
            </a>
          ) : null}
          {hasAbout ? (
            <Link to={`/s/${slug}#shop-about`} className={linkClass}>
              About
            </Link>
          ) : null}
          <Link to={`/s/${slug}/contact`} className={linkClass}>
            Contact
          </Link>
          <Link to="/privacy" className={linkClass}>
            Privacy
          </Link>
          <Link to="/terms" className={linkClass}>
            Terms
          </Link>
        </nav>

        <div className="mt-4 flex flex-col items-center justify-between gap-1 border-t border-white/15 pt-4 text-sm text-white/85 sm:flex-row">
          <p>© {new Date().getFullYear()} {profile.name}</p>
          <p>
            Powered by <span className="font-bold text-white">Dastarkhwan</span>
          </p>
        </div>
      </div>
    </footer>
  );
}

/** Journey pages (checkout / status / table) use the same one footer. */
export function ShopJourneyFooter({
  profile,
  branch,
}: {
  profile: StoreProfile | null | undefined;
  branch?: PublicBranch | null;
}) {
  return <ShopFooter profile={profile} branch={branch} />;
}

function SectionCard({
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
    <SectionCard id="shop-about" title={`About ${profile.name}`}>
      <p className="whitespace-pre-line text-base leading-relaxed text-ink">{text}</p>
    </SectionCard>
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

/** "View hours" trigger + compact popup. Hides when the branch
 *  publishes no hours truth at all (configured-only). */
export function ViewHoursButton({
  branch,
  className,
}: {
  branch: PublicBranch;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  if (!branch.availability && !branch.weeklyHours) return null;
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        View hours
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Opening hours" size="sm" compact>
        <WeeklyHours branch={branch} />
      </Dialog>
    </>
  );
}

function HoursSection({ branch }: { branch: PublicBranch }) {
  const status = statusLineOf(branch);
  if (!status && !branch.weeklyHours) return null;
  // Compact status + View Hours popup only — no timetable on the page
  // (owner 2026-12-17 20:03).
  return (
    <SectionCard id="shop-hours" title="Opening hours">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {status ? (
          <p className="flex items-center gap-2 text-base font-bold text-ink">
            {branch.availability ? <OpenDot open={branch.availability.isOpen} /> : null}
            <Clock className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden />
            {status}
            <span className="font-medium text-muted">· {branch.name}</span>
          </p>
        ) : null}
        <ViewHoursButton
          branch={branch}
          className="inline-flex min-h-touch items-center rounded-control border border-strong bg-surface px-4 text-base font-extrabold text-ink transition hover:bg-brand-soft"
        />
      </div>
    </SectionCard>
  );
}

function BranchesSection({
  slug,
  branches,
  currentCode,
}: {
  slug: string;
  branches: PublicBranch[];
  currentCode?: string | null;
}) {
  if (branches.length === 0) return null;
  return (
    <SectionCard id="shop-branches" title="Our branches">
      <ul className="grid gap-2 sm:grid-cols-2">
        {selectedBranchFirst(branches, currentCode).map((b) => {
          const current = b.code === currentCode;
          const status = statusLineOf(b);
          return (
            <li key={b.code}>
              <Link
                to={`/s/${slug}/b/${b.code}`}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "flex min-h-touch flex-col justify-center gap-0.5 rounded-card border px-4 py-3 transition active:scale-[0.99]",
                  current
                    ? "border-brand bg-brand-soft"
                    : "border-line bg-surface hover:border-brand",
                )}
              >
                <span className="flex items-center gap-2 text-base font-extrabold text-ink">
                  <MapPin className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden />
                  {branchLabel(b)}
                </span>
                {current ? (
                  <span className="ps-7 text-sm font-bold text-brand-deep">You are looking at this branch</span>
                ) : status ? (
                  <span className="ps-7 text-sm font-medium text-muted">{status}</span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </SectionCard>
  );
}

function ContactSection({
  profile,
  branch,
}: {
  profile: StoreProfile;
  branch?: PublicBranch;
}) {
  const address = fullAddress(branch);
  // Same fallback as the journey footer: branch number first, then the
  // shop's own — a branch with no phone must not hide the shop's.
  const phone = branch?.phone ?? profile.phone ?? null;
  const wa = whatsAppLink(branch?.whatsAppNumber ?? profile.whatsAppNumber);
  if (!address && !phone && !wa && !profile.websiteUrl) return null;
  return (
    <SectionCard id="shop-contact" title="Find us">
      {address ? (
        <p className="flex items-start gap-2 text-base text-ink">
          <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-brand-deep" aria-hidden />
          <span>
            {branch ? <span className="block font-bold">{branch.name}</span> : null}
            {address}
          </span>
        </p>
      ) : null}
      {profile.websiteUrl ? (
        <p className="mt-2">
          <a
            href={profile.websiteUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-touch items-center gap-2 text-base font-bold text-brand-deep underline"
          >
            <Globe className="h-5 w-5" aria-hidden /> {profile.websiteUrl.replace(/^https?:\/\//, "")}
          </a>
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <CallLink phone={phone} className="min-h-touch lg:min-h-10 px-5" />
        <DirectionsLink branch={branch} className="min-h-touch lg:min-h-10 px-5" />
        {wa ? (
          <a
            href={wa}
            target="_blank"
            rel="noreferrer"
            className="flex min-h-touch lg:min-h-10 items-center justify-center gap-2 rounded-control border border-strong bg-surface px-5 py-2.5 text-base font-extrabold text-ink transition hover:bg-brand-soft active:scale-95"
          >
            <MessageCircle className="h-5 w-5" aria-hidden /> WhatsApp us
          </a>
        ) : null}
      </div>
    </SectionCard>
  );
}

/**
 * The non-menu shop sections in the owner's published order. The menu
 * section itself is rendered by the shop page (it owns cart/location
 * state); this renders about/hours/branches/contact around it via the
 * `menu` slot so sectionOrder is honoured as one sequence.
 */
export function ShopSections({
  config,
  slug,
  profile,
  branch,
  branches,
  menu,
}: {
  config: StorefrontConfig;
  slug: string;
  profile: StoreProfile;
  branch?: PublicBranch;
  branches: PublicBranch[];
  menu: ReactNode;
}) {
  const renderers: Record<StorefrontSectionKey, ReactNode> = {
    menu,
    about: <AboutSection profile={profile} />,
    hours: branch ? <HoursSection branch={branch} /> : null,
    branches: <BranchesSection slug={slug} branches={branches} currentCode={branch?.code} />,
    contact: <ContactSection profile={profile} branch={branch} />,
  };
  return (
    <>
      {orderedSections(config).map((key) => (
        <div key={key} data-shop-section-order={key}>
          {renderers[key]}
        </div>
      ))}
    </>
  );
}
