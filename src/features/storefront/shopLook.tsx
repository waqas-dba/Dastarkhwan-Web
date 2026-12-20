import { useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Clock } from "lucide-react";
import { cn } from "@/lib/utils";
import { Dialog } from "@/components/ui/dialog";
import {
  orderedSections,
  sanitizeConfig,
  themeCssVars,
  type StorefrontConfig,
  type StorefrontSectionKey,
} from "@/features/storefront-theme/theme";
import { formatIntervalTime, OpenDot, ShopLogo, statusLineOf, todayHoursLabel, upcomingSpecialLabel } from "./shopInfo";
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

/** Compact shared footer. Store facts stay in the selected-location control
 * and hero; Contact remains reachable without repeating details on the menu. */
export function ShopFooter({ profile }: { profile: StoreProfile | null | undefined }) {
  if (!profile) return null;
  const linkClass = "inline-flex min-h-touch items-center rounded-control px-2 text-sm font-bold underline-offset-4 hover:underline";
  return (
    <footer className="sf-shop-footer mt-6">
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-7">
        <div className="flex min-w-0 items-center gap-2">
          <ShopLogo logoUrl={profile.logoUrl} name={profile.name} className="h-8 w-8 shrink-0 rounded-card object-cover ring-1 ring-white/20" fallbackClassName="flex h-8 w-8 shrink-0 items-center justify-center rounded-card bg-white/15 text-sm font-extrabold" />
          <p className="truncate text-sm font-extrabold">{profile.name}</p>
        </div>
        <nav className="flex flex-wrap items-center gap-x-1" aria-label="Shop information">
          <Link to={`/s/${profile.slug}/contact`} className={linkClass}>Contact</Link>
          {profile.hasPublishedPrivacyPolicy ? <Link to={`/s/${profile.slug}/privacy`} className={linkClass}>Privacy</Link> : null}
          {profile.hasPublishedOrderingTerms ? <Link to={`/s/${profile.slug}/ordering-terms`} className={linkClass}>Ordering Terms</Link> : null}
        </nav>
        <p className="text-xs text-white/85">© {new Date().getFullYear()} {profile.name} · Powered by <span className="font-bold text-white">Dastarkhwan</span></p>
      </div>
    </footer>
  );
}

/** Journey pages (checkout / status / table) use the same one footer. */
export function ShopJourneyFooter({
  profile,
}: {
  profile: StoreProfile | null | undefined;
}) {
  return <ShopFooter profile={profile} />;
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

/** Hero hours trigger + compact popup. Hides when the branch
 *  publishes no hours truth at all (configured-only). */
export function ViewHoursButton({
  branch,
  className,
  label = "Opening hours",
}: {
  branch: PublicBranch;
  className?: string;
  label?: string;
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
        className={className}
        onClick={() => {
          const root = triggerRef.current?.closest(".sf-root");
          setPortalTarget(root instanceof HTMLElement ? root : document.body);
          setOpen(true);
        }}
      >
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
      {orderedSections(config).filter((key) => key === "menu" || key === "about").map((key) => (
        <div key={key} data-shop-section-order={key}>
          {renderers[key] ?? null}
        </div>
      ))}
    </>
  );
}
