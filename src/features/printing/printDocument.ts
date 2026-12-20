import type { PaperWidthMm } from "./printerPrefs";

/**
 * Thermal print mechanics (printer MVP, audit §5.1): a hidden iframe
 * with `srcdoc` + `contentWindow.print()` — style isolation from
 * Tailwind/the shell/dialogs, no popup blocker, and the print dialog
 * contains only the ticket. The `@page` size is injected per print
 * (paper width + measured content height; `size: 80mm auto` is
 * invalid CSS and Chrome silently falls back to A4). Printable
 * content is narrower than the roll (80mm roll ≈ 72mm printable,
 * 58mm ≈ 48mm) and centred, so totals never clip at the right edge.
 *
 * Honesty: `afterprint` fires on cancel too and the browser cannot
 * know paper came out — callers must never claim a physical print
 * succeeded. This helper only opens the browser print window.
 */

/** The browser print window itself could not be opened (as opposed
 *  to a server failure fetching the document). Callers classify by
 *  type, never by message text (review F-2). */
export class PrintWindowUnavailableError extends Error {
  constructor() {
    super("print window unavailable");
    this.name = "PrintWindowUnavailableError";
  }
}

export function printableWidthMm(paperWidthMm: PaperWidthMm): number {
  return paperWidthMm === 58 ? 48 : 72;
}

/** Escape every interpolated string before it enters print HTML
 *  (order/customer/menu text is user input). Mirrors the table-QR
 *  print sheet's escape helper. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Coerce a numeric interpolation (quantity, tax/service rate) before
 *  it enters print HTML (review F-2): the value is re-parsed as a
 *  number, so even a server contract break that sent a string cannot
 *  smuggle markup onto paper. Non-finite values print as 0. */
export function printNumber(value: number): string {
  const n = Number(value);
  return Number.isFinite(n) ? String(n) : "0";
}

/** `@page` rule for one print. Height is the measured content height
 *  in mm; the 297mm fallback matches the common driver "Roll Paper
 *  80×297" setting until measurement replaces it. */
export function pageRule(paperWidthMm: PaperWidthMm, heightMm?: number): string {
  const width = paperWidthMm === 58 ? 58 : 80;
  const height =
    heightMm != null && Number.isFinite(heightMm) && heightMm > 0
      ? Math.ceil(heightMm)
      : 297;
  return `@page { size: ${width}mm ${height}mm; margin: 0; }`;
}

/** CSS pixels → millimetres (CSS reference pixel: 96px = 25.4mm). */
export function pxToMm(px: number): number {
  return (px * 25.4) / 96;
}

const PRINT_CSS = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { background: #fff; color: #000; }
  body {
    font-family: -apple-system, "Segoe UI", Roboto, "Noto Sans", Arial, sans-serif;
    font-size: 12px; line-height: 1.35;
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
  }
  body.paper-58 { font-size: 11px; }
  .ticket { margin: 0 auto; padding: 2mm 0 4mm; overflow-wrap: anywhere; }
  .center { text-align: center; }
  .muted { color: #222; }
  .small { font-size: 11px; }
  body.paper-58 .small { font-size: 10px; }
  .store-name { font-size: 20px; font-weight: 800; line-height: 1.15; }
  body.paper-58 .store-name { font-size: 17px; }
  .order-number { font-size: 16px; font-weight: 800; }
  .type-line { font-size: 14px; font-weight: 700; }
  .table-line { font-size: 20px; font-weight: 800; line-height: 1.2; }
  body.paper-58 .table-line { font-size: 17px; }
  .logo { display: block; margin: 0 auto 1.5mm; max-width: 40mm; max-height: 20mm;
    object-fit: contain; filter: grayscale(1) contrast(1.4); }
  body.paper-58 .logo { max-width: 32mm; }
  .rule { border-top: 1px dashed #000; margin: 2mm 0; }
  .rule-solid { border-top: 2px solid #000; margin: 2mm 0; }
  .row { display: flex; justify-content: space-between; gap: 3mm; }
  .row .amount { white-space: nowrap; text-align: right; direction: ltr; unicode-bidi: isolate; }
  .item { padding: 1.2mm 0; }
  .item + .item { border-top: 1px dotted #555; }
  .item-head { display: flex; justify-content: space-between; gap: 3mm; font-weight: 700; }
  .item-head .amount { white-space: nowrap; text-align: right; direction: ltr; unicode-bidi: isolate; }
  .sub { padding-left: 4mm; }
  .total-row { font-size: 16px; font-weight: 800; }
  body.paper-58 .total-row { font-size: 15px; }
  .footer { text-align: center; margin-top: 3mm; font-weight: 600; }
  .test-banner { text-align: center; font-weight: 800; font-size: 14px;
    border: 2px solid #000; padding: 1.5mm; margin-bottom: 2mm; }
  /* Kitchen ticket: read at arm's length in a hot kitchen. */
  .kitchen-order { font-size: 30px; font-weight: 900; line-height: 1.1; text-align: center; }
  body.paper-58 .kitchen-order { font-size: 24px; }
  .kitchen-type { font-size: 18px; font-weight: 800; text-align: center; }
  body.paper-58 .kitchen-type { font-size: 16px; }
  .kitchen-table { font-size: 24px; font-weight: 900; text-align: center; line-height: 1.15; }
  body.paper-58 .kitchen-table { font-size: 20px; }
  .kitchen-item { padding: 1.8mm 0; font-size: 16px; font-weight: 700; line-height: 1.3; }
  body.paper-58 .kitchen-item { font-size: 14px; }
  .kitchen-item + .kitchen-item { border-top: 1px dashed #000; }
  .kitchen-sub { padding-left: 6mm; font-size: 14px; font-weight: 600; }
  body.paper-58 .kitchen-sub { font-size: 12px; }
  .prep { font-weight: 800; }
`;

/** Wrap ticket body HTML in a standalone print document. Pure — the
 *  same document the iframe prints and the preview evidence renders. */
export function buildPrintDocument(
  bodyHtml: string,
  paperWidthMm: PaperWidthMm,
  title: string,
): string {
  const width = paperWidthMm === 58 ? 58 : 80;
  const printable = printableWidthMm(width);
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    `<title>${escapeHtml(title)}</title>`,
    `<style>${pageRule(width)}${PRINT_CSS}` +
      `.ticket { width: ${printable}mm; }</style>`,
    "</head>",
    `<body class="paper-${width}"><main class="ticket">${bodyHtml}</main></body>`,
    "</html>",
  ].join("\n");
}

const LOAD_TIMEOUT_MS = 5_000;
const FONT_TIMEOUT_MS = 1_000;
const LOGO_TIMEOUT_MS = 1_500;
/** Frame cleanup is afterprint-first (review F-3): the frame must
 *  never be removed while its print dialog may still be open, and on
 *  browsers where print() does not block page timers a short timer
 *  could do exactly that. This long fallback only stops a leaked
 *  frame when afterprint never fires; a new print never removes a
 *  previous frame either — each frame cleans up after itself. */
const CLEANUP_FALLBACK_MS = 10 * 60_000;

const liveFrames = new Map<HTMLIFrameElement, number>();

function removeFrame(frame: HTMLIFrameElement) {
  const timer = liveFrames.get(frame);
  if (timer !== undefined) window.clearTimeout(timer);
  liveFrames.delete(frame);
  frame.remove();
}

function withTimeout(promise: Promise<unknown>, ms: number): Promise<void> {
  return Promise.race([
    promise.then(
      () => undefined,
      () => undefined,
    ),
    new Promise<void>((resolve) => window.setTimeout(resolve, ms)),
  ]);
}

/** Wait for images (the shop logo) to decode; any that fail or time
 *  out are removed so the ticket prints without a broken box. The
 *  store name is always text, so identity never depends on the logo. */
async function settleImages(doc: Document): Promise<void> {
  const images = Array.from(doc.images);
  if (images.length === 0) return;
  await withTimeout(
    Promise.all(
      images.map((img) =>
        typeof img.decode === "function"
          ? img.decode().catch(() => undefined)
          : Promise.resolve(),
      ),
    ),
    LOGO_TIMEOUT_MS,
  );
  for (const img of images) {
    if (!img.complete || img.naturalWidth === 0) img.remove();
  }
}

/**
 * Open the browser print window for one ticket. Resolves once the
 * print window has been asked to open — NOT proof paper came out
 * (the person may cancel, the printer may be off). Rejects only when
 * the print document itself could not be prepared, so callers can
 * show a plain retry message. Printing never touches order state:
 * this helper makes no API calls at all.
 */
export async function printHtmlDocument(
  bodyHtml: string,
  paperWidthMm: PaperWidthMm,
  title: string,
): Promise<void> {
  const width = paperWidthMm === 58 ? 58 : 80;
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("title", title);
  // Sandboxed (review F-2): no allow-scripts, so nothing in the
  // ticket document can run even if an escaping miss ever let markup
  // through. allow-same-origin keeps the ticket measurable/styleable
  // from here, allow-modals lets print() open the dialog — verified
  // in Chromium (beforeprint/afterprint fire; without allow-modals
  // the print call is ignored).
  frame.setAttribute("sandbox", "allow-modals allow-same-origin");
  frame.dataset.printFrame = "true";
  frame.style.position = "fixed";
  frame.style.left = "-10000px";
  frame.style.top = "0";
  frame.style.width = `${width}mm`;
  frame.style.height = "100px";
  frame.style.border = "0";
  // Offscreen only: display:none/visibility:hidden frames can print
  // blank in some browsers, and the width must stay real for layout
  // measurement.
  document.body.appendChild(frame);

  try {
    const loaded = new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(
        () => reject(new Error("print document did not load")),
        LOAD_TIMEOUT_MS,
      );
      frame.addEventListener(
        "load",
        () => {
          window.clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
    });
    frame.srcdoc = buildPrintDocument(bodyHtml, width, title);
    await loaded;

    const win = frame.contentWindow;
    const doc = frame.contentDocument;
    if (!win || !doc) throw new PrintWindowUnavailableError();

    if (doc.fonts?.ready) await withTimeout(doc.fonts.ready, FONT_TIMEOUT_MS);
    await settleImages(doc);

    // Measured height: size:80mm auto is invalid, so the page height
    // is the ticket's own height (plus a small feed allowance).
    const heightPx = Math.max(
      doc.documentElement.scrollHeight,
      doc.body?.scrollHeight ?? 0,
    );
    const style = doc.createElement("style");
    style.textContent = pageRule(width, pxToMm(heightPx) + 4);
    doc.head.appendChild(style);

    // afterprint is the cleanup signal (it fires on cancel too);
    // the fallback timer is restarted from here and only matters if
    // afterprint never arrives. Nothing removes this frame sooner,
    // so an open dialog can never lose its document (review F-3).
    liveFrames.set(
      frame,
      window.setTimeout(() => removeFrame(frame), CLEANUP_FALLBACK_MS),
    );
    win.addEventListener(
      "afterprint",
      () => window.setTimeout(() => removeFrame(frame), 250),
      { once: true },
    );

    frame.dataset.printRequested = "true";
    win.focus();
    win.print();
  } catch (error) {
    removeFrame(frame);
    throw error;
  }
}
