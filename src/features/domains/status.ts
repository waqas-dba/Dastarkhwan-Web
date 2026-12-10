/**
 * Custom-domain status + host helpers (Phase 8). Pure and shared by the
 * tenant settings page and the platform oversight page. Statuses are always
 * shown as icon + words — never colour alone.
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
    label: "Ready",
    hint: "Your address is proved and ready. Make it your main address when you are ready.",
  },
  live: {
    key: "live",
    label: "Live",
    hint: "Customers can open your shop at this address now.",
  },
  problem: {
    key: "problem",
    label: "Not working",
    hint: "Something is wrong with this address. Check the proof line where you bought it, or remove it and start again.",
  },
};

/** Map a server status (string, any casing; defensive) to the plain view. */
export function domainStatusView(raw: unknown): DomainStatusView {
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
