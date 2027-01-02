import { useEffect, useState, type ReactNode } from "react";
import { env } from "@/lib/env";
import { effectivePlatformHosts } from "@/lib/runtimeConfig";
import { apiRequest } from "@/lib/api/client";
import { ApiProblem } from "@/lib/api/problem";
import { NotFoundPage } from "./shells";
import { hostKind, type HostKind } from "@/lib/hostKind";

export { hostKind, type HostKind } from "@/lib/hostKind";

/**
 * Custom-domain boot (D-150): the same SPA bundle serves the platform
 * host and shops' own domains. On the platform host "/" is the
 * marketing home and /{slug} works as always — no resolution call.
 * On any other host, "/" asks GET /domains/current which shop this
 * host is (the server reads the presented host; the client never names
 * one) and renders that shop at the clean root. The server answers one
 * identical 404 for unknown / unverified / unentitled / hidden /
 * platform hosts, and that 404 is a plain not-found here — it must
 * never reveal which case it was.
 *
 * Tolerant when no platform hosts are configured (dev): resolution
 * still runs so a custom domain opens its shop, but a 404 falls back
 * to the platform home because an unconfigured platform host cannot
 * be told apart from an unknown host. Production configures platform
 * hosts (backend runtime config, merged over the VITE_PLATFORM_HOSTS
 * build-time fallback) and gets the strict plain not-found.
 */

export type RootDecision =
  | { kind: "platform-home" }
  | { kind: "shop"; slug: string }
  | { kind: "not-found" };

export function rootDecision(kind: HostKind, slug: string | null): RootDecision {
  if (kind === "platform") return { kind: "platform-home" };
  if (slug) return { kind: "shop", slug };
  return kind === "custom-strict" ? { kind: "not-found" } : { kind: "platform-home" };
}

/** Resolve the presented host to a shop slug, or null on the identical
 *  404 (and on any failure — boot must never hang or crash on this). */
let resolveCache: Promise<string | null> | null = null;
export function resolveCurrentDomainSlug(): Promise<string | null> {
  resolveCache ??= resolveCurrentDomainSlugOnce();
  return resolveCache;
}
async function resolveCurrentDomainSlugOnce(): Promise<string | null> {
  try {
    const data = await apiRequest<{ slug?: unknown }>("/domains/current", {
      auth: "none",
      noRefreshRetry: true,
    });
    return typeof data?.slug === "string" && data.slug.trim() ? data.slug.trim() : null;
  } catch (e) {
    if (e instanceof ApiProblem && e.status === 404) return null;
    return null;
  }
}

/** Wraps a path that exists on both hosts ("/", "/contact",
 *  "/privacy"): platform host renders children; a shop's own domain
 *  renders shopElement at the same clean path — the slug is never
 *  required or repeated there. */
export function CustomDomainRoot({
  children,
  shopElement,
}: {
  children: ReactNode;
  shopElement?: ReactNode;
}) {
  const hostname = window.location.hostname;
  // Build-time/dev hosts decide immediately (no boot delay on the
  // platform home). Any other host waits for the backend runtime
  // config first: its platformHosts are merged over the build-time
  // list, so a clean-host production build with no VITE_PLATFORM_HOSTS
  // still gets strict unknown-host handling once the backend answers.
  // If the endpoint has not landed or fails, loadRuntimeConfig
  // resolves empty (bounded wait) and the old build-time behaviour
  // applies unchanged — never a hang, never invented hosts.
  const buildKind = hostKind(hostname, env.platformHosts);
  const [decision, setDecision] = useState<RootDecision | null>(
    buildKind === "platform" ? { kind: "platform-home" } : null,
  );

  useEffect(() => {
    if (buildKind === "platform") return;
    let live = true;
    void (async () => {
      const runtime = await (await import("@/lib/runtimeConfigLoad")).loadRuntimeConfig();
      if (!live) return;
      const kind = hostKind(hostname, effectivePlatformHosts(runtime));
      if (kind === "platform") {
        setDecision({ kind: "platform-home" });
        return;
      }
      const slug = await resolveCurrentDomainSlug();
      if (live) setDecision(rootDecision(kind, slug));
    })();
    return () => {
      live = false;
    };
  }, [buildKind, hostname]);

  if (decision === null) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center" role="status" aria-label="Loading">
        <p className="text-base font-semibold text-brand">Dastarkhwan</p>
      </div>
    );
  }
  if (decision.kind === "shop") {
    return <>{shopElement ?? children}</>;
  }
  if (decision.kind === "not-found") return <NotFoundPage />;
  return <>{children}</>;
}
