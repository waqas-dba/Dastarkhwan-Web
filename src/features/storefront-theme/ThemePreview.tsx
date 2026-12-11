import { Clock, Image as ImageIcon, MapPin, MessageCircle, Phone, Store } from "lucide-react";
import { orderedSections, themeTokens, type StorefrontConfig } from "./theme";

/**
 * Live miniature storefront rendered from the DRAFT config. Phone-shaped on
 * desktop; on a phone it simply takes the full width of its column. Pure
 * presentational — colours come from themeTokens, sections from
 * orderedSections, exactly like the real storefront.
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

  const sections: Record<string, React.ReactNode> = {
    menu: (
      <div className="px-3 py-2">
        <p className="mb-1.5 text-[11px] font-bold" style={{ color: tokens.deep }}>
          Menu
        </p>
        {[
          { n: "Sample food item", p: "Rs —" },
          { n: "Another sample item", p: "Rs —" },
        ].map((item) => (
          <div
            key={item.n}
            className="mb-1.5 flex items-center justify-between rounded-lg border border-line px-2 py-1.5"
          >
            <span className="text-[11px] font-medium text-ink">{item.n}</span>
            <span
              className="rounded-full px-1.5 py-0.5 text-[10px] font-bold"
              style={{ backgroundColor: tokens.soft, color: tokens.deep }}
            >
              {item.p}
            </span>
          </div>
        ))}
      </div>
    ),
    about: (
      <div className="px-3 py-2">
        <p className="mb-1 text-[11px] font-bold" style={{ color: tokens.deep }}>
          About
        </p>
        <div className="space-y-1" aria-hidden>
          <div className="h-1.5 w-full rounded bg-line" />
          <div className="h-1.5 w-4/5 rounded bg-line" />
        </div>
      </div>
    ),
    hours: (
      <div className="flex items-center gap-1.5 px-3 py-2 text-[11px] text-ink">
        <Clock className="h-3.5 w-3.5" style={{ color: tokens.primary }} aria-hidden />
        <span className="font-semibold" style={{ color: tokens.primary }}>
          Open now
        </span>
        <span className="text-muted">· sample hours</span>
      </div>
    ),
    branches: (
      <div className="px-3 py-2">
        <div className="flex gap-1.5">
          <span
            className="rounded-full px-2 py-1 text-[10px] font-semibold text-white"
            style={{ backgroundColor: tokens.primary }}
          >
            Sample branch
          </span>
          <span className="rounded-full border border-line px-2 py-1 text-[10px] font-semibold text-ink">
            Another branch
          </span>
        </div>
      </div>
    ),
    contact: (
      <div className="flex gap-1.5 px-3 py-2">
        <span className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-line py-1.5 text-[10px] font-semibold text-ink">
          <Phone className="h-3 w-3" aria-hidden /> Call us
        </span>
        <span
          className="flex flex-1 items-center justify-center gap-1 rounded-lg py-1.5 text-[10px] font-semibold"
          style={{ backgroundColor: tokens.accent, color: tokens.accentForeground }}
        >
          <MessageCircle className="h-3 w-3" aria-hidden /> WhatsApp
        </span>
      </div>
    ),
  };

  return (
    <figure>
      <div className="mx-auto w-full max-w-[340px] overflow-hidden rounded-[1.8rem] border-4 border-ink/60 bg-surface shadow-md">
        {config.showCover ? (
          <div
            className="flex h-16 items-center justify-center"
            style={{ backgroundColor: tokens.soft }}
            aria-hidden
          >
            <ImageIcon className="h-6 w-6" style={{ color: tokens.primary }} />
          </div>
        ) : null}
        {modern ? (
          <div className="px-3 py-2.5 text-white" style={{ backgroundColor: tokens.primary }}>
            <p className="flex items-center gap-1.5 text-sm font-bold">
              <Store className="h-4 w-4" aria-hidden /> {name}
            </p>
            <p className="text-[11px] text-white/85">Fresh food, made to order</p>
          </div>
        ) : (
          <div className="px-3 py-2.5">
            <p className="flex items-center gap-1.5 text-sm font-bold" style={{ color: tokens.deep }}>
              <Store className="h-4 w-4" aria-hidden /> {name}
            </p>
            <p className="text-[11px] text-muted">Fresh food, made to order</p>
          </div>
        )}
        <div className="divide-y divide-line/70">
          {orderedSections(config).map((key) => (
            <div key={key}>{sections[key]}</div>
          ))}
        </div>
        <p className="flex items-center gap-1 px-3 py-1.5 text-[10px] text-muted">
          <MapPin className="h-3 w-3" aria-hidden /> Your shop address
        </p>
      </div>
      <figcaption className="mt-2 text-center text-sm text-muted">
        Sample preview — the food, prices, hours and branches above are
        examples, not your real menu. Customers will see your real shop
        in these colours and this order.
      </figcaption>
    </figure>
  );
}
