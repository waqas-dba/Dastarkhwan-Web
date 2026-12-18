import {
  Clock,
  Image as ImageIcon,
  MapPin,
  MessageCircle,
  Phone,
  ShoppingBasket,
  ShoppingCart,
  Store,
} from "lucide-react";
import { orderedSections, themeTokens, type StorefrontConfig } from "./theme";

/**
 * Live miniature storefront rendered from the DRAFT config. Phone-shaped on
 * desktop; on a phone it simply takes the full width of its column. Pure
 * presentational — colours come from themeTokens, sections from
 * orderedSections, exactly like the real storefront.
 *
 * It mirrors the real page at phone width (PS-05): menu items are list
 * rows with the photo tile on the end side in BOTH templates (Modern
 * only becomes a multi-column grid on wide screens; Classic is a
 * single column with squared cards and centred titles), Call/WhatsApp
 * are white outline buttons (the accent colour is the cart-count
 * badge, shown on the sample order bar), and the whole preview is
 * pinned light like the real storefront, whatever the app theme is.
 */
export function ThemePreview({
  config,
  storeName,
}: {
  config: StorefrontConfig;
  storeName: string;
}) {
  const tokens = themeTokens(config);
  const modern = config.template === "modern";
  const name = storeName || "Your shop";
  // Pinned-light neutrals (the real storefront never follows app Dark).
  const ink = "#17211c";
  const muted = "#5f6f66";
  const line = "#e4e7ec";

  // Q-11 (L7-14): preview tells the same truth — status always shows;
  // showHours only hides the timetable/View Hours entry.
  const statusPill = (
    <span
      className="inline-flex items-center gap-1 rounded-control px-2 py-0.5 text-[10px] font-bold"
      style={
        modern
          ? { backgroundColor: "rgb(16 22 19 / .55)", color: "#fff" }
          : { backgroundColor: tokens.soft, color: tokens.deep }
      }
    >
      <span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "#4cc38a" }} />
      Open now
    </span>
  );

  const sections: Record<string, React.ReactNode> = {
    menu: (
      <div className="px-3 py-2" data-preview-menu={modern ? "modern" : "classic"}>
        <p
          className={`mb-1.5 text-[12px] font-bold ${modern ? "" : "text-center"}`}
          style={{ color: ink }}
        >
          The menu
        </p>
        {/* List rows, copy first, photo tile on the end side — the real
            card at phone width in both templates. */}
        <div className="space-y-1.5">
          {[
            { n: "Sample food item", p: "Rs —" },
            { n: "Another sample item", p: "Rs —" },
          ].map((item) => (
            <div
              key={item.n}
              data-preview-item
              className={`flex overflow-hidden border bg-white ${modern ? "rounded-card" : "rounded-[4px]"}`}
              style={{ borderColor: line }}
            >
              <div className="min-w-0 flex-1 px-2 py-1.5">
                <span className="block text-[11px] font-bold" style={{ color: ink }}>
                  {item.n}
                </span>
                <span className="mt-1 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-extrabold" style={{ color: tokens.deep }}>
                    {item.p}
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
              <div
                data-preview-photo-tile
                className="w-12 shrink-0 self-stretch"
                style={{ backgroundColor: tokens.soft }}
                aria-hidden
              />
            </div>
          ))}
        </div>
      </div>
    ),
    about: (
      <div className="px-3 py-2">
        <p className="mb-1 text-[11px] font-bold" style={{ color: ink }}>
          About us
        </p>
        <div className="space-y-1" aria-hidden>
          <div className="h-1.5 w-full rounded" style={{ backgroundColor: line }} />
          <div className="h-1.5 w-4/5 rounded" style={{ backgroundColor: line }} />
        </div>
      </div>
    ),
    hours: (
      <div className="px-3 py-2">
        <p className="mb-1 text-[11px] font-bold" style={{ color: ink }}>
          Opening hours
        </p>
        <p className="flex items-center gap-1.5 text-[11px]" style={{ color: ink }}>
          <Clock className="h-3.5 w-3.5" style={{ color: tokens.primary }} aria-hidden />
          <span className="font-semibold">Open now</span>
          <span style={{ color: muted }}>· sample hours</span>
        </p>
      </div>
    ),
    branches: (
      <div className="px-3 py-2">
        <p className="mb-1 text-[11px] font-bold" style={{ color: ink }}>
          Our branches
        </p>
        <div className="flex gap-1.5">
          <span
            className="rounded-control px-2 py-1 text-[10px] font-semibold text-white"
            style={{ backgroundColor: tokens.primary }}
          >
            Sample branch
          </span>
          <span
            className="rounded-control border bg-white px-2 py-1 text-[10px] font-semibold"
            style={{ borderColor: line, color: ink }}
          >
            Another branch
          </span>
        </div>
      </div>
    ),
    contact: (
      <div className="px-3 py-2">
        <p className="mb-1 text-[11px] font-bold" style={{ color: ink }}>
          Find us
        </p>
        <p className="mb-1.5 flex items-center gap-1 text-[10px]" style={{ color: muted }}>
          <MapPin className="h-3 w-3" aria-hidden /> Your shop address
        </p>
        {/* Real contact buttons are white with an outline — WhatsApp is
            never filled with the accent colour. */}
        <div className="flex gap-1.5">
          <span
            className="flex flex-1 items-center justify-center gap-1 rounded-control border bg-white py-1.5 text-[10px] font-extrabold"
            style={{ borderColor: "#77847d", color: ink }}
          >
            <Phone className="h-3 w-3" aria-hidden /> Call us
          </span>
          <span
            data-preview-whatsapp
            className="flex flex-1 items-center justify-center gap-1 rounded-control border bg-white py-1.5 text-[10px] font-extrabold"
            style={{ borderColor: "#77847d", color: ink }}
          >
            <MessageCircle className="h-3 w-3" aria-hidden /> WhatsApp us
          </span>
        </div>
      </div>
    ),
  };

  return (
    <figure>
      <div
        data-preview-root
        className="mx-auto w-full max-w-[340px] overflow-hidden rounded-[1.8rem] border-4 bg-white shadow-md"
        style={{ borderColor: "rgb(23 33 28 / .6)", colorScheme: "light", color: ink }}
      >
        {/* Mini navbar, like the real ShopNavbar on every shop page:
            gradient strip (main → highlight colour), shop initial tile
            and cart-count badge in the main colour. Without it the
            owner never saw the header colours before publishing. */}
        <div aria-hidden>
          <div
            data-preview-header-strip
            className="h-[3px] w-full"
            style={{ background: `linear-gradient(90deg, ${tokens.primary}, ${tokens.accent})` }}
          />
          <div className="flex items-center gap-2 bg-white px-3 py-2">
            <span
              data-preview-logo-tile
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-card text-[11px] font-extrabold"
              style={{ backgroundColor: tokens.primary, color: tokens.primaryForeground }}
            >
              {name.trim().charAt(0).toUpperCase() || "?"}
            </span>
            <span className="min-w-0 flex-1 truncate text-[12px] font-extrabold" style={{ color: ink }}>
              {name}
            </span>
            <span className="relative shrink-0" style={{ color: ink }}>
              <ShoppingCart className="h-4 w-4" />
              <span
                data-preview-cart-badge
                className="absolute -end-2 -top-2 flex h-4 min-w-4 items-center justify-center rounded-full px-0.5 text-[9px] font-extrabold"
                style={{ backgroundColor: tokens.primary, color: tokens.primaryForeground }}
              >
                2
              </span>
            </span>
          </div>
        </div>
        {modern ? (
          /* Modern: name over the cover, like the real overlay hero. */
          <div
            className="flex min-h-24 flex-col items-start justify-end gap-1 px-3 py-2.5 text-white"
            style={{ backgroundColor: tokens.deep }}
          >
            {config.showCover ? (
              <ImageIcon className="h-4 w-4 text-white/70" aria-hidden />
            ) : null}
            {statusPill}
            <p className="flex items-center gap-1.5 text-sm font-bold">
              <Store className="h-4 w-4" aria-hidden /> {name}
            </p>
            <p className="text-[11px] text-white/85">Fresh food, made to order</p>
          </div>
        ) : (
          /* Classic: cover strip, then centred masthead below it.
             Cover off = no strip, exactly like the real page. */
          <>
            {config.showCover ? (
              <div
                data-preview-cover-strip
                className="flex h-10 items-center justify-center"
                style={{ backgroundColor: tokens.soft }}
                aria-hidden
              >
                <ImageIcon className="h-5 w-5" style={{ color: tokens.primary }} />
              </div>
            ) : null}
            <div className="flex flex-col items-center gap-1 px-3 py-2.5 text-center">
              {statusPill}
              <p
                className="flex items-center justify-center gap-1.5 text-sm font-bold"
                style={{ color: ink }}
              >
                <Store className="h-4 w-4" aria-hidden /> {name}
              </p>
              <p className="text-[11px]" style={{ color: muted }}>
                Fresh food, made to order
              </p>
            </div>
          </>
        )}
        <div>
          {orderedSections(config).map((key) => (
            <div
              key={key}
              data-preview-section={key}
              className="border-t"
              style={{ borderColor: line }}
            >
              {sections[key]}
            </div>
          ))}
        </div>
        {/* Sample order bar: where the highlight colour really shows —
            the item-count badge. */}
        <div className="px-3 pb-3 pt-2" aria-hidden>
          <div
            className="flex items-center justify-between rounded-control py-1.5 pe-3 ps-3 text-[11px] font-extrabold text-white"
            style={{ backgroundColor: tokens.deep }}
          >
            <span className="relative flex items-center gap-1.5">
              <ShoppingBasket className="h-4 w-4" aria-hidden />
              <span
                data-preview-accent-badge
                className="absolute -end-3 -top-2 flex h-4 min-w-4 items-center justify-center rounded-full px-0.5 text-[9px] font-extrabold"
                style={{ backgroundColor: tokens.accent, color: tokens.accentForeground }}
              >
                2
              </span>
              <span className="ms-2">2 items</span>
            </span>
            <span>View order</span>
          </div>
        </div>
      </div>
      <figcaption className="mt-2 text-center text-sm text-muted">
        Sample preview — the food, prices, hours and branches above are
        examples, not your real menu. Customers will see your real shop
        in these colours, with the information cards in this order around
        the menu.
      </figcaption>
    </figure>
  );
}
