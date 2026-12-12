/**
 * Runtime link-preview meta (D-144). Crawlers never run this — they get
 * server-injected tags from the API host (SharePreviewMiddleware). This
 * keeps the browser tab title and the in-page meta truthful once the SPA
 * has loaded a store, so a link copied from the browser still describes
 * the store it points at.
 */
export interface ShareMeta {
  title: string;
  description: string;
  imageUrl?: string | null;
}

const BRAND = {
  title: "Dastarkhwan",
  description:
    "Dastarkhwan — simple online ordering and restaurant management for restaurants and cafés in Pakistan.",
  imageUrl: "/og-default.png",
};

function upsertMeta(attr: "name" | "property", key: string, content: string) {
  let el = document.head.querySelector<HTMLMetaElement>(
    `meta[${attr}="${key}"]`,
  );
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute("content", content);
}

function absolute(url: string): string {
  try {
    return new URL(url, window.location.origin).href;
  } catch {
    return url;
  }
}

/** Applies store meta; returns a restore function for unmount/route change. */
export function applyShareMeta(meta: ShareMeta): () => void {
  const image = absolute(meta.imageUrl || BRAND.imageUrl);
  document.title = meta.title;
  upsertMeta("name", "description", meta.description);
  upsertMeta("property", "og:title", meta.title);
  upsertMeta("property", "og:description", meta.description);
  upsertMeta("property", "og:image", image);
  upsertMeta("property", "og:url", window.location.href);
  upsertMeta("name", "twitter:title", meta.title);
  upsertMeta("name", "twitter:description", meta.description);
  upsertMeta("name", "twitter:image", image);
  return () => {
    document.title = BRAND.title;
    upsertMeta("name", "description", BRAND.description);
    upsertMeta("property", "og:title", BRAND.title);
    upsertMeta("property", "og:description", BRAND.description);
    upsertMeta("property", "og:image", absolute(BRAND.imageUrl));
    upsertMeta("property", "og:url", window.location.origin + "/");
    upsertMeta("name", "twitter:title", BRAND.title);
    upsertMeta("name", "twitter:description", BRAND.description);
    upsertMeta("name", "twitter:image", absolute(BRAND.imageUrl));
  };
}
