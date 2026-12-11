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
  | "nameUrdu"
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
  nameUrdu: string | null;
  isRequired: boolean;
  minSelections: number;
  maxSelections: number;
  displayOrder: number;
  modifiers: { name: string; nameUrdu: string | null; priceDelta: number; displayOrder: number }[];
}

export interface MappedImportRow {
  sheetName: string;
  sectionName: string | null;
  productName: string | null;
  nameUrdu: string | null;
  description: string | null;
  price: number | null;
  priceIsFormula: boolean;
  variantCandidates: { columnName: string; price: number | null }[];
  imageUrl: string | null;
  modifierGroups: ImportModifierGroupSpec[] | null;
  prepNotes: string | null;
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
        nameUrdu: typeof pick(mod, "nameUrdu") === "string" ? (pick(mod, "nameUrdu") as string) : null,
        priceDelta: delta,
        displayOrder: typeof pick(mod, "displayOrder") === "number" ? (pick(mod, "displayOrder") as number) : mods.length,
      });
    }
    groups.push({
      name,
      nameUrdu: typeof pick(group, "nameUrdu") === "string" ? (pick(group, "nameUrdu") as string) : null,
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
 * Guess which column is which. Exact/common headers win, and the Urdu
 * column is never guessed as the food name ("Name in Urdu" / "Urdu Name").
 * One column is never assigned to two fields.
 */
export function guessImportMapping(headers: readonly string[]): ImportMapping {
  const used = new Set<string>();
  const find = (test: (h: string) => boolean): string => {
    const hit = headers.find((h) => !used.has(h) && test(h.trim().toLowerCase()));
    if (hit) used.add(hit);
    return hit ?? "";
  };
  // Urdu first so it cannot be stolen by the name guess.
  const nameUrdu = find((h) => h.includes("urdu"));
  const productName = find(
    (h) => h === "name" || h === "product" || h === "item" || h === "food" || h === "food name" || h === "item name" || h === "product name",
  ) || find((h) => (h.includes("name") || h.includes("item") || h.includes("product")) && !h.includes("urdu"));
  const price = find((h) => h === "price" || h === "rate" || h === "cost") || find((h) => h.includes("price"));
  const sectionName = find((h) => h.includes("section") || h.includes("category") || h.includes("group"));
  const description = find((h) => h.includes("desc"));
  const imageUrl = find((h) => h.includes("image") || h.includes("photo") || h.includes("url"));
  const prepNotes = find((h) => h.includes("prep") || h.includes("kitchen") || h.includes("note"));
  return { productName, price, sectionName, description, nameUrdu, imageUrl, prepNotes };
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
  const modifierColumns = unmapped.filter((h) => h !== modifiersHeader && MODIFIER_HINT.test(h));
  const candidateColumns = unmapped.filter(
    (h) => h !== modifiersHeader && !MODIFIER_HINT.test(h) && !VARIANT_DENY.has(h.trim().toLowerCase()),
  );

  const variantColumns = new Set<string>();
  const ignored = new Set<string>(unmapped.filter((h) => VARIANT_DENY.has(h.trim().toLowerCase())));
  let blankNameCount = 0;
  let modifierGroupRowCount = 0;
  let unreadableModifierRowCount = 0;

  const rows = sourceRows
    .filter((r) => Object.values(r.cells).some((v) => v.trim() !== ""))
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
      return {
        sheetName: r.sheetName,
        sectionName: get("sectionName") || null,
        productName,
        nameUrdu: get("nameUrdu") || null,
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
