import type { CSSProperties, ReactNode } from "react";
import { Link } from "react-router-dom";
import { Clock, Globe, MapPin, MessageCircle, Store } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  orderedSections,
  sanitizeConfig,
  themeCssVars,
  type StorefrontConfig,
  type StorefrontSectionKey,
} from "@/features/storefront-theme/theme";
import { whatsAppLink } from "./api";
import { branchLabel, CallLink, formatIntervalTime, fullAddress, OpenDot, statusLineOf } from "./shopInfo";
import type { PublicBranch, StoreProfile } from "./types";
import "./storefront.css";
import { resolveMediaUrl } from "@/lib/mediaUrl";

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
      <img src={resolveMediaUrl(profile.coverUrl) ?? undefined} alt="" className="h-full w-full object-cover"  referrerPolicy="no-referrer"/>
    </div>
  );
}

/** Modern journey header background: the shop's cover under a deep
 *  overlay when shown, else the themed pattern from storefront.css. */
export function journeyHeaderStyle(
  profile: StoreProfile | null | undefined,
  config: StorefrontConfig,
): CSSProperties | undefined {
  if (config.template !== "modern" || !config.showCover || !profile?.coverUrl) return undefined;
  return {
    backgroundImage: `linear-gradient(130deg, color-mix(in srgb, var(--sf-deep) 88%, transparent), color-mix(in srgb, var(--sf-primary) 72%, transparent)), url("${resolveMediaUrl(profile.coverUrl)}")`,
    backgroundSize: "cover",
    backgroundPosition: "center",
  };
}

/** Slim contact footer for checkout / status / table: the contact
 *  section has no owner switch in the contract, so call/WhatsApp stay
 *  reachable through the whole journey, in the shop's colours. */
export function ShopJourneyFooter({
  profile,
  branch,
}: {
  profile: StoreProfile | null | undefined;
  branch?: PublicBranch | null;
}) {
  if (!profile) return null;
  const phone = branch?.phone ?? profile.phone ?? null;
  const wa = whatsAppLink(branch?.whatsAppNumber ?? profile.whatsAppNumber);
  return (
    <footer className="sf-shop-footer mt-8">
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-4 sm:px-7">
        <p className="flex min-w-0 items-center gap-2 text-base font-extrabold">
          <Store className="h-5 w-5 shrink-0" aria-hidden />
          <span className="truncate">{profile.name}</span>
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {phone ? (
            <a
              href={`tel:${phone.replace(/[^0-9+]/g, "")}`}
              className="inline-flex min-h-touch items-center gap-1.5 rounded-control px-3 text-sm font-bold underline"
            >
              Call {phone}
            </a>
          ) : null}
          {wa ? (
            <a
              href={wa}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-touch items-center gap-1.5 rounded-control px-3 text-sm font-bold underline"
            >
              <MessageCircle className="h-4 w-4" aria-hidden /> Message on WhatsApp
            </a>
          ) : null}
        </div>
      </div>
    </footer>
  );
}

const DAY_NAMES: Record<number, string> = {
  0: "Sunday",
  1: "Monday",
  2: "Tuesday",
  3: "Wednesday",
  4: "Thursday",
  5: "Friday",
  6: "Saturday",
};

/** Today's .NET DayOfWeek number in the branch's own timezone. */
function todayInZone(timezone: string | undefined): number | null {
  try {
    const weekday = new Intl.DateTimeFormat("en-GB", {
      weekday: "short",
      timeZone: timezone || undefined,
    }).format(new Date());
    const map: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    return map[weekday] ?? null;
  } catch {
    return null;
  }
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

function HoursSection({ branch }: { branch: PublicBranch }) {
  const status = statusLineOf(branch);
  const weekly = branch.weeklyHours;
  if (!status && !weekly) return null;
  const today = todayInZone(weekly?.timezone);
  return (
    <SectionCard id="shop-hours" title="Opening hours">
      {status ? (
        <p className="flex items-center gap-2 text-base font-bold text-ink">
          {branch.availability ? <OpenDot open={branch.availability.isOpen} /> : null}
          <Clock className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden />
          {status}
          <span className="font-medium text-muted">· {branch.name}</span>
        </p>
      ) : null}
      {weekly && weekly.days.length > 0 ? (
        <dl className="mt-3 divide-y divide-line">
          {weekly.days.map((day) => (
            <div
              key={day.day}
              className={cn(
                "flex items-center justify-between gap-3 py-2 text-base",
                day.day === today ? "font-extrabold text-ink" : "text-ink",
              )}
            >
              <dt>
                {DAY_NAMES[day.day] ?? ""}
                {day.day === today ? <span className="ms-2 text-sm font-bold text-brand-deep">Today</span> : null}
              </dt>
              <dd className={day.isClosed || day.intervals.length === 0 ? "font-semibold text-muted" : undefined}>
                {day.isClosed || day.intervals.length === 0
                  ? "Closed"
                  : day.intervals
                      .map((i) => `${formatIntervalTime(i.opensAt)} – ${formatIntervalTime(i.closesAt)}`)
                      .join(", ")}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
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
        {branches.map((b) => {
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
        <CallLink phone={phone} className="min-h-touch sm:min-h-10 px-5" />
        {wa ? (
          <a
            href={wa}
            target="_blank"
            rel="noreferrer"
            className="flex min-h-touch sm:min-h-10 items-center justify-center gap-2 rounded-control border border-strong bg-surface px-5 py-2.5 text-base font-extrabold text-ink transition hover:bg-brand-soft active:scale-95"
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
