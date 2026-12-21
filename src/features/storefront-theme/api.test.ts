import { describe, expect, it, vi } from "vitest";

const apiRequest = vi.fn(async () => ({}));
vi.mock("@/lib/api/client", () => ({
  apiRequest: (...args: unknown[]) => apiRequest(...(args as [])),
}));

import { saveStorefrontDraft } from "./api";
import { DEFAULT_STOREFRONT_CONFIG } from "./theme";

describe("draft-save concurrency contract", () => {
  it("sends the row updatedAtUtc as expectedUpdatedAtUtc (save→publish→save)", async () => {
    // Cross-contract pin: publish moves updatedAtUtc but not
    // draftUpdatedAtUtc, and the backend compares
    // expectedUpdatedAtUtc against updatedAtUtc — sending the draft
    // stamp 409'd the first save after every publish.
    await saveStorefrontDraft(DEFAULT_STOREFRONT_CONFIG, {
      updatedAtUtc: "2026-12-21T10:05:00Z",
      concurrencyStamp: "stamp-2",
    });
    expect(apiRequest).toHaveBeenCalledWith("/store/storefront-config/draft", {
      method: "PUT",
      body: {
        config: DEFAULT_STOREFRONT_CONFIG,
        expectedUpdatedAtUtc: "2026-12-21T10:05:00Z",
        expectedConcurrencyStamp: "stamp-2",
      },
    });
  });
});
