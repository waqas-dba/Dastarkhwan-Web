import { apiRequest } from "@/lib/api/client";
import { ApiProblem } from "@/lib/api/problem";
import { THEME_COLOR_NAMES, sanitizeConfig, type StorefrontConfig} from "./theme";

/**
 * Tenant storefront-config API — FIXED Phase-8 contract:
 *   GET  /store/storefront-config          → { draft, published, updatedAtUtc }
 *   PUT  /store/storefront-config/draft    { config }
 *   POST /store/storefront-config/publish
 * Gated server-side by the storefront.customization entitlement.
 */

export interface StorefrontConfigState {
  draft: StorefrontConfig | null;
  published: StorefrontConfig | null;
  previousPublished?: StorefrontConfig | null;
  draftUpdatedAtUtc?: string | null;
  publishedAtUtc?: string | null;
  concurrencyStamp?: string | null;
  updatedAtUtc?: string | null;
}

/** Shape-only validation (the server enforces the allowlist + entitlement).
 *  Mirrors theme.ts exactly so a bad local state never reaches the wire. */
export const storefrontConfigSchema = {
  safeParse(config: StorefrontConfig): { success: boolean } {
    const ok =
      config.v === 1 &&
      (config.template === "classic" || config.template === "modern") &&
      THEME_COLOR_NAMES.includes(config.primaryColor) &&
      THEME_COLOR_NAMES.includes(config.accentColor) &&
      typeof config.showHours === "boolean" &&
      typeof config.showAbout === "boolean" &&
      config.sectionOrder.length === 2 &&
      config.sectionOrder.includes("menu") &&
      config.sectionOrder.includes("about");
    return { success: ok };
  },
};

export async function getStorefrontConfig(): Promise<StorefrontConfigState> {
  const raw = await apiRequest<{
    draft?: unknown;
    published?: unknown;
    previousPublished?: unknown;
    draftUpdatedAtUtc?: string | null;
    publishedAtUtc?: string | null;
    concurrencyStamp?: string | null;
    updatedAtUtc?: string | null;
  }>("/store/storefront-config");
  return {
    draft: raw?.draft != null ? sanitizeConfig(raw.draft) : null,
    published: raw?.published != null ? sanitizeConfig(raw.published) : null,
    previousPublished:
      raw?.previousPublished != null ? sanitizeConfig(raw.previousPublished) : null,
    draftUpdatedAtUtc: raw?.draftUpdatedAtUtc ?? null,
    publishedAtUtc: raw?.publishedAtUtc ?? null,
    concurrencyStamp: raw?.concurrencyStamp ?? null,
    updatedAtUtc: raw?.updatedAtUtc ?? null,
  };
}

/** Draft save carries the concurrency guards read with the config;
 *  a stale save answers 409 store.concurrency_conflict. */
export function saveStorefrontDraft(
  config: StorefrontConfig,
  expected?: { updatedAtUtc?: string | null; concurrencyStamp?: string | null },
): Promise<unknown> {
  return apiRequest("/store/storefront-config/draft", {
    method: "PUT",
    body: {
      config,
      // The row's updatedAtUtc (moved by BOTH draft save and publish),
      // never draftUpdatedAtUtc: publish does not move the draft stamp,
      // so sending that 409s the first save after every publish.
      expectedUpdatedAtUtc: expected?.updatedAtUtc ?? null,
      expectedConcurrencyStamp: expected?.concurrencyStamp ?? null,
    },
  });
}

export function isConcurrencyConflict(err: unknown): boolean {
  if (!(err instanceof ApiProblem) || err.status !== 409) return false;
  return `${err.code} ${err.detail}`.toLowerCase().includes("concurrency");
}

export function publishStorefront(): Promise<unknown> {
  return apiRequest("/store/storefront-config/publish", { method: "POST", body: {} });
}

/** True when the server refused because the plan lacks the
 *  storefront.customization entitlement — the UI shows a plain
 *  "not in your plan" state for this, never a raw error. */
export function isNotEntitled(err: unknown): boolean {
  if (!(err instanceof ApiProblem) || !err.isForbidden) return false;
  const hay = `${err.code} ${err.detail}`.toLowerCase();
  return (
    hay.includes("storefront.customization") ||
    hay.includes("entitlement") ||
    hay.includes("not_in_plan") ||
    hay.includes("not in your plan")
  );
}
