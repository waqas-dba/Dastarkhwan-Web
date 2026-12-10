/**
 * Custom-domain status + host helpers (Phase 8). Pure and shared by the
 * tenant settings page and the platform oversight page. Statuses are always
 * shown as icon + words — never colour alone.
 *
 * Honesty rule: registering + proving a domain does NOT make it serve the
 * shop (no DNS pointing step, no host routing yet). Status words must say
 * "proved / chosen", never "live" — customers reach the shop at /s/{slug}.
 */

export type DomainStatusKey = "waiting" | "ready" | "live" | "problem";

export interface DomainStatusView {
  key: DomainStatusKey;
  label: string;
  hint: string;
}

const VIEWS: Record<DomainStatusKey, DomainStatusView> = {
  waiting: {
    key: "waiting",
    label: "Waiting",
    hint: "We have not found the proof line yet. Add it where you bought your address, then press Check now.",
  },
  ready: {
    key: "ready",
    label: "Proved",
    hint: "We found the proof line — this address is yours. Pointing it at your shop is not live yet, so customers still use your /s/ address for now.",
  },
  live: {
    key: "live",
    label: "Chosen as main",
    hint: "You chose this as your main address. Pointing it at your shop is not live yet — customers still reach your shop at your /s/ address, which keeps working.",
  },
  problem: {
    key: "problem",
    label: "Not working",
    hint: "Something is wrong with this address. Check the proof line where you bought it, or remove it and start again.",
  },
};

/** Map a server status to the plain view. The backend enum
 *  StoreDomainStatus { Pending, Verified, Active } serializes NUMERICALLY
 *  (0|1|2 — no JsonStringEnumConverter), so numbers are the real wire shape;
 *  string names are kept as a defensive fallback. */
export function domainStatusView(raw: unknown): DomainStatusView {
  if (raw === 0 || raw === "0") return VIEWS.waiting;
  if (raw === 1 || raw === "1") return VIEWS.ready;
  if (raw === 2 || raw === "2") return VIEWS.live;
  const s = String(raw ?? "").trim().toLowerCase();
  if (["live", "active", "primary", "isprimary"].includes(s)) return VIEWS.live;
  if (["ready", "verified", "confirmed", "ok"].includes(s)) return VIEWS.ready;
  if (["failed", "error", "invalid", "rejected", "problem"].includes(s)) return VIEWS.problem;
  return VIEWS.waiting;
}

const HOST_RE =
  /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/** Clean up what an owner typed into a plain host: strips http(s)://, any
 *  path and trailing slashes, lowercases. Returns null when it cannot be a
 *  web address (no dot, spaces, bad characters…). */
export function normalizeHost(input: string): string | null {
  let h = input.trim().toLowerCase();
  h = h.replace(/^https?:\/\//, "");
  h = h.split("/")[0] ?? "";
  h = h.replace(/\.+$/, "");
  if (!h || h.length > 253) return null;
  return HOST_RE.test(h) ? h : null;
}
