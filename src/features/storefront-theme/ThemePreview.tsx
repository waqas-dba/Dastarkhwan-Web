import { useState } from "react";
import { Megaphone, Monitor, ShoppingCart, Smartphone } from "lucide-react";
import { orderedSections, themeTokens, type StorefrontConfig } from "./theme";
import { resolveMediaUrl } from "@/lib/mediaUrl";

/** Real shop facts the preview renders — fetched store record + menu,
 *  never sample content. Anything not configured is absent, exactly
 *  like the public page. */
export interface PreviewStore {
  name: string;
  logoUrl?: string | null;
  coverUrl?: string | null;
  showCover?: boolean | null;
  descriptionShort?: string | null;
  descriptionFull?: string | null;
  email?: string | null;
  facebookUrl?: string | null;
  instagramUrl?: string | null;
  tiktokUrl?: string | null;
  youtubeUrl?: string | null;
  announcementText?: string | null;
  announcementEnabled?: boolean | null;
  announcementEndsAtUtc?: string | null;
}

export interface PreviewMenuItem {
  name: string;
  price?: number | null;
  imageUrl?: string | null;
}

/**
 * Live preview of the DRAFT look using the shop's real logo, cover,
 * words, menu foods and footer facts, at phone or desktop width.
 * Nothing is invented: no sample tagline, no "Open now" (open/closed
 * depends on the customer's branch and the time), no order bar, no
 * sample foods or prices. Toggles with nothing behind them are called
 * out in plain words under the picture instead of faking content.
 */
export function ThemePreview({
  config,
  storeName,
  store,
  menuItems,
  menuNote,
}: {
  config: StorefrontConfig;
  storeName: string;
  store?: PreviewStore | null;
  menuItems?: PreviewMenuItem[] | null;
  /** Plain note when the real menu could not be loaded for preview. */
  menuNote?: string | null;
}) {
  const [device, setDevice] = useState<"phone" | "desktop">("phone");
  const tokens = themeTokens(config);
  const modern = config.template === "modern";
  const desktop = device === "desktop";
  const name = store?.name || storeName || "Your shop";
  const logo = resolveMediaUrl(store?.logoUrl);
  const showCover = store?.showCover !== false;
  const cover = showCover ? resolveMediaUrl(store?.coverUrl) : null;
  const description = store?.descriptionShort?.trim() || null;
  const aboutText = store?.descriptionFull?.trim() || store?.descriptionShort?.trim() || null;
  // Preview truth: an expired announcement is not showing to
  // customers (at the stop instant it is already off), so the
  // preview must not show it either.
  const announcementEnds = store?.announcementEndsAtUtc
    ? Date.parse(store.announcementEndsAtUtc)
    : null;
  const announcement =
    store?.announcementEnabled &&
    store?.announcementText?.trim() &&
    !(announcementEnds !== null && Number.isFinite(announcementEnds) && Date.now() >= announcementEnds)
      ? store.announcementText.trim()
      : null;
  const socials = [
    ["Facebook", store?.facebookUrl],
    ["Instagram", store?.instagramUrl],
    ["TikTok", store?.tiktokUrl],
    ["YouTube", store?.youtubeUrl],
  ].filter(([, href]) => !!href?.trim()) as [string, string][];

  const ink = "#17211c";
  const muted = "#5f6f66";
  const line = "#e4e7ec";

  const warnings: string[] = [];
  if (config.showAbout && !aboutText)
    warnings.push("About is on, but you have not written your shop story yet — customers will not see an About section. Write it in Shop profile.");
  if (showCover && !store?.coverUrl)
    warnings.push("The cover picture is set to show, but no cover picture is saved yet — add one in Shop profile.");
  if (!showCover && store?.coverUrl)
    warnings.push("Your cover picture is saved but hidden — customers will not see it.");
  if (!store?.logoUrl)
    warnings.push("No logo yet — customers see the first letter of your shop name instead. Your logo also shows when customers share your shop link.");

  const logoTile = (size: string, text: string) =>
    logo ? (
      <img src={logo} alt="" className={`${size} shrink-0 rounded-card object-cover`} />
    ) : (
      <span
        data-preview-logo-tile
        className={`flex ${size} shrink-0 items-center justify-center rounded-card ${text} font-extrabold`}
        style={{ backgroundColor: tokens.primary, color: tokens.primaryForeground }}
        aria-hidden
      >
        {name.trim().charAt(0).toUpperCase() || "?"}
      </span>
    );

  const menuSection = (
    <div className="px-3 py-2" data-preview-menu={modern ? "modern" : "classic"}>
      <p className={`mb-1.5 text-[12px] font-bold ${modern ? "" : "text-center"}`} style={{ color: ink }}>
        Menu
      </p>
      {menuItems && menuItems.length > 0 ? (
        <div className={desktop ? "grid grid-cols-2 gap-1.5" : "space-y-1.5"}>
          {menuItems.slice(0, desktop ? 4 : 3).map((item) => (
            <div
              key={item.name}
              data-preview-item
              className={`flex overflow-hidden border bg-white ${modern ? "rounded-card" : "rounded-[4px]"}`}
              style={{ borderColor: line }}
            >
              <div className="min-w-0 flex-1 px-2 py-1.5">
                <span className="block truncate text-[11px] font-bold" style={{ color: ink }}>
                  {item.name}
                </span>
                <span className="mt-1 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-extrabold" style={{ color: tokens.deep }}>
                    {item.price != null ? `Rs. ${item.price}` : ""}
                  </span>
                  <span
                    data-preview-add
                    className="rounded-control px-2 py-0.5 text-[10px] font-extrabold"
                    style={{ backgroundColor: tokens.primary, color: tokens.primaryForeground }}
                  >
                    Add
                  </span>
                </span>
              </div>
              {resolveMediaUrl(item.imageUrl) ? (
                <img
                  src={resolveMediaUrl(item.imageUrl) ?? undefined}
                  alt=""
                  className="w-12 shrink-0 self-stretch object-cover"
                />
              ) : (
                <div data-preview-photo-tile className="w-12 shrink-0 self-stretch" style={{ backgroundColor: tokens.soft }} aria-hidden />
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className="text-[11px]" style={{ color: muted }}>
          {menuNote ?? "No menu foods to show yet — add foods in Menu builder and they will appear here."}
        </p>
      )}
    </div>
  );

  const aboutSection = aboutText ? (
    <div className="px-3 py-2">
      <p className="mb-1 text-[11px] font-bold" style={{ color: ink }}>
        About {name}
      </p>
      <p className="line-clamp-3 text-[11px] leading-relaxed" style={{ color: muted }}>
        {aboutText}
      </p>
    </div>
  ) : null;

  const sections: Record<string, React.ReactNode> = { menu: menuSection, about: aboutSection };

  return (
    <figure>
      <div className="mb-2 flex items-center justify-center gap-2" role="group" aria-label="Preview size">
        {(
          [
            ["phone", "Phone", Smartphone],
            ["desktop", "Computer", Monitor],
          ] as const
        ).map(([value, label, Icon]) => (
          <button
            key={value}
            type="button"
            aria-pressed={device === value}
            onClick={() => setDevice(value)}
            className={`flex min-h-touch items-center gap-1.5 rounded-control border-2 px-3 text-sm font-semibold lg:min-h-10 ${
              device === value ? "border-brand bg-brand-soft/50 text-ink" : "border-line bg-surface text-muted"
            }`}
          >
            <Icon className="h-4 w-4" aria-hidden /> {label}
          </button>
        ))}
      </div>
      <div
        data-preview-root
        data-preview-device={device}
        className={`mx-auto w-full overflow-hidden border-4 bg-white shadow-md ${
          desktop ? "max-w-full rounded-card" : "max-w-[340px] rounded-[1.8rem]"
        }`}
        style={{ borderColor: "rgb(23 33 28 / .6)", colorScheme: "light", color: ink }}
      >
        <div aria-hidden>
          <div
            data-preview-header-strip
            className="h-[3px] w-full"
            style={{ background: `linear-gradient(90deg, ${tokens.primary}, ${tokens.accent})` }}
          />
          <div className="flex items-center gap-2 bg-white px-3 py-2">
            {logoTile("h-7 w-7", "text-[11px]")}
            <span className="min-w-0 flex-1 truncate text-[12px] font-extrabold" style={{ color: ink }}>
              {name}
            </span>
            {desktop ? (
              <span className="flex gap-3 text-[11px] font-bold" style={{ color: ink }}>
                <span>Menu</span>
                <span>Contact us</span>
                <span>Branches</span>
              </span>
            ) : null}
            <span className="flex shrink-0 items-center gap-1 text-[11px] font-bold" style={{ color: ink }}>
              <ShoppingCart className="h-4 w-4" /> Cart
            </span>
          </div>
        </div>
        {modern ? (
          <div className="relative flex min-h-24 flex-col items-start justify-end gap-1 overflow-hidden px-3 py-2.5 text-white" style={{ backgroundColor: tokens.deep }}>
            {cover ? (
              <>
                <img src={cover} alt="" className="absolute inset-0 h-full w-full object-cover" />
                <span aria-hidden className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/75 to-black/70" />
              </>
            ) : null}
            <span className="relative flex flex-wrap items-center gap-1">
              {config.showHours ? (
                <span className="rounded-control px-2 py-0.5 text-[10px] font-bold" style={{ backgroundColor: "rgb(16 22 19 / .55)", color: "#fff" }}>
                  Opening hours
                </span>
              ) : null}
            </span>
            <p className="relative text-sm font-bold">{name}</p>
            {description ? <p className="relative text-[11px] text-white/90">{description}</p> : null}
          </div>
        ) : (
          <>
            {cover ? (
              <div data-preview-cover-strip className="h-16 w-full overflow-hidden" aria-hidden>
                <img src={cover} alt="" className="h-full w-full object-cover" />
              </div>
            ) : null}
            <div className="flex flex-col items-center gap-1 px-3 py-2.5 text-center">
              {logo ? logoTile("h-10 w-10", "text-sm") : null}
              {config.showHours ? (
                <span className="rounded-control px-2 py-0.5 text-[10px] font-bold" style={{ backgroundColor: tokens.soft, color: tokens.deep }}>
                  Opening hours
                </span>
              ) : null}
              <p className="text-sm font-bold" style={{ color: ink }}>
                {name}
              </p>
              {description ? (
                <p className="text-[11px]" style={{ color: muted }}>
                  {description}
                </p>
              ) : null}
            </div>
          </>
        )}
        {announcement ? (
          <p className="mx-3 mt-2 flex items-center gap-1.5 rounded-card px-2 py-1.5 text-[11px] font-bold" style={{ backgroundColor: tokens.soft, color: tokens.deep }}>
            <Megaphone className="h-3.5 w-3.5 shrink-0" aria-hidden /> {announcement}
          </p>
        ) : null}
        <div>
          {orderedSections(config).map((key) =>
            sections[key] ? (
              <div key={key} data-preview-section={key} className="border-t" style={{ borderColor: line }}>
                {sections[key]}
              </div>
            ) : null,
          )}
        </div>
        <footer className="px-3 py-2.5 text-[11px] text-white" style={{ backgroundColor: tokens.deep }}>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-extrabold">{name}</span>
            <span>Contact</span>
            <span>Branches</span>
            {store?.email?.trim() ? <span>Email</span> : null}
            {socials.map(([label]) => (
              <span key={label}>{label}</span>
            ))}
          </p>
          <p className="mt-1 text-[10px] text-white/85">© {new Date().getFullYear()} {name} · Powered by Dastarkhwan</p>
        </footer>
      </div>
      <figcaption className="mt-2 text-center text-sm text-muted">
        Preview with your real shop name, pictures and menu. Customers choose a city and branch
        first; whether you are open right now depends on the branch and time, so it is not shown here.
      </figcaption>
      {warnings.length > 0 ? (
        <ul className="mt-2 space-y-1" aria-label="Things to check">
          {warnings.map((w) => (
            <li key={w} className="rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning">
              {w}
            </li>
          ))}
        </ul>
      ) : null}
    </figure>
  );
}
