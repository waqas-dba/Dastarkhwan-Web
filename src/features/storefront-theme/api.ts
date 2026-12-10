import { z } from "zod";
import { apiRequest } from "@/lib/api/client";
import { ApiProblem } from "@/lib/api/problem";
import { sanitizeConfig, type StorefrontConfig } from "./theme";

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
  updatedAtUtc?: string | null;
}

/** Shape-only validation (the server enforces the allowlist + entitlement).
 *  Mirrors theme.ts exactly so a bad local state never reaches the wire. */
export const storefrontConfigSchema = z.object({
  template: z.enum(["classic", "modern"]),
  primaryColor: z.enum(["green", "teal", "maroon", "charcoal", "saffron-dark"]),
  accentColor: z.enum(["green", "teal", "maroon", "charcoal", "saffron-dark"]),
  showCover: z.boolean(),
  showHours: z.boolean(),
  showAbout: z.boolean(),
  showBranches: z.boolean(),
  sectionOrder: z
    .array(z.enum(["menu", "about", "hours", "branches", "contact"]))
    .min(1),
});

export async function getStorefrontConfig(): Promise<StorefrontConfigState> {
  const raw = await apiRequest<{
    draft?: unknown;
    published?: unknown;
    updatedAtUtc?: string | null;
  }>("/store/storefront-config");
  return {
    draft: raw?.draft != null ? sanitizeConfig(raw.draft) : null,
    published: raw?.published != null ? sanitizeConfig(raw.published) : null,
    updatedAtUtc: raw?.updatedAtUtc ?? null,
  };
}

export function saveStorefrontDraft(config: StorefrontConfig): Promise<unknown> {
  return apiRequest("/store/storefront-config/draft", {
    method: "PUT",
    body: { config },
  });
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
