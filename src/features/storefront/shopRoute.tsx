import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Navigate, useLocation, useParams } from "react-router-dom";
import { NotFoundPage } from "@/app/shells";
import { resolveCurrentDomainSlug } from "@/app/customDomain";
import { env } from "@/lib/env";
import { hostKind } from "@/lib/hostKind";
import { customDomainStripSlug, isReservedSlug, shopBase } from "./shopLinks";

/**
 * Shop route context: which shop, and which address base its links
 * use. Free address /{slug}/… → base "/{slug}". Own domain /… →
 * base "" and the slug comes from GET /domains/current (the server
 * reads the presented host), never from the URL.
 */
export interface ShopRouteInfo {
  slug: string;
  base: string;
  customDomain: boolean;
}

const Ctx = createContext<ShopRouteInfo | null>(null);

export function useShopRoute(): ShopRouteInfo {
  const ctx = useContext(Ctx);
  const params = useParams<{ slug?: string }>();
  if (ctx) return ctx;
  // Direct render in tests/legacy harnesses: slug from the URL param.
  const slug = params.slug ?? "";
  return { slug, base: slug ? shopBase(slug, false) : "", customDomain: false };
}

/** Free-address route: slug from the URL. Reserved names are never a
 *  shop — plain not-found, same as an unknown address. */
export function ShopParamRoute({ children }: { children: ReactNode }) {
  const { slug = "" } = useParams<{ slug: string }>();
  const location = useLocation();
  const onCustomHost = hostKind(window.location.hostname, env.platformHosts) !== "platform";
  const [hostSlug, setHostSlug] = useState<string | null | undefined>(
    onCustomHost ? undefined : null,
  );
  useEffect(() => {
    if (!onCustomHost) return;
    let live = true;
    void resolveCurrentDomainSlug().then((s) => {
      if (live) setHostSlug(s);
    });
    return () => {
      live = false;
    };
  }, [onCustomHost]);
  if (!slug || isReservedSlug(slug)) return <NotFoundPage />;
  if (onCustomHost) {
    if (hostSlug === undefined) {
      return (
        <div className="flex min-h-[50vh] items-center justify-center" role="status" aria-label="Loading">
          <p className="text-base font-semibold text-brand">Loading…</p>
        </div>
      );
    }
    // Own domain: slug never repeated — /{slug}/menu → /menu. Any
    // other shop's slug does not serve on this domain.
    if (hostSlug === slug) {
      const stripped = customDomainStripSlug(location.pathname, slug, location.search, location.hash);
      return <Navigate to={stripped ?? "/"} replace />;
    }
    if (hostSlug) return <NotFoundPage />;
    // Tolerant dev host with no shop resolved: fall through to the
    // free-address rendering below.
  }
  return (
    <Ctx.Provider value={{ slug, base: shopBase(slug, false), customDomain: false }}>
      {children}
    </Ctx.Provider>
  );
}

/** Own-domain route: slug resolved from the host. A slug repeated in
 *  the path (/{slug}/menu) redirects to the clean page (/menu). */
export function ShopCustomRoute({ children }: { children: ReactNode }) {
  const location = useLocation();
  const [slug, setSlug] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void resolveCurrentDomainSlug().then((s) => {
      if (live) setSlug(s);
    });
    return () => {
      live = false;
    };
  }, []);
  if (slug === undefined) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center" role="status" aria-label="Loading">
        <p className="text-base font-semibold text-brand">Loading…</p>
      </div>
    );
  }
  if (!slug) return <NotFoundPage />;
  const stripped = customDomainStripSlug(location.pathname, slug, location.search, location.hash);
  if (stripped) return <Navigate to={stripped} replace />;
  return (
    <Ctx.Provider value={{ slug, base: "", customDomain: true }}>{children}</Ctx.Provider>
  );
}
