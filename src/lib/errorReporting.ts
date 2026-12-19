/**
 * Client error telemetry hook (OPS-03, 2026-12-19): render crashes,
 * window errors and unhandled rejections previously white-screened
 * or vanished silently. There is no frontend error-ingest endpoint
 * yet (the monitoring service only receives server-side reports), so
 * the default sink is one structured console line and
 * setClientErrorReporter() is the pluggable hook the monitoring
 * wiring will register when an ingest endpoint exists. No paid
 * service, no new dependency.
 *
 * Privacy: the event carries only the error name, a truncated
 * message scrubbed of order numbers (DK-…), emails, phone numbers,
 * token-bearing URLs, GUIDs and short alphanumeric ids, and the
 * path with id/token segments redacted (table tokens and order
 * numbers live in paths, and both can be short). No query string,
 * no user/tenant identity, no form data, no stack. Reporting never
 * throws and never blocks the UI.
 */
export type ClientErrorKind = "render" | "window" | "rejection" | "route";

export interface ClientErrorEvent {
  kind: ClientErrorKind;
  name: string;
  message: string;
  /** Redacted pathname only — never the query string. */
  path: string;
  at: string;
}

type ClientErrorReporter = (event: ClientErrorEvent) => void;

let reporter: ClientErrorReporter | null = null;
const seen = new Set<string>();
let reported = 0;

/** Register the real sink (monitoring ingest) when one exists;
 *  pass null to return to the structured-console default. Setting a
 *  reporter resets the dedupe/cap state so a newly wired sink is not
 *  starved by errors the console already saw. */
export function setClientErrorReporter(next: ClientErrorReporter | null): void {
  reporter = next;
  seen.clear();
  reported = 0;
}

/** Path parents whose child segment is an id/token, however short
 *  or alphabetic (a table token or DK-… order number need not be
 *  long or numeric). Known literal children (orders/new,
 *  tables/sessions/…) stay readable. Public slugs/branch codes are
 *  not listed: they are already in every shared shop link. */
const ID_PARENTS = new Set([
  "t",
  "order",
  "orders",
  "customers",
  "tenants",
  "products",
  "sessions",
  "tables",
]);
const LITERAL_SEGMENTS = new Set(["new", "sessions", "receipt"]);

function redactSegment(segment: string, prev: string): string {
  if (!segment) return segment;
  // Public build assets keep their name: which chunk failed is the
  // diagnostic, and the hash in it is not a secret.
  if (/\.(?:js|css)$/i.test(segment)) return segment;
  // Any digit-bearing segment is treated as an id (DK-main-101,
  // o1, GUIDs, numerics); no route literal contains a digit.
  if (
    segment.length > 20 ||
    /\d/.test(segment) ||
    (ID_PARENTS.has(prev) && !LITERAL_SEGMENTS.has(segment))
  ) {
    return ":id";
  }
  return segment;
}

function redactPath(path: string): string {
  const parts = path.split("/");
  return parts.map((segment, i) => redactSegment(segment, parts[i - 1] ?? "")).join("/");
}

function safePath(): string {
  try {
    return redactPath(window.location.pathname);
  } catch {
    return "";
  }
}

/** Scrub a free-text message. Error text routinely embeds the very
 *  values the path redaction hides — order numbers, customer
 *  emails/phones, URLs carrying table/order tokens, entity ids —
 *  so each known shape is replaced while the surrounding diagnostic
 *  words (and public asset names) survive. */
function redactMessage(raw: string): string {
  return raw
    // Absolute URLs: drop scheme/host/query/fragment (tokens live
    // there), keep the redacted path.
    .replace(/https?:\/\/[^\s'")\]]+/gi, (url) => {
      const path = /^https?:\/\/[^/]+(\/[^\s?#]*)?/i.exec(url)?.[1];
      return path ? redactPath(path.replace(/[.,;:]+$/, "")) : "[url]";
    })
    // Relative paths in text (/t/<token>, /s/<slug>/order/DK-…).
    .replace(/(?:\/[A-Za-z0-9\-._~%]+)+\/?(?:\?[^\s'")\]]*)?/g, (path) =>
      redactPath((path.split("?")[0] ?? "").replace(/[.,;:]+$/, "")),
    )
    // Leftover bare query/fragment assignments (?token=, #otp=).
    .replace(/[?#][^\s'"]*=[^\s'"]*/g, "")
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[email]")
    .replace(/\bDK-[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*/gi, "[order]")
    .replace(
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
      "[id]",
    )
    .replace(/\bBearer\s+[A-Za-z0-9._\-~+/=]+/gi, "Bearer [redacted]")
    .replace(
      /\b(token|secret|password|passwd|pwd|api[-_]?key|authorization|session|cookie|otp|code)(\s*[:=]\s*)[^\s'",;]+/gi,
      "$1$2[redacted]",
    )
    // Phone-shaped digit runs (+92 300 …, 0300-…, 0092…): 10–15
    // digits with spaces/hyphens. Dates (8 digits) and status
    // codes survive; a bare long number is an id, not a phone.
    .replace(/\+?\d[\d\s-]{8,}\d/g, (run) => {
      const digits = run.replace(/\D/g, "").length;
      if (digits < 10 || digits > 15) return run;
      return /^(\+|0)/.test(run) ? "[phone]" : "[id]";
    })
    // Long opaque tokens (table/order tokens, JWT segments), then
    // short alphanumeric ids (o1, ko1, abc123, ord-123, user_42).
    // Asset filenames are exempt: Page-abc123.js is public.
    .replace(
      /\b(?=[A-Za-z0-9_-]{20,}\b)(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]+\b(?!\.(?:js|css)\b)/g,
      "[id]",
    )
    .replace(/\b[A-Za-z0-9_-]{32,}\b(?!\.(?:js|css)\b)/g, "[id]")
    .replace(/\b[A-Za-z]{1,4}\d{1,6}\b(?!\.(?:js|css)\b)/g, "[id]")
    .replace(/\b[A-Za-z]{2,}-[A-Za-z0-9]*\d[A-Za-z0-9]*\b(?!\.(?:js|css)\b)/g, "[id]")
    .replace(/\b[A-Za-z]+_\d+\b/g, "[id]");
}

export function reportClientError(kind: ClientErrorKind, error: unknown): void {
  try {
    // The name is scrubbed too: a custom error name is free text.
    const name = redactMessage(
      error instanceof Error ? error.name : "UnknownError",
    ).slice(0, 64);
    // Non-Error throwables (strings keep their text; objects are
    // dropped rather than reported as "[object Object]" or leaked).
    const raw =
      error instanceof Error ? error.message : typeof error === "string" ? error : "";
    // Scrub PII/token shapes, then truncate so one error cannot
    // flood a sink.
    const message = redactMessage(raw).slice(0, 300);
    // Benign browser noise, not a crash; reporting it would bury
    // real failures.
    if (!message || message.startsWith("ResizeObserver loop")) return;
    // One report per distinct failure per load, hard-capped: a crash
    // loop (retry → crash → retry) must not spam the sink.
    const key = `${kind}:${name}:${message}`;
    if (seen.has(key) || reported >= 20) return;
    seen.add(key);
    reported += 1;
    const event: ClientErrorEvent = {
      kind,
      name,
      message,
      path: safePath(),
      at: new Date().toISOString(),
    };
    if (reporter) reporter(event);
    else console.error("[dastarkhwan] client error", event);
  } catch {
    // Telemetry must never become the failure it reports.
  }
}

let installed = false;

/** Window-level capture for errors React cannot see: async throws
 *  and unhandled promise rejections. Idempotent; resource load
 *  failures (an image 404) carry no error object and are skipped —
 *  they are not crashes and the page already handles them. */
export function installGlobalErrorHandlers(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (event) => {
    if (event.error) reportClientError("window", event.error);
  });
  window.addEventListener("unhandledrejection", (event) => {
    reportClientError("rejection", event.reason);
  });
}
