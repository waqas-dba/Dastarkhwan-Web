import { describe, expect, it } from "vitest";
import {
  branchLinkRedirect,
  customDomainStripSlug,
  isReservedSlug,
  legacyShopRedirect,
  shopAddressUrl,
  shopBase,
  shopOrderPath,
  shopPagePath,
} from "./shopLinks";

describe("shop links — one free-vs-custom helper", () => {
  it("free base carries the business name once; custom base never repeats it", () => {
    expect(shopBase("thori-foods", false)).toBe("/thori-foods");
    expect(shopBase("thori-foods", true)).toBe("");
    expect(shopPagePath("/thori-foods", "home")).toBe("/thori-foods");
    expect(shopPagePath("", "home")).toBe("/");
    expect(shopPagePath("/thori-foods", "menu")).toBe("/thori-foods/menu");
    expect(shopPagePath("", "menu")).toBe("/menu");
    expect(shopPagePath("/thori-foods", "checkout")).toBe("/thori-foods/checkout");
    expect(shopPagePath("", "checkout")).toBe("/checkout");
    expect(shopPagePath("/thori-foods", "contact")).toBe("/thori-foods/contact");
    expect(shopPagePath("", "contact")).toBe("/contact");
    expect(shopOrderPath("/thori-foods", "DK-1")).toBe("/thori-foods/order/DK-1");
    expect(shopOrderPath("", "DK-1")).toBe("/order/DK-1");
  });

  it("shared address is free unless the Domain page passes the own host", () => {
    expect(shopAddressUrl("https://dastarkhwan.pk/", "thori-foods")).toBe(
      "https://dastarkhwan.pk/thori-foods",
    );
    expect(shopAddressUrl("https://dastarkhwan.pk", "thori-foods", "www.thori-foods.pk")).toBe(
      "https://www.thori-foods.pk",
    );
  });

  it("reserved names are never a shop slug", () => {
    for (const name of [
      "app", "platform", "login", "pricing", "features", "contact", "privacy", "terms", "t", "s",
      "menu", "checkout", "order", "branches", "hours", "about", "ordering-terms", "faq",
      "how-it-works", "design-system", "verify-email", "forgot-password", "reset-password",
      "activate-employee", "change-password", "google",
    ]) {
      expect(isReservedSlug(name)).toBe(true);
    }
    expect(isReservedSlug("thori-foods")).toBe(false);
  });

  it("old /s/ links redirect clean, same page, branch/order/query kept", () => {
    expect(legacyShopRedirect("/s/thori-foods")).toBe("/thori-foods");
    expect(legacyShopRedirect("/s/thori-foods/checkout", "?branch=main&type=delivery")).toBe(
      "/thori-foods/checkout?branch=main&type=delivery",
    );
    expect(legacyShopRedirect("/s/thori-foods/order/DK-1", "", "#t=abc")).toBe(
      "/thori-foods/order/DK-1#t=abc",
    );
    expect(legacyShopRedirect("/s/thori-foods/contact")).toBe("/thori-foods/contact");
    expect(legacyShopRedirect("/s/thori-foods/menu")).toBe("/thori-foods/menu");
    expect(legacyShopRedirect("/app/orders")).toBeNull();
  });

  it("old branch links land on the tenant address (branch chosen inside)", () => {
    expect(legacyShopRedirect("/s/thori-foods/b/main")).toBe("/thori-foods");
    expect(legacyShopRedirect("/s/thori-foods/branches/main", "?cart=1")).toBe("/thori-foods?cart=1");
    expect(branchLinkRedirect("/thori-foods/b/main")).toBe("/thori-foods");
    expect(branchLinkRedirect("/thori-foods/branches/main")).toBe("/thori-foods");
    expect(branchLinkRedirect("/thori-foods/branches")).toBeNull();
  });

  it("slug repeated on the own domain redirects to the clean page", () => {
    expect(customDomainStripSlug("/thori-foods", "thori-foods")).toBe("/");
    expect(customDomainStripSlug("/thori-foods/menu", "thori-foods")).toBe("/menu");
    expect(customDomainStripSlug("/thori-foods/checkout", "thori-foods", "?branch=main")).toBe(
      "/checkout?branch=main",
    );
    expect(customDomainStripSlug("/thori-foods/order/DK-1", "thori-foods")).toBe("/order/DK-1");
    expect(customDomainStripSlug("/menu", "thori-foods")).toBeNull();
    expect(customDomainStripSlug("/other-shop/menu", "thori-foods")).toBeNull();
  });
});
