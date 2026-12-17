import { describe, expect, it } from "vitest";
import {
  forgetSessionGuest,
  rememberGuestOnDevice,
  rememberSessionGuest,
  rememberedGuest,
  sessionGuest,
} from "./guest";

/** B7 (UX-020): guest capture-once. Device remember is opt-in only;
 *  session remember is per table and forgotten when the table ends. */

function fakeStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
    map,
  };
}

describe("device remember (opt-in, scoped per person + business)", () => {
  const scope = { userId: "u1", tenantId: "t1" };
  it("nothing is remembered by default", () => {
    expect(rememberedGuest(scope, fakeStorage())).toBeNull();
  });
  it("remembers only when written, and forgets on null/empty", () => {
    const storage = fakeStorage();
    rememberGuestOnDevice(scope, { name: "Ali", phone: "03001234567" }, storage);
    expect(rememberedGuest(scope, storage)).toEqual({ name: "Ali", phone: "03001234567" });
    rememberGuestOnDevice(scope, null, storage);
    expect(rememberedGuest(scope, storage)).toBeNull();
    rememberGuestOnDevice(scope, { name: "  ", phone: "" }, storage);
    expect(rememberedGuest(scope, storage)).toBeNull();
  });
  it("another person or business on the same device sees nothing", () => {
    const storage = fakeStorage();
    rememberGuestOnDevice(scope, { name: "Ali", phone: "03001234567" }, storage);
    expect(rememberedGuest({ userId: "u2", tenantId: "t1" }, storage)).toBeNull();
    expect(rememberedGuest({ userId: "u1", tenantId: "t2" }, storage)).toBeNull();
    // Forgetting under another scope does not touch this scope's guest.
    rememberGuestOnDevice({ userId: "u2", tenantId: "t1" }, null, storage);
    expect(rememberedGuest(scope, storage)).toEqual({ name: "Ali", phone: "03001234567" });
  });
  it("no scope stores nothing and prefills nothing", () => {
    const storage = fakeStorage();
    rememberGuestOnDevice(null, { name: "Ali", phone: "03001234567" }, storage);
    expect(storage.map.size).toBe(0);
    expect(rememberedGuest(null, storage)).toBeNull();
    expect(rememberedGuest({ userId: "", tenantId: "t1" }, storage)).toBeNull();
  });
  it("expires after 30 days and is removed", () => {
    const storage = fakeStorage();
    const t0 = 1_700_000_000_000;
    rememberGuestOnDevice(scope, { name: "Ali", phone: "03001234567" }, storage, t0);
    expect(rememberedGuest(scope, storage, t0 + 29 * 86400000)).not.toBeNull();
    expect(rememberedGuest(scope, storage, t0 + 31 * 86400000)).toBeNull();
    expect(storage.map.size).toBe(0);
  });
  it("legacy unscoped key is purged and never prefilled", () => {
    const storage = fakeStorage();
    storage.setItem(
      "dastarkhwan.rememberedGuest",
      JSON.stringify({ name: "Old Guest", phone: "03009999999" }),
    );
    expect(rememberedGuest(scope, storage)).toBeNull();
    expect(storage.getItem("dastarkhwan.rememberedGuest")).toBeNull();
  });
  it("corrupt stored value reads as nothing remembered", () => {
    const storage = fakeStorage();
    storage.setItem("dastarkhwan.rememberedGuest.t1.u1", "{nope");
    expect(rememberedGuest(scope, storage)).toBeNull();
  });
});

describe("session remember (capture once per table)", () => {
  it("is scoped to the table session and forgettable", () => {
    const storage = fakeStorage();
    rememberSessionGuest("s1", { name: "Ali", phone: "03001234567" }, storage);
    expect(sessionGuest("s1", storage)).toEqual({ name: "Ali", phone: "03001234567" });
    expect(sessionGuest("s2", storage)).toBeNull();
    forgetSessionGuest("s1", storage);
    expect(sessionGuest("s1", storage)).toBeNull();
  });
});
