import { beforeEach, describe, expect, it } from "vitest";
import {
  branchSwitchCartMessage,
  clearBranchSwitchCartNotice,
  loadBranchSwitchCartNotice,
  moveCartToBranch,
  noteBranchSwitchCart,
  shopStorageKey,
  type CartLine,
} from "./cart";
import { loadGuestDetails, saveGuestDetails, validSavedPin } from "./guestDetails";

/** Must-fix round (2026-12-17) item 10: branch-switch cart
 *  revalidation notice + saved-pin coordinate validation. */

function seedCart(branch: string, quantities: number[]) {
  const lines: CartLine[] = quantities.map((quantity, i) => ({
    key: `k${i}`,
    orderCode: `1-0.${i}`,
    name: `Food ${i}`,
    unitPrice: 100,
    quantity,
    modifiers: [],
  }));
  sessionStorage.setItem(shopStorageKey("cart", "shop", branch), JSON.stringify(lines));
}

describe("saved pin coordinate validation", () => {
  beforeEach(() => localStorage.clear());

  it("accepts a real pin and rejects out-of-range / placeholder / one-sided", () => {
    expect(validSavedPin(33.7, 73.0)).toEqual({ latitude: 33.7, longitude: 73.0 });
    expect(validSavedPin(999, 73.0)).toBeNull();
    expect(validSavedPin(33.7, -999)).toBeNull();
    expect(validSavedPin(0, 0)).toBeNull();
    expect(validSavedPin(33.7, null)).toBeNull();
    expect(validSavedPin(null, 73.0)).toBeNull();
    expect(validSavedPin(Number.NaN, 73.0)).toBeNull();
    expect(validSavedPin("33.7", 73.0)).toBeNull();
  });

  it("drops a corrupt saved pin on load but keeps name/phone/address", () => {
    localStorage.setItem(
      "dk.guest.shop",
      JSON.stringify({
        name: "Guest One", phone: "03217778888", address: "House 1",
        latitude: 999, longitude: 73.0,
      }),
    );
    expect(loadGuestDetails("shop")).toEqual({
      name: "Guest One", phone: "03217778888", address: "House 1",
    });
  });

  it("never persists an invalid pin; a valid pin round-trips", () => {
    saveGuestDetails("shop", {
      name: "Guest One", phone: "03217778888", address: "House 1",
      latitude: 0, longitude: 0,
    });
    expect(loadGuestDetails("shop")?.latitude).toBeUndefined();

    saveGuestDetails("shop", {
      name: "Guest One", phone: "03217778888", address: "House 1",
      latitude: 33.7, longitude: 73.0,
    });
    expect(loadGuestDetails("shop")).toMatchObject({ latitude: 33.7, longitude: 73.0 });
  });
});

describe("branch-switch cart revalidation notice", () => {
  beforeEach(() => sessionStorage.clear());

  it("records a switch that swaps carts and only shows at the destination", () => {
    seedCart("main", [2]);
    seedCart("north", [1]);
    noteBranchSwitchCart("shop", "main", "north");
    const notice = loadBranchSwitchCartNotice("shop", "north");
    expect(notice).toMatchObject({ fromCode: "main", toCode: "north", sourceCount: 2, targetCount: 1 });
    expect(loadBranchSwitchCartNotice("shop", "main")).toBeNull();
    clearBranchSwitchCartNotice("shop");
    expect(loadBranchSwitchCartNotice("shop", "north")).toBeNull();
  });

  it("records nothing when neither branch has a cart or the branch is unchanged", () => {
    noteBranchSwitchCart("shop", "main", "north");
    expect(loadBranchSwitchCartNotice("shop", "north")).toBeNull();
    seedCart("main", [1]);
    noteBranchSwitchCart("shop", "main", "main");
    expect(loadBranchSwitchCartNotice("shop", "main")).toBeNull();
  });

  it("moveCartToBranch reports moved vs kept-existing truthfully", () => {
    seedCart("main", [2]);
    expect(moveCartToBranch("shop", "main", "north")).toBe("moved");
    seedCart("south", [1]);
    expect(moveCartToBranch("shop", "main", "south")).toBe("kept-existing");
    expect(moveCartToBranch("shop", "empty-branch", "east")).toBe("empty");
    expect(moveCartToBranch("shop", "main", "main")).toBe("same");
  });

  it("message explains the swap and the revalidation outcome", () => {
    const base = {
      fromCode: "main", toCode: "north", sourceCount: 2, targetCount: 0,
      moved: false, keptExisting: false,
    };
    // Previous cart left behind, destination empty.
    expect(branchSwitchCartMessage(base, {
      branchName: "North Branch", cartCount: 0, checked: true,
      unavailableCount: 0, priceChanged: false,
    })).toContain("still saved there");
    // Unavailable at the new branch: named as kept, not removed.
    const unavailable = branchSwitchCartMessage(
      { ...base, targetCount: 3 },
      { branchName: "North Branch", cartCount: 3, checked: true, unavailableCount: 1, priceChanged: false },
    );
    expect(unavailable).toContain("not available here");
    expect(unavailable).toContain("Nothing was removed");
    // Price drift at the new branch.
    expect(branchSwitchCartMessage(
      { ...base, moved: true },
      { branchName: "North Branch", cartCount: 2, checked: true, unavailableCount: 0, priceChanged: true },
    )).toContain("prices are different at this branch");
    // Kept-existing: previous cart explicitly not merged.
    expect(branchSwitchCartMessage(
      { ...base, targetCount: 1, keptExisting: true },
      { branchName: "North Branch", cartCount: 1, checked: true, unavailableCount: 0, priceChanged: false },
    )).toContain("was not merged");
    // Menu not loaded yet: says it is checking, never claims a result.
    expect(branchSwitchCartMessage(
      { ...base, moved: true },
      { branchName: "North Branch", cartCount: 2, checked: false, unavailableCount: 0, priceChanged: false },
    )).toContain("Checking your cart");
  });
});
