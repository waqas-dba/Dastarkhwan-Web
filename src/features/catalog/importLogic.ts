/**
 * Pure client-side import mapping (D-100): the file is read in the browser,
 * so this mapping is the only place sizes/formulas can be preserved.
 * Extra numeric columns beside the price (a "Large" or "Family" column,
 * including the columns our own export writes) become variant candidates —
 * exactly what the backend stages from a server-read CSV. Columns that
 * look like extras/modifiers cannot be turned into modifier groups from a
 * flat sheet, so they are named in a warning instead of dropped silently.
 */

export type ImportFieldKey =
  | "productName"
  | "price"
  | "sectionName"
  | "description"
  | "imageUrl"
  | "prepNotes";

export type ImportMapping = Record<ImportFieldKey, string>;

/** One source row: cell text by header, plus which headers were formulas. */
export interface ImportSourceRow {
  sheetName: string;
  cells: Record<string, string>;
  formulaHeaders: string[];
}

export interface ImportModifierGroupSpec {
  name: string;
  isRequired: boolean;
  modifiers: { name: string; priceDelta: number; displayOrder: number }[];
  minSelections: number;
  maxSelections: number;
  displayOrder: number;
}

export interface MappedImportRow {
  sheetName: string;
  sectionName: string | null;
  productName: string | null;
  description: string | null;
  price: number | null;
  priceIsFormula: boolean;
  variantCandidates: { columnName: string; price: number | null }[];
  imageUrl: string | null;
  modifierGroups: ImportModifierGroupSpec[] | null;
  prepNotes: string | null;
  /** MVP-11/12: deal/discount columns ride the entity payload. */
  entityKind?: string;
  entity?: {
    components?: { productName: string; quantity: number }[];
    discountEnabled?: boolean;
    discountType?: string | null;
    discountValue?: number | null;
    /** CTO-02 universal importer legs (category/group/assignment/branch). */
    displayOrder?: number | null;
    isActive?: boolean | null;
    groupName?: string | null;
    branchCode?: string | null;
    branchName?: string | null;
    isAvailable?: boolean | null;
  } | null;
}

/**
 * Our own export writes extras as a JSON spec in a "Modifiers" column
 * (backend D-146B, PascalCase keys); the server CSV reader parses it back.
 * The client path must too, or the primary import silently drops every
 * extra from our own export. A cell that cannot be read returns null and
 * is named via `unreadableModifierRows` — never a silent drop.
 */
export function parseModifiersCell(raw: string | undefined): ImportModifierGroupSpec[] | null | "unreadable" {
  const text = (raw ?? "").trim().replace(/^'(?=[=+@-])/, "");
  if (text === "") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return "unreadable";
  }
  if (!Array.isArray(parsed)) return "unreadable";
  const pick = (obj: Record<string, unknown>, camel: string) =>
    obj[camel] ?? obj[camel.charAt(0).toUpperCase() + camel.slice(1)];
  const groups: ImportModifierGroupSpec[] = [];
  for (const g of parsed) {
    if (!g || typeof g !== "object") return "unreadable";
    const group = g as Record<string, unknown>;
    const name = pick(group, "name");
    const modifiers = pick(group, "modifiers");
    if (typeof name !== "string" || !Array.isArray(modifiers)) return "unreadable";
    const mods: ImportModifierGroupSpec["modifiers"] = [];
    for (const m of modifiers) {
      if (!m || typeof m !== "object") return "unreadable";
      const mod = m as Record<string, unknown>;
      const modName = pick(mod, "name");
      const delta = pick(mod, "priceDelta");
      if (typeof modName !== "string" || typeof delta !== "number" || !Number.isFinite(delta)) return "unreadable";
      mods.push({
        name: modName,
        priceDelta: delta,
        displayOrder: typeof pick(mod, "displayOrder") === "number" ? (pick(mod, "displayOrder") as number) : mods.length,
      });
    }
    groups.push({
      name,
      isRequired: pick(group, "isRequired") === true,
      minSelections: typeof pick(group, "minSelections") === "number" ? (pick(group, "minSelections") as number) : 0,
      maxSelections: typeof pick(group, "maxSelections") === "number" ? (pick(group, "maxSelections") as number) : 1,
      displayOrder: typeof pick(group, "displayOrder") === "number" ? (pick(group, "displayOrder") as number) : groups.length,
      modifiers: mods,
    });
  }
  return groups;
}

export const MAX_IMPORT_ROWS = 10_000;
export const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024;

/**
 * CTO-01 body-size truth: the file is read here (up to 10 MB / 10,000 rows
 * above), but the mapped rows travel as JSON and the server accepts at most
 * 1 MB per request. A full list is several MB of JSON, so it is sent in
 * bounded parts — the first part starts the staged list, later parts append
 * to it — instead of one body the server must refuse. Each part's rows stay
 * well under the 1 MB ceiling (headroom for the request envelope/headers),
 * and no part carries more than 2,000 rows — a full 10,000-row list is
 * five parts for ordinary rows, well inside the server's per-minute write
 * limit; fatter rows make more parts and the sender waits out that limit
 * (see catalogApi.stageRows) instead of failing part-way.
 */
export const IMPORT_CHUNK_MAX_BYTES = 900 * 1024;
export const IMPORT_CHUNK_MAX_ROWS = 2_000;
/** Reserved inside the byte budget for the JSON envelope around the rows. */
const IMPORT_CHUNK_ENVELOPE_BYTES = 4 * 1024;

const utf8 = new TextEncoder();

/** A plain-words import-send failure the page shows as-is (pre-submit size
 *  truth, or a part that stopped mid-send) — never a raw exception. */
export class ImportSendError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportSendError";
  }
}

/**
 * Split mapped rows into sendable parts, in order, by serialized byte size
 * (UTF-8 — Urdu/emoji names count honestly) and row count. Throws a plain
 * error naming the row when ONE row alone cannot fit a part, so the owner
 * hears the real cause before anything is sent, not a generic failure after.
 */
export function planImportChunks<T>(
  rows: readonly T[],
  maxBytes: number = IMPORT_CHUNK_MAX_BYTES,
  maxRows: number = IMPORT_CHUNK_MAX_ROWS,
): T[][] {
  const budget = maxBytes - IMPORT_CHUNK_ENVELOPE_BYTES;
  const chunks: T[][] = [];
  let current: T[] = [];
  let currentBytes = 2; // the rows array's [ ]
  rows.forEach((row, index) => {
    const rowBytes = utf8.encode(JSON.stringify(row)).length + 1; // + comma
    if (rowBytes + 2 > budget) {
      throw new ImportSendError(
        `Row ${index + 1} is too big to send — its description, picture address or extras are very long. ` +
          "Please shorten that row in your file, or remove it, and choose the file again. Nothing has been sent yet.",
      );
    }
    if (current.length > 0 && (current.length >= maxRows || currentBytes + rowBytes > budget)) {
      chunks.push(current);
      current = [];
      currentBytes = 2;
    }
    current.push(row);
    currentBytes += rowBytes;
  });
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/** Numeric columns that are never variant prices (mirrors the backend). */
const VARIANT_DENY = new Set([
  "calories",
  "stock",
  "sku",
  "quantity",
  "qty",
  "id",
  "weight",
  "rating",
  "currency",
]);

const MODIFIER_HINT = /extra|modifier|add[- ]?on|topping|choice|option/i;

/**
 * Read a price cell honestly: "-50" stays negative (the backend will flag
 * it), "1.2.3" and other nonsense become null instead of a mangled number,
 * and currency/commas around a plain number are tolerated.
 */
export function parseImportPrice(raw: string | undefined): number | null {
  if (raw == null) return null;
  const text = raw.trim().replace(/^(rs\.?|pkr)\s*/i, "").replace(/,/g, "");
  if (text === "") return null;
  if (!/^-?\d+(\.\d+)?$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/**
 * Guess which column is which. Exact/common headers win; a header that
 * names another language ("Name in …") is never guessed as the food
 * name. One column is never assigned to two fields.
 */
export function guessImportMapping(headers: readonly string[]): ImportMapping {
  const used = new Set<string>();
  const find = (test: (h: string) => boolean): string => {
    const hit = headers.find((h) => !used.has(h) && test(h.trim().toLowerCase()));
    if (hit) used.add(hit);
    return hit ?? "";
  };
  const productName = find(
    (h) => h === "name" || h === "product" || h === "item" || h === "food" || h === "food name" || h === "item name" || h === "product name",
  ) || find((h) => (h.includes("name") || h.includes("item") || h.includes("product")) && !h.includes(" in "));
  const price = find((h) => h === "price" || h === "rate" || h === "cost") || find((h) => h.includes("price"));
  const sectionName = find((h) => h.includes("section") || h.includes("category") || h.includes("group"));
  const description = find((h) => h.includes("desc"));
  const imageUrl = find((h) => h.includes("image") || h.includes("photo") || h.includes("url"));
  const prepNotes = find((h) => h.includes("prep") || h.includes("kitchen") || h.includes("note"));
  return { productName, price, sectionName, description, imageUrl, prepNotes };
}

export interface MappedImport {
  rows: MappedImportRow[];
  /** Rows kept even with no name, so they stage with an error to fix. */
  blankNameCount: number;
  /** Extra price columns that will be offered as sizes. */
  variantColumns: string[];
  /** Columns that look like extras — a flat sheet cannot carry them. */
  modifierColumns: string[];
  /** Rows whose exported Modifiers JSON was read back as extras. */
  modifierGroupRowCount: number;
  /** Rows whose Modifiers cell could not be read (extras not added). */
  unreadableModifierRowCount: number;
  /** Other unmapped columns with data, named so nothing vanishes quietly. */
  ignoredColumns: string[];
}

export function mapImportRows(
  headers: readonly string[],
  sourceRows: readonly ImportSourceRow[],
  mapping: ImportMapping,
): MappedImport {
  const mappedHeaders = new Set(Object.values(mapping).filter(Boolean));
  const unmapped = headers.filter((h) => h.trim() !== "" && !mappedHeaders.has(h));
  // The exporter's own Modifiers column is read back as extras (below),
  // not warned about as an unreadable extras column.
  const modifiersHeader = unmapped.find((h) => h.trim().toLowerCase() === "modifiers");
  // MVP-12 round-trip columns (our export / a hand-made file): deal
  // components and discount are read, never treated as size prices.
  const special = (names: string[]) =>
    unmapped.find((h) => names.includes(h.trim().toLowerCase().replace(/[ _]/g, "")));
  const dealHeader = special(["dealcomponents", "deal", "components", "bundle"]);
  const discountTypeHeader = special(["discounttype"]);
  const discountValueHeader = special(["discountvalue", "discount"]);
  const specialHeaders = new Set(
    [dealHeader, discountTypeHeader, discountValueHeader].filter(Boolean) as string[],
  );
  const modifierColumns = unmapped.filter(
    (h) => h !== modifiersHeader && !specialHeaders.has(h) && MODIFIER_HINT.test(h),
  );
  const candidateColumns = unmapped.filter(
    (h) =>
      h !== modifiersHeader && !specialHeaders.has(h) && !MODIFIER_HINT.test(h) &&
      !VARIANT_DENY.has(h.trim().toLowerCase()),
  );

  const variantColumns = new Set<string>();
  const ignored = new Set<string>(unmapped.filter((h) => VARIANT_DENY.has(h.trim().toLowerCase())));
  let blankNameCount = 0;
  let modifierGroupRowCount = 0;
  let unreadableModifierRowCount = 0;

  const rows = sourceRows
    .filter((r) => Object.values(r.cells).some((v) => v.trim() !== ""))
    // CTO-02: entity-sheet / Type-column rows are mapped by
    // mapEntityImportRows, never as foods.
    .filter((r) => importRowEntityKind(headers, r) === null)
    .map((r) => {
      const get = (k: ImportFieldKey) => (mapping[k] ? (r.cells[mapping[k]] ?? "").trim() : "");
      const productName = get("productName") || null;
      if (!productName) blankNameCount += 1;
      const variantCandidates: MappedImportRow["variantCandidates"] = [];
      for (const column of candidateColumns) {
        const raw = (r.cells[column] ?? "").trim();
        if (raw === "") continue;
        const price = parseImportPrice(raw);
        if (price != null) {
          variantCandidates.push({ columnName: column.trim(), price });
          variantColumns.add(column);
        } else {
          ignored.add(column);
        }
      }
      const parsedModifiers = modifiersHeader ? parseModifiersCell(r.cells[modifiersHeader]) : null;
      if (parsedModifiers === "unreadable") unreadableModifierRowCount += 1;
      else if (parsedModifiers && parsedModifiers.length > 0) modifierGroupRowCount += 1;
      const dealComponents = dealHeader ? parseDealComponentsCell(r.cells[dealHeader]) : null;
      const discountValue = discountValueHeader
        ? parseImportPrice(r.cells[discountValueHeader])
        : null;
      const discountTypeRaw = discountTypeHeader
        ? (r.cells[discountTypeHeader] ?? "").trim().toLowerCase()
        : "";
      const isDeal = !!dealComponents && dealComponents.length > 0;
      return {
        // CTO-02: discount columns on a FOOD row ride the product row's
        // payload (the server lands them on the created/updated food);
        // only a Discounts-sheet row is a standalone Discount kind. A
        // deal row carries its components (and discount legs, if any).
        ...(isDeal
          ? {
              entityKind: "Deal",
              entity: {
                components: dealComponents,
                ...(discountValue != null && discountValue > 0
                  ? {
                      discountEnabled: true,
                      discountType:
                        discountTypeRaw.includes("percent") || discountTypeRaw === "%"
                          ? "Percentage"
                          : "FixedAmount",
                      discountValue,
                    }
                  : {}),
              },
            }
          : discountValue != null && discountValue > 0
            ? {
                entity: {
                  discountEnabled: true,
                  discountType: discountTypeRaw.includes("percent") || discountTypeRaw === "%"
                    ? "Percentage"
                    : "FixedAmount",
                  discountValue,
                },
              }
            : {}),
        sheetName: r.sheetName,
        sectionName: get("sectionName") || null,
        productName,
        description: get("description") || null,
        price: parseImportPrice(get("price")),
        priceIsFormula: !!mapping.price && r.formulaHeaders.includes(mapping.price),
        variantCandidates,
        imageUrl: get("imageUrl") || null,
        modifierGroups: parsedModifiers === "unreadable" ? null : parsedModifiers,
        prepNotes: get("prepNotes") || null,
      };
    });

  return {
    rows,
    blankNameCount,
    variantColumns: [...variantColumns],
    modifierColumns,
    modifierGroupRowCount,
    unreadableModifierRowCount,
    ignoredColumns: [...ignored].filter((h) => !variantColumns.has(h)),
  };
}

/* ---- Staged-review row operations (delete / reorder / bulk resolution) --
 * Pure list logic for the review screen. The server contract has no
 * delete-row or reorder endpoint: delete is recorded server-side as
 * resolution=Skip (PUT row) and the row leaves the review list; reorder
 * is the owner's review order, kept on this device for the session.
 * Bulk resolution applies through the same per-row PUT, one row at a
 * time, so failures are named per row and nothing is silently applied. */

export interface ReviewRowLike {
  id: string;
  matchedProductId?: string | null;
}

/** Move a row one step up/down. Returns the same array at the edges. */
export function moveReviewRow<T extends ReviewRowLike>(
  rows: readonly T[],
  rowId: string,
  dir: -1 | 1,
): T[] {
  const idx = rows.findIndex((r) => r.id === rowId);
  const swap = idx + dir;
  if (idx < 0 || swap < 0 || swap >= rows.length) return [...rows];
  const next = [...rows];
  const a = next[idx] as T;
  next[idx] = next[swap] as T;
  next[swap] = a;
  return next;
}

export function removeReviewRow<T extends ReviewRowLike>(rows: readonly T[], rowId: string): T[] {
  return rows.filter((r) => r.id !== rowId);
}

/** Re-apply a saved review order (ids) to freshly loaded rows; rows the
 *  saved order does not know keep their server order at the end. */
export function applyReviewOrder<T extends ReviewRowLike>(
  rows: readonly T[],
  orderedIds: readonly string[],
): T[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const ordered: T[] = [];
  for (const id of orderedIds) {
    const row = byId.get(id);
    if (row) {
      ordered.push(row);
      byId.delete(id);
    }
  }
  return [...ordered, ...byId.values()];
}

/**
 * Which rows a bulk resolution may touch. Update-existing (2) only
 * applies to rows matched to an existing product; unmatched rows are
 * reported back so the UI can name the count instead of pretending.
 */
export function bulkResolutionTargets<T extends ReviewRowLike>(
  rows: readonly T[],
  resolution: number,
): { apply: T[]; notApplicable: T[] } {
  if (resolution !== 2) return { apply: [...rows], notApplicable: [] };
  return {
    apply: rows.filter((r) => !!r.matchedProductId),
    notApplicable: rows.filter((r) => !r.matchedProductId),
  };
}

/** MVP-12: deal components cell — "2 x Burger; Fries" or JSON
 *  [{"productName":"Burger","quantity":2}]. Null when empty/unreadable. */
export function parseDealComponentsCell(
  raw: string | undefined,
): { productName: string; quantity: number }[] | null {
  const text = (raw ?? "").trim().replace(/^'(?=[=+@-])/, "");
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as unknown;
    if (Array.isArray(parsed)) {
      const out = parsed
        .map((c) => {
          const o = c as Record<string, unknown>;
          const name = o.productName ?? o.ProductName ?? o.name ?? o.Name;
          const qty = o.quantity ?? o.Quantity ?? 1;
          return typeof name === "string" && name.trim()
            ? { productName: name.trim(), quantity: Math.max(1, Number(qty) || 1) }
            : null;
        })
        .filter(Boolean) as { productName: string; quantity: number }[];
      return out.length > 0 ? out : null;
    }
  } catch { /* plain-text form below */ }
  const out: { productName: string; quantity: number }[] = [];
  for (const part of text.split(/[;\n]/)) {
    const m = /^\s*(\d+)\s*[x×]\s*(.+?)\s*$/.exec(part) ?? /^\s*(.+?)\s*[x×]\s*(\d+)\s*$/.exec(part);
    if (m) {
      const qtyFirst = /^\d/.test(part.trim());
      out.push({
        productName: (qtyFirst ? m[2] : m[1])!.trim(),
        quantity: Math.max(1, Number(qtyFirst ? m[1] : m[2]) || 1),
      });
    } else if (part.trim()) {
      out.push({ productName: part.trim(), quantity: 1 });
    }
  }
  return out.length > 0 ? out : null;
}

/** MVP-11: names that appear more than once in the file (same food
 *  twice), flagged before confirm instead of silently creating both. */
export function duplicateImportNames(
  rows: readonly { productName: string | null }[],
): { name: string; count: number }[] {
  const counts = new Map<string, { name: string; count: number }>();
  for (const r of rows) {
    const name = (r.productName ?? "").trim();
    if (!name) continue;
    const key = name.toLowerCase();
    const hit = counts.get(key);
    if (hit) hit.count += 1;
    else counts.set(key, { name, count: 1 });
  }
  return [...counts.values()].filter((x) => x.count > 1);
}

const normalizeSection = (v: string) =>
  v.trim().toLowerCase().replace(/\s+/g, " ").replace(/s$/, "");

/** MVP-11: group names in the file that look like the same group as an
 *  existing one (or each other) — "Burger" vs "Burgers" — so the owner
 *  can pick the existing group instead of making a near-duplicate. */
export function nearDuplicateSections(
  fileSections: readonly string[],
  existingSections: readonly string[],
): { fileName: string; existingName: string }[] {
  const out: { fileName: string; existingName: string }[] = [];
  const seen = new Map<string, string>();
  for (const existing of existingSections) seen.set(normalizeSection(existing), existing);
  for (const fileName of fileSections) {
    const hit = seen.get(normalizeSection(fileName));
    if (hit && hit !== fileName) out.push({ fileName, existingName: hit });
    else if (!hit) seen.set(normalizeSection(fileName), fileName);
  }
  return out;
}

/** MVP-11: keep only the chosen sheets, in the chosen order. */
export function orderSourceRowsBySheet<T extends { sheetName: string }>(
  rows: readonly T[],
  sheetOrder: readonly string[],
): T[] {
  const rank = new Map(sheetOrder.map((name, i) => [name, i]));
  return rows
    .filter((r) => rank.has(r.sheetName))
    .slice()
    .sort((a, b) => (rank.get(a.sheetName) ?? 0) - (rank.get(b.sheetName) ?? 0));
}

/* ---- Universal importer entity sheets (CTO-02) --------------------------
 * A workbook may carry standalone sheets beside the foods sheet —
 * Categories, Extras, Assignments, Deals, Discounts, Branch prices —
 * or a Type column naming the kind per row. Those rows map here, in
 * the browser (the spreadsheet never reaches the server), and stage
 * through the same session/review/confirm flow as food rows; the
 * server applies them in dependency order. Templates below are the
 * exact shapes this mapping reads, as CSV (opens in Excel; the same
 * sheet names/headers in an .xlsx file read identically). */

export type ImportEntityKindName =
  | "Category"
  | "AddOnGroup"
  | "AddOnAssignment"
  | "Deal"
  | "Discount"
  | "BranchOverride";

const SHEET_KINDS: Record<string, ImportEntityKindName> = {
  categories: "Category",
  category: "Category",
  sections: "Category",
  section: "Category",
  extras: "AddOnGroup",
  "add-on groups": "AddOnGroup",
  "addon groups": "AddOnGroup",
  "add-ons": "AddOnGroup",
  "modifier groups": "AddOnGroup",
  assignments: "AddOnAssignment",
  "extras assignments": "AddOnAssignment",
  "group assignments": "AddOnAssignment",
  deals: "Deal",
  bundles: "Deal",
  discounts: "Discount",
  "branch prices": "BranchOverride",
  "branch overrides": "BranchOverride",
  "branch price": "BranchOverride",
};

const TYPE_KINDS: Record<string, ImportEntityKindName> = {
  category: "Category",
  group: "Category",
  section: "Category",
  extras: "AddOnGroup",
  "extras group": "AddOnGroup",
  "add-on group": "AddOnGroup",
  assignment: "AddOnAssignment",
  deal: "Deal",
  bundle: "Deal",
  discount: "Discount",
  "branch price": "BranchOverride",
  "branch override": "BranchOverride",
};

/** The entity kind a source row belongs to, or null for a food row. */
export function importRowEntityKind(
  headers: readonly string[],
  row: ImportSourceRow,
): ImportEntityKindName | null {
  const bySheet = SHEET_KINDS[row.sheetName.trim().toLowerCase()];
  if (bySheet) return bySheet;
  const typeHeader = headers.find((h) => ["type", "kind"].includes(h.trim().toLowerCase()));
  if (typeHeader) {
    const value = (row.cells[typeHeader] ?? "").trim().toLowerCase();
    return TYPE_KINDS[value] ?? null;
  }
  return null;
}

function headerFor(headers: readonly string[], aliases: string[]): string | null {
  const wanted = aliases.map((a) => a.toLowerCase().replace(/[ _]/g, ""));
  return (
    headers.find((h) => wanted.includes(h.trim().toLowerCase().replace(/[ _]/g, ""))) ?? null
  );
}

function cell(row: ImportSourceRow, header: string | null): string {
  return header ? (row.cells[header] ?? "").trim() : "";
}

function parseYesNo(raw: string): boolean | null {
  const v = raw.trim().toLowerCase();
  if (["yes", "y", "true", "on", "show", "sold", "1"].includes(v)) return true;
  if (["no", "n", "false", "off", "hide", "hidden", "not sold", "0"].includes(v)) return false;
  return null;
}

function parseWholeNumber(raw: string): number | null {
  const v = raw.trim();
  if (!/^-?\d+$/.test(v)) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) ? n : null;
}

export interface MappedEntityImport {
  rows: MappedImportRow[];
  /** Plain counts per kind, for the "what we found" line. */
  counts: Partial<Record<ImportEntityKindName, number>>;
}

const blankRow = (sheetName: string): MappedImportRow => ({
  sheetName,
  sectionName: null,
  productName: null,
  description: null,
  price: null,
  priceIsFormula: false,
  variantCandidates: [],
  imageUrl: null,
  modifierGroups: null,
  prepNotes: null,
});

/**
 * Map the entity-sheet / Type-column rows of a file. Food rows are left
 * to mapImportRows. Extras sheets carry one row per CHOICE (Group |
 * Choice | Extra price), merged here into one staged row per group —
 * the shape a merchant naturally writes. Everything else is one staged
 * row per file row, blank rows dropped, unreadable numbers left null
 * so the server stages the row with a plain error to fix in review
 * instead of this mapping guessing.
 */
export function mapEntityImportRows(
  headers: readonly string[],
  sourceRows: readonly ImportSourceRow[],
): MappedEntityImport {
  const rows: MappedImportRow[] = [];
  const counts: MappedEntityImport["counts"] = {};
  const add = (kind: ImportEntityKindName, row: MappedImportRow) => {
    rows.push({ ...row, entityKind: kind });
    counts[kind] = (counts[kind] ?? 0) + 1;
  };

  const nameH = headerFor(headers, ["food name", "product", "name", "item", "deal name"]);
  const groupH = headerFor(headers, ["group", "category", "section", "extras group", "group name"]);
  const priceH = headerFor(headers, ["price", "deal price", "branch price"]);
  const descH = headerFor(headers, ["description"]);
  const orderH = headerFor(headers, ["order", "display order", "position"]);
  const showH = headerFor(headers, ["show", "shown", "active", "on menu"]);
  const choiceH = headerFor(headers, ["choice", "extra", "modifier", "option"]);
  const extraPriceH = headerFor(headers, ["extra price", "choice price", "add price"]);
  const requiredH = headerFor(headers, ["required", "must choose"]);
  const minH = headerFor(headers, ["min", "minimum", "choose at least"]);
  const maxH = headerFor(headers, ["max", "maximum", "choose at most"]);
  const insideH = headerFor(headers, ["foods inside", "inside", "components", "deal components", "contains"]);
  const discountTypeH = headerFor(headers, ["discount type"]);
  const discountValueH = headerFor(headers, ["discount value", "discount"]);
  const discountOnH = headerFor(headers, ["discount on", "on", "enabled"]);
  const branchH = headerFor(headers, ["branch", "branch name", "branch code"]);
  const branchPriceH = headerFor(headers, ["branch price"]);
  const soldH = headerFor(headers, ["sold here", "sold", "available"]);

  const groupSpecs = new Map<string, MappedImportRow>();

  for (const source of sourceRows) {
    if (!Object.values(source.cells).some((v) => v.trim() !== "")) continue;
    const kind = importRowEntityKind(headers, source);
    if (!kind) continue;
    const base = blankRow(source.sheetName);
    switch (kind) {
      case "Category": {
        const name = cell(source, groupH) || cell(source, nameH);
        add(kind, {
          ...base,
          sectionName: name || null,
          productName: name || null,
          entity: {
            displayOrder: parseWholeNumber(cell(source, orderH)),
            isActive: parseYesNo(cell(source, showH)),
          },
        });
        break;
      }
      case "AddOnGroup": {
        const groupName = cell(source, groupH) || cell(source, nameH);
        const choiceName = cell(source, choiceH);
        const key = groupName.toLowerCase();
        let staged = groupSpecs.get(key);
        if (!staged) {
          staged = {
            ...base,
            productName: groupName || null,
            modifierGroups: [
              {
                name: groupName,
                isRequired: parseYesNo(cell(source, requiredH)) ?? false,
                minSelections: parseWholeNumber(cell(source, minH)) ?? 0,
                maxSelections: parseWholeNumber(cell(source, maxH)) ?? 1,
                displayOrder: 0,
                modifiers: [],
              },
            ],
            entity: null,
          };
          groupSpecs.set(key, staged);
          add(kind, staged);
        }
        if (choiceName) {
          const spec = staged.modifierGroups?.[0];
          spec?.modifiers.push({
            name: choiceName,
            priceDelta: parseImportPrice(cell(source, extraPriceH) || cell(source, priceH)) ?? 0,
            displayOrder: spec.modifiers.length,
          });
        }
        break;
      }
      case "AddOnAssignment":
        add(kind, {
          ...base,
          productName: cell(source, nameH) || null,
          entity: { groupName: cell(source, groupH) || null },
        });
        break;
      case "Deal":
        add(kind, {
          ...base,
          sectionName: cell(source, groupH) || null,
          productName: cell(source, nameH) || null,
          description: cell(source, descH) || null,
          price: parseImportPrice(cell(source, priceH)),
          entity: { components: parseDealComponentsCell(cell(source, insideH)) ?? [] },
        });
        break;
      case "Discount": {
        const typeRaw = cell(source, discountTypeH).toLowerCase();
        const value = parseImportPrice(cell(source, discountValueH));
        const on = parseYesNo(cell(source, discountOnH));
        add(kind, {
          ...base,
          productName: cell(source, nameH) || null,
          entity: {
            discountEnabled: on ?? (value != null && value > 0),
            discountType:
              typeRaw.includes("percent") || typeRaw === "%" ? "Percentage" : "FixedAmount",
            discountValue: value,
          },
        });
        break;
      }
      case "BranchOverride": {
        const branch = cell(source, branchH);
        add(kind, {
          ...base,
          sectionName: cell(source, groupH) || null,
          productName: cell(source, nameH) || null,
          price: parseImportPrice(cell(source, branchPriceH) || cell(source, priceH)),
          entity: {
            branchName: branch || null,
            branchCode: branch || null,
            isAvailable: parseYesNo(cell(source, soldH)),
          },
        });
        break;
      }
    }
  }
  return { rows, counts };
}

export const ENTITY_KIND_LABELS: Record<string, string> = {
  Product: "Food",
  Category: "Group",
  AddOnGroup: "Extras group",
  AddOnAssignment: "Extras for a food",
  Deal: "Deal",
  Discount: "Discount",
  BranchOverride: "Branch price",
};

/** One plain line describing an entity row in review. */
export function entityRowSummary(row: {
  entityKind?: string | null;
  productName: string;
  sectionName?: string | null;
  price?: number | null;
  entity?: MappedImportRow["entity"];
  modifierGroups?: ImportModifierGroupSpec[] | null;
}): string | null {
  const e = row.entity;
  switch (row.entityKind) {
    case "Category":
      return `Group “${row.sectionName ?? row.productName}”${e?.isActive === false ? " (turned off)" : ""}`;
    case "AddOnGroup": {
      const choices = row.modifierGroups?.[0]?.modifiers ?? [];
      return `Extras group “${row.productName}” with ${choices.length} choice${choices.length === 1 ? "" : "s"}`;
    }
    case "AddOnAssignment":
      return `Add extras “${e?.groupName ?? ""}” to ${row.productName}`;
    case "Deal": {
      const inside = (e?.components ?? [])
        .map((c) => `${c.quantity} x ${c.productName}`)
        .join(", ");
      return `Deal in ${row.sectionName ?? "no group"}: ${inside}`;
    }
    case "Discount":
      return e?.discountEnabled === false
        ? `Turn discount off on ${row.productName}`
        : `Discount on ${row.productName}: ${e?.discountType === "Percentage" ? `${e?.discountValue ?? ""}% off` : `Rs. ${e?.discountValue ?? ""} off`}`;
    case "BranchOverride":
      return `${row.productName} at ${e?.branchName ?? e?.branchCode ?? "branch"}${row.price != null ? `: Rs. ${row.price}` : ""}${e?.isAvailable === false ? " (not sold there)" : ""}`;
    default:
      return null;
  }
}

/** Starter files per kind (CTO-02). CSV opens in Excel; in a workbook,
 *  name the sheet as shown and keep the same headings. */
export const IMPORT_TEMPLATES: {
  kind: string;
  label: string;
  fileName: string;
  csv: string;
}[] = [
  {
    kind: "Product",
    label: "Foods",
    fileName: "menu-import-template.csv",
    csv: [
      "Group,Food name,Description,Price,Small,Large",
      "Burgers,Chicken Burger,Crispy chicken with cheese,450,350,550",
      "Drinks,Soft Drink,,120,,",
      "Biryani & Rice,Chicken Biryani,,380,,",
    ].join("\n"),
  },
  {
    kind: "Category",
    label: "Groups (sheet: Categories)",
    fileName: "groups-import-template.csv",
    csv: ["Group,Order,Show", "Burgers,1,Yes", "Drinks,2,Yes", "Seasonal,3,No"].join("\n"),
  },
  {
    kind: "AddOnGroup",
    label: "Extras (sheet: Extras)",
    fileName: "extras-import-template.csv",
    csv: [
      "Extras group,Choice,Extra price,Required,Choose at least,Choose at most",
      "Extras,Extra cheese,50,No,0,3",
      "Extras,Extra sauce,30,No,0,3",
      "Sauce choice,Garlic sauce,0,Yes,1,1",
      "Sauce choice,Chilli sauce,0,Yes,1,1",
    ].join("\n"),
  },
  {
    kind: "AddOnAssignment",
    label: "Extras for foods (sheet: Assignments)",
    fileName: "extras-assignments-import-template.csv",
    csv: ["Extras group,Food name", "Extras,Chicken Burger", "Sauce choice,Chicken Burger"].join("\n"),
  },
  {
    kind: "Deal",
    label: "Deals (sheet: Deals)",
    fileName: "deals-import-template.csv",
    csv: [
      "Deal name,Group,Price,Description,Foods inside",
      'Burger Deal,Deals,799,,"1 x Chicken Burger; 2 x Fries"',
    ].join("\n"),
  },
  {
    kind: "Discount",
    label: "Discounts (sheet: Discounts)",
    fileName: "discounts-import-template.csv",
    csv: [
      "Food name,Discount type,Discount value,Discount on",
      "Chicken Burger,Percent,10,Yes",
      "Soft Drink,Rupees,20,Yes",
    ].join("\n"),
  },
  {
    kind: "BranchOverride",
    label: "Branch prices (sheet: Branch prices)",
    fileName: "branch-prices-import-template.csv",
    csv: [
      "Food name,Branch,Branch price,Sold here",
      "Chicken Burger,Main Branch,499,Yes",
      "Soft Drink,Main Branch,,No",
    ].join("\n"),
  },
];
