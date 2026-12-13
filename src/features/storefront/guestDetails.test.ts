import { beforeEach, describe, expect, it } from "vitest";
import { clearGuestDetails, loadGuestDetails, saveGuestDetails } from "./guestDetails";

describe("remembered guest details (device-local, per store)", () => {
  beforeEach(() => localStorage.clear());

  it("round-trips name/phone/address per slug and isolates stores", () => {
    saveGuestDetails("shop", { name: "Guest One", phone: "03217778888", address: "House 1" });
    expect(loadGuestDetails("shop")).toEqual({
      name: "Guest One",
      phone: "03217778888",
      address: "House 1",
    });
    expect(loadGuestDetails("other-shop")).toBeNull();
  });

  it("clear removes them (shared-phone control)", () => {
    saveGuestDetails("shop", { name: "Guest One", phone: "03217778888", address: "" });
    clearGuestDetails("shop");
    expect(loadGuestDetails("shop")).toBeNull();
  });

  it("corrupt or empty storage reads as nothing saved, never throws", () => {
    localStorage.setItem("dk.guest.shop", "{not json");
    expect(loadGuestDetails("shop")).toBeNull();
    saveGuestDetails("shop", { name: "  ", phone: "", address: "" });
    expect(loadGuestDetails("shop")).toBeNull();
  });

  it("stores no payment field — COD/cash only, nothing to remember", () => {
    saveGuestDetails("shop", { name: "Guest One", phone: "03217778888", address: "House 1" });
    const raw = localStorage.getItem("dk.guest.shop") ?? "";
    expect(Object.keys(JSON.parse(raw)).sort()).toEqual(["address", "name", "phone"]);
  });
});
