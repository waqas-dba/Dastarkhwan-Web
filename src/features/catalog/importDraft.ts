import type { ImportConfirmResult } from "./api";
import { MAX_IMPORT_ROWS, type ImportMapping, type ImportSourceRow } from "./importLogic";

/**
 * D4g import resumability: the staged-session id, review order,
 * unsaved row edits, import result and the pre-send parsed rows are
 * kept on THIS device for the same account + business (formDraft
 * keying/TTL), so leaving and returning resumes the check. The
 * original spreadsheet is NEVER stored and NEVER uploaded (D-M1):
 * only rows already parsed in this browser are kept, exactly what
 * would be sent for checking. Allowlist sanitizer below.
 */
export interface ImportRowDraft {
  productName?: string;
  price?: string;
  sectionName?: string;
  description?: string;
  imageUrl?: string;
  prepNotes?: string;
}

export interface ImportDraft {
  sessionId: string | null;
  order: string[];
  rowDrafts: Record<string, ImportRowDraft>;
  result: { result: ImportConfirmResult; publicationNote: string } | null;
  preSend: {
    headers: string[];
    sourceRows: ImportSourceRow[];
    sheetNames: string[];
    chosenSheets: string[];
    fileName: string;
    mapping: ImportMapping;
    targetMenuId: string;
  } | null;
}

export const EMPTY_IMPORT_DRAFT: ImportDraft = {
  sessionId: null,
  order: [],
  rowDrafts: {},
  result: null,
  preSend: null,
};

const str = (value: unknown, max = 2000): string =>
  typeof value === "string" ? value.slice(0, max) : "";
const strList = (value: unknown, maxItems: number, maxLen = 300): string[] =>
  Array.isArray(value)
    ? value
        .filter((v): v is string => typeof v === "string")
        .slice(0, maxItems)
        .map((v) => v.slice(0, maxLen))
    : [];

const ROW_DRAFT_KEYS = [
  "productName",
  "price",
  "sectionName",
  "description",
  "imageUrl",
  "prepNotes",
] as const;

export function sanitizeImportDraft(raw: unknown): ImportDraft | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as Record<string, unknown>;

  const rowDrafts: Record<string, ImportRowDraft> = {};
  if (source.rowDrafts && typeof source.rowDrafts === "object") {
    for (const [rowId, value] of Object.entries(
      source.rowDrafts as Record<string, unknown>,
    ).slice(0, MAX_IMPORT_ROWS)) {
      if (!value || typeof value !== "object") continue;
      const entry = value as Record<string, unknown>;
      const draft: ImportRowDraft = {};
      for (const key of ROW_DRAFT_KEYS)
        if (typeof entry[key] === "string") draft[key] = (entry[key] as string).slice(0, 2000);
      if (Object.keys(draft).length > 0) rowDrafts[rowId.slice(0, 100)] = draft;
    }
  }

  let result: ImportDraft["result"] = null;
  if (source.result && typeof source.result === "object") {
    const r = source.result as Record<string, unknown>;
    const inner =
      r.result && typeof r.result === "object" ? (r.result as Record<string, unknown>) : null;
    if (inner) {
      result = {
        result: {
          applied: typeof inner.applied === "number" ? inner.applied : undefined,
          skipped: typeof inner.skipped === "number" ? inner.skipped : undefined,
          details: strList(inner.details, 500),
          warnings: strList(inner.warnings, 100),
        },
        publicationNote: str(r.publicationNote),
      };
    }
  }

  let preSend: ImportDraft["preSend"] = null;
  if (source.preSend && typeof source.preSend === "object") {
    const p = source.preSend as Record<string, unknown>;
    const headers = strList(p.headers, 100);
    const sourceRows: ImportSourceRow[] = [];
    if (Array.isArray(p.sourceRows)) {
      for (const entry of p.sourceRows.slice(0, MAX_IMPORT_ROWS)) {
        if (!entry || typeof entry !== "object") continue;
        const row = entry as Record<string, unknown>;
        const cells: Record<string, string> = {};
        if (row.cells && typeof row.cells === "object")
          for (const [header, cell] of Object.entries(row.cells as Record<string, unknown>).slice(0, 100))
            if (typeof cell === "string") cells[header.slice(0, 300)] = cell.slice(0, 2000);
        sourceRows.push({
          sheetName: str(row.sheetName, 300) || "Sheet1",
          cells,
          formulaHeaders: strList(row.formulaHeaders, 100),
        });
      }
    }
    const mappingRaw =
      p.mapping && typeof p.mapping === "object" ? (p.mapping as Record<string, unknown>) : {};
    const mapping: ImportMapping = {
      productName: str(mappingRaw.productName, 300),
      price: str(mappingRaw.price, 300),
      sectionName: str(mappingRaw.sectionName, 300),
      description: str(mappingRaw.description, 300),
      imageUrl: str(mappingRaw.imageUrl, 300),
      prepNotes: str(mappingRaw.prepNotes, 300),
    };
    if (headers.length > 0 && sourceRows.length > 0) {
      preSend = {
        headers,
        sourceRows,
        sheetNames: strList(p.sheetNames, 10),
        chosenSheets: strList(p.chosenSheets, 10),
        fileName: str(p.fileName, 300),
        mapping,
        targetMenuId: str(p.targetMenuId, 100),
      };
    }
  }

  const draft: ImportDraft = {
    sessionId:
      typeof source.sessionId === "string" && source.sessionId
        ? source.sessionId.slice(0, 100)
        : null,
    order: strList(source.order, MAX_IMPORT_ROWS, 100),
    rowDrafts,
    result,
    preSend,
  };
  const hasContent =
    draft.sessionId !== null ||
    Object.keys(rowDrafts).length > 0 ||
    result !== null ||
    preSend !== null;
  return hasContent ? draft : null;
}
