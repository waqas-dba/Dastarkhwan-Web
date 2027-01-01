import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowDown, ArrowUp, FileSpreadsheet, Trash2, Upload } from "lucide-react";
import { Button, buttonClasses } from "@/components/ui/button";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Input, Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/misc";
import { Field, PageHeader, ErrorState, SuccessNote, ConfirmDialog, problemMessage, SectionCard, JourneyBar, TableShell, thCls, tdCls, Pager, ListCard } from "@/components/shared";
import { money } from "@/lib/format";
import { catalogApi, type ImportConfirmResult, type ImportSessionDetail } from "./api";
import { storeApi } from "@/features/store-admin/api";
import { isOwnMediaUrl, validatePastedUrl } from "@/features/media/validate";
import { mediaSrcSet, resolveMediaUrl } from "@/lib/mediaUrl";
import { ExportMenuButton } from "./catalogUi";
import { isArchivedMenu, normalizeResolution } from "./menuLogic";
import { PlanMenuNote, useMenuPlanBlocked } from "./PlanMenuNote";
import {
  FORM_DRAFT_TTL,
  clearFormDraft,
  formDraftKey,
  loadFormDraft,
  saveFormDraft,
} from "@/features/onboarding/formDraft";
import {
  EMPTY_IMPORT_DRAFT,
  sanitizeImportDraft,
  type ImportDraft,
  type ImportRowDraft,
} from "./importDraft";
import {
  applyReviewOrder,
  bulkResolutionTargets,
  guessImportMapping,
  moveReviewRow,
  removeReviewRow,
  duplicateImportNames,
  nearDuplicateSections,
  orderSourceRowsBySheet,
  mapImportRows,
  mapEntityImportRows,
  entityRowSummary,
  ENTITY_KIND_LABELS,
  IMPORT_TEMPLATES,
  ImportSendError,
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_ROWS,
  type ImportFieldKey,
  type ImportMapping,
  type ImportSourceRow,
} from "./importLogic";

/**
 * Menu import the owner's way (decision D-100): the file is read and mapped
 * HERE, in the browser — the server never receives the file, only the mapped
 * rows (POST /catalog/import/rows). All sheets are read; extra price
 * columns (Small/Large, including our own export's size columns) are staged
 * as size candidates; formula prices are flagged. Extras/choices cannot be
 * carried by a flat sheet, so columns that look like extras are named in a
 * warning instead of vanishing. D-M1 (binding): the original
 * spreadsheet is NEVER uploaded — there is no server-CSV path in
 * this UI; only browser-parsed rows are sent.
 */
const FIELDS: { key: ImportFieldKey; label: string }[] = [
  { key: "productName", label: "Food name" },
  { key: "price", label: "Price" },
  { key: "sectionName", label: "Group" },
  { key: "description", label: "Description" },
  { key: "imageUrl", label: "Picture web address" },
  { key: "prepNotes", label: "Kitchen note" },
];

const REVIEW_PAGE_SIZE = 100;
const MAX_IMPORT_SHEETS = 10;
const MAX_IMPORT_COLUMNS = 100;

/** Client-generated starter files (FE-10 + CTO-02 per-entity templates)
 *  so owners see the expected shape. CSV opens in Excel; in a workbook,
 *  name the sheet as the button says and keep the same headings. */
function downloadImportTemplate(template: (typeof IMPORT_TEMPLATES)[number]) {
  const url = URL.createObjectURL(new Blob([template.csv], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = template.fileName;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function dedupeHeaders(raw: string[]): string[] {
  const seen = new Map<string, number>();
  return raw.map((h) => {
    const name = h.trim() || "Column";
    const count = (seen.get(name) ?? 0) + 1;
    seen.set(name, count);
    return count === 1 ? name : `${name} (${count})`;
  });
}

export default function ImportPage() {
  const planBlocked = useMenuPlanBlocked();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const menus = useQuery({ queryKey: ["catalog", "menus", "all"], queryFn: catalogApi.listAllMenus });
  const branches = useQuery({ queryKey: ["store", "branches", "summary"], queryFn: storeApi.listBranchSummaries });
  // Owner 2027-01-01: single branch = no copy-the-menu UI. The CSV
  // download stays, presented plainly as a foods-list backup with
  // the main menu implicit. Unknown count keeps the copy wording
  // (fail visible — never hide on a guess).
  const singleBranch = branches.data?.length === 1;
  // D4g: per-account + business device draft with expiry
  // (importDraft.ts). The old unkeyed sessionStorage keys could
  // leak a list to another account on a shared device — they are
  // removed unread, never resumed.
  const draftKeyRef = useRef(formDraftKey("catalog-import"));
  const restoredRef = useRef<ImportDraft | null | undefined>(undefined);
  if (restoredRef.current === undefined) {
    try {
      const legacy = Object.keys(sessionStorage).filter((k) =>
        k.startsWith("catalog-import-"),
      );
      legacy.forEach((k) => sessionStorage.removeItem(k));
    } catch { /* storage may be unavailable */ }
    restoredRef.current =
      loadFormDraft(draftKeyRef.current, FORM_DRAFT_TTL.catalogImport, sanitizeImportDraft)
        ?.data ?? null;
  }
  const restored = restoredRef.current;
  const draftRef = useRef<ImportDraft>(restored ?? { ...EMPTY_IMPORT_DRAFT });
  const persistDraft = (patch: Partial<ImportDraft>) => {
    draftRef.current = { ...draftRef.current, ...patch };
    if (sanitizeImportDraft(draftRef.current) === null)
      clearFormDraft(draftKeyRef.current);
    else saveFormDraft(draftKeyRef.current, draftRef.current);
  };
  const [restoredBanner, setRestoredBanner] = useState(
    !!restored && (!!restored.preSend || !!restored.sessionId || Object.keys(restored.rowDrafts).length > 0),
  );
  const [targetMenuId, setTargetMenuId] = useState<string>(
    searchParams.get("menuId") ?? restored?.preSend?.targetMenuId ?? "",
  );
  const [headers, setHeaders] = useState<string[]>(restored?.preSend?.headers ?? []);
  const [sourceRows, setSourceRows] = useState<ImportSourceRow[]>(restored?.preSend?.sourceRows ?? []);
  const [sheetNames, setSheetNames] = useState<string[]>(restored?.preSend?.sheetNames ?? []);
  // MVP-11: sheets chosen (in order) by the owner; default = file order.
  const [chosenSheets, setChosenSheets] = useState<string[]>(restored?.preSend?.chosenSheets ?? []);
  const [fileName, setFileName] = useState(restored?.preSend?.fileName ?? "");
  const [mapping, setMapping] = useState<ImportMapping>(
    restored?.preSend?.mapping ?? {
      productName: "",
      price: "",
      sectionName: "",
      description: "",
      imageUrl: "",
      prepNotes: "",
    },
  );
  const [session, setSession] = useState<ImportSessionDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [reviewPage, setReviewPage] = useState(1);
  const [rowBusy, setRowBusy] = useState<Record<string, boolean>>({});
  const busyRef = useRef(false);
  const [imported, setImported] = useState(false);
  // Import outcome stays on the page (not a passing note) until the
  // owner hides it or starts another import. It is kept in the
  // per-account device draft, so navigating away does not lose it.
  const [importResult, setImportResultState] = useState<{
    result: ImportConfirmResult;
    publicationNote: string;
  } | null>(restored?.result ?? null);
  const setImportResult = (value: { result: ImportConfirmResult; publicationNote: string } | null) => {
    setImportResultState(value);
    persistDraft({ result: value });
  };
  const clearImportOutcome = () => {
    setImportResult(null);
    setImported(false);
  };
  const [exportMenuId, setExportMenuId] = useState<string>("");
  const [rowDrafts, setRowDrafts] = useState<Record<string, ImportRowDraft>>(
    restored?.rowDrafts ?? {},
  );
  // Existing groups on the main menu, for pick-from-existing in review.
  const defaultMenu = useQuery({ queryKey: ["catalog", "menus", "default"], queryFn: catalogApi.getDefaultMenu });
  const defaultMenuDetail = useQuery({
    queryKey: ["catalog", "menu", defaultMenu.data?.id],
    queryFn: () => catalogApi.getMenu(defaultMenu.data?.id as string),
    enabled: !!defaultMenu.data,
  });
  const existingSections = (defaultMenuDetail.data?.sections ?? []).filter((x) => x.isActive).map((x) => x.name);
  const [bulkResolution, setBulkResolution] = useState("1");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);
  const [sendProgress, setSendProgress] = useState<{ done: number; total: number; waiting?: boolean } | null>(null);
  const [deletedRow, setDeletedRow] = useState<{ row: ImportSessionDetail["rows"][number]; index: number } | null>(null);
  const resumeTried = useRef(false);

  // A staged list survives leaving: pick it back up where it was
  // left, with its review order and unsaved row edits.
  useEffect(() => {
    if (resumeTried.current) return;
    resumeTried.current = true;
    const saved = restoredRef.current?.sessionId;
    if (!saved) return;
    catalogApi
      .getImportSession(saved)
      .then((s) => {
        const status = s.session.status;
        if (status === 0 || (typeof status === "string" && status.toLowerCase() === "staged")) {
          const savedOrder = draftRef.current.order;
          if (savedOrder.length > 0)
            s = { ...s, rows: applyReviewOrder(s.rows, savedOrder) };
          setSession(s);
          setMsg("Your earlier list is still here to check. Nothing is on your menu yet.");
        } else {
          persistDraft({ sessionId: null, order: [], rowDrafts: {} });
          setRowDrafts({});
        }
      })
      .catch(() => {
        persistDraft({ sessionId: null, order: [], rowDrafts: {} });
        setRowDrafts({});
      });
  }, []);

  // D4g: keep pre-send parsed rows + mapping on this device until
  // they are sent for checking (then the staged session is the
  // truth) — the original file itself is never stored.
  useEffect(() => {
    if (session) {
      if (draftRef.current.preSend) persistDraft({ preSend: null });
      return;
    }
    if (headers.length === 0 || sourceRows.length === 0) {
      if (draftRef.current.preSend) persistDraft({ preSend: null });
      return;
    }
    persistDraft({
      preSend: { headers, sourceRows, sheetNames, chosenSheets, fileName, mapping, targetMenuId },
    });
  }, [session, headers, sourceRows, sheetNames, chosenSheets, fileName, mapping, targetMenuId]);

  // D4g: unsaved row edits survive leaving, per account.
  useEffect(() => {
    persistDraft({ rowDrafts });
  }, [rowDrafts]);

  // ?menuId= must name a real, open, non-main menu; anything else falls
  // back to the main menu instead of failing at confirm time (FE-10).
  useEffect(() => {
    if (!menus.data || !targetMenuId) return;
    const valid = menus.data.some((m) => m.id === targetMenuId && !m.isDefault && !isArchivedMenu(m.status));
    if (!valid) {
      setTargetMenuId("");
      setErr("That menu link was not recognised, so the main menu is chosen instead. Pick a different menu below if you need one.");
    }
  }, [menus.data, targetMenuId]);

  const rememberSession = (s: ImportSessionDetail | null) => {
    setSession(s);
    if (s) persistDraft({ sessionId: s.session.id, preSend: null });
    else {
      persistDraft({ sessionId: null, order: [], rowDrafts: {}, preSend: null });
      setRowDrafts({});
    }
  };

  const discardKeptImport = () => {
    draftRef.current = { ...EMPTY_IMPORT_DRAFT };
    clearFormDraft(draftKeyRef.current);
    setRestoredBanner(false);
    setSession(null);
    setRowDrafts({});
    setHeaders([]);
    setSourceRows([]);
    setSheetNames([]);
    setChosenSheets([]);
    setFileName("");
    setImportResultState(null);
    setMsg("The kept list on this device was thrown away. Nothing was added to your menu.");
  };

  const onFile = async (file: File) => {
    if (planBlocked) return;
    setErr(null);
    clearImportOutcome();
    rememberSession(null);
    setRestoredBanner(false);
    setHeaders([]);
    setSourceRows([]);
    setSheetNames([]);
    setChosenSheets([]);
    setFileName(file.name);
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setErr("That file is too big to read here. Please use a file smaller than 10 MB.");
      return;
    }
    try {
      const allRows: ImportSourceRow[] = [];
      let allHeaders: string[] = [];
      if (file.name.toLowerCase().endsWith(".csv")) {
        const Papa = (await import("papaparse")).default;
        const text = await file.text();
        // Cap materialisation: never parse more rows than we can stage.
        const parsed = Papa.parse<string[]>(text, { skipEmptyLines: true, preview: MAX_IMPORT_ROWS + 2 });
        const [head, ...body] = parsed.data;
        allHeaders = dedupeHeaders((head ?? []).map((h) => String(h ?? "")));
        for (const row of body) {
          const cells: Record<string, string> = {};
          allHeaders.forEach((h, i) => {
            cells[h] = String(row[i] ?? "");
          });
          allRows.push({ sheetName: "Sheet1", cells, formulaHeaders: [] });
        }
        setSheetNames(["Sheet1"]); setChosenSheets(["Sheet1"]);
      } else if (file.name.toLowerCase().endsWith(".xls")) {
        setErr("Old-style Excel (.xls) files cannot be read here. Please save the file as .xlsx or CSV and try again.");
        return;
      } else {
        // G-06/C-A10: maintained parser (read-excel-file) in a worker,
        // behind a pre-parse zip guard — never the unmaintained xlsx pkg.
        const buf = await file.arrayBuffer();
        const { xlsxGuardProblem } = await import("./spreadsheetGuard");
        const problem = xlsxGuardProblem(buf);
        if (problem) throw new Error(problem);
        const readXlsxFile = (await import("read-excel-file/browser")).default;
        let sheets;
        try {
          sheets = await readXlsxFile(file, { worker: true });
        } catch {
          sheets = await readXlsxFile(file);
        }
        if (sheets.length === 0) throw new Error("The file has no sheets.");
        if (sheets.length > MAX_IMPORT_SHEETS) {
          throw new Error(
            `That file has ${sheets.length} sheets — please use a file with at most ${MAX_IMPORT_SHEETS} sheets, or split it into smaller lists.`,
          );
        }
        setSheetNames(sheets.map((s) => s.sheet)); setChosenSheets(sheets.map((s) => s.sheet));
        for (const { sheet: sheetName, data: grid } of sheets) {
          const [head, ...body] = grid.slice(0, MAX_IMPORT_ROWS + 1);
          if ((head ?? []).length > MAX_IMPORT_COLUMNS) {
            throw new Error(`That sheet has too many columns (over ${MAX_IMPORT_COLUMNS}). Please remove extra columns and try again.`);
          }
          const sheetHeaders = dedupeHeaders((head ?? []).map((h) => String(h ?? "")));
          for (const h of sheetHeaders) if (!allHeaders.includes(h)) allHeaders.push(h);
          for (const row of body) {
            const cells: Record<string, string> = {};
            sheetHeaders.forEach((h, colIdx) => {
              const v = row[colIdx];
              cells[h] = v == null ? "" : v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
            });
            // Formula cells arrive as their last calculated value (or
            // empty); an empty price is flagged in review like any gap.
            allRows.push({ sheetName, cells, formulaHeaders: [] });
            if (allRows.length > MAX_IMPORT_ROWS) {
              throw new Error(`That file has more than ${MAX_IMPORT_ROWS.toLocaleString()} rows — please split it into smaller lists.`);
            }
          }
        }
      }
      if (allRows.length > MAX_IMPORT_ROWS) {
        setErr(`That file has more than ${MAX_IMPORT_ROWS.toLocaleString()} rows — please split it into smaller lists.`);
        return;
      }
      setHeaders(allHeaders);
      setSourceRows(allRows);
      setMapping(guessImportMapping(allHeaders));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not read that file.");
    }
  };

  const mapped = useMemo(
    () =>
      mapImportRows(
        headers,
        orderSourceRowsBySheet(sourceRows, chosenSheets.length > 0 ? chosenSheets : sheetNames),
        mapping,
      ),
    [headers, sourceRows, mapping, chosenSheets, sheetNames],
  );
  // CTO-02: standalone sheets (Categories/Extras/Assignments/Deals/
  // Discounts/Branch prices) map beside the foods and travel in the
  // same staged list; the server applies them in dependency order.
  const entityMapped = useMemo(
    () =>
      mapEntityImportRows(
        headers,
        orderSourceRowsBySheet(sourceRows, chosenSheets.length > 0 ? chosenSheets : sheetNames),
      ),
    [headers, sourceRows, chosenSheets, sheetNames],
  );
  const allMappedRows = useMemo(
    () => [...mapped.rows, ...entityMapped.rows],
    [mapped.rows, entityMapped.rows],
  );
  const duplicateNames = useMemo(() => duplicateImportNames(mapped.rows), [mapped.rows]);
  const nearDupSections = useMemo(
    () =>
      nearDuplicateSections(
        [...new Set(mapped.rows.map((r) => r.sectionName).filter(Boolean) as string[])],
        existingSections,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mapped.rows, defaultMenuDetail.data],
  );

  const sendRows = async () => {
    if (busyRef.current || planBlocked) return;
    busyRef.current = true;
    setBusy(true);
    setErr(null);
    try {
      // A big list is sent in parts (each under the server's size limit);
      // progress counts rows, and a part that stops throws the half-sent
      // list away with a plain explanation (catalogApi.stageRows).
      const s = await catalogApi.stageRows(
        { sourceLabel: fileName || "client-import", rows: allMappedRows },
        (done, total, waiting) => setSendProgress(total > done || waiting ? { done, total, waiting } : null),
      );
      rememberSession(s);
      setMsg("Your list is ready to check below. Nothing is on your menu yet.");
    } catch (e) {
      setErr(e instanceof ImportSendError ? e.message : problemMessage(e));
    } finally {
      busyRef.current = false;
      setBusy(false);
      setSendProgress(null);
    }
  };

  const updateRow = async (
    rowId: string,
    patch: Partial<import("./api").ImportRowWrite>,
    current: ImportSessionDetail["rows"][number],
  ) => {
    if (!session || planBlocked || rowBusy[rowId] || bulkBusy) return;
    setRowBusy((s) => ({ ...s, [rowId]: true }));
    try {
      const updated = await catalogApi.updateImportRow(session.session.id, rowId, {
        sectionName: current.sectionName ?? null,
        productName: current.productName,
        description: current.description ?? null,
        price: current.price ?? null,
        resolution: normalizeResolution(current.resolution),
        acceptVariants: current.acceptVariants,
        imageUrl: current.imageUrl ?? null,
        modifierGroups: current.modifierGroups ?? null,
        prepNotes: current.prepNotes ?? null,
        entityKind: current.entityKind,
        entity: current.entity ?? null,
        ...patch,
      });
      setSession((s) => (s ? { ...s, rows: s.rows.map((r) => (r.id === rowId ? updated : r)) } : s));
      setRowDrafts((s) => {
        const next = { ...s };
        delete next[rowId];
        return next;
      });
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      setRowBusy((s) => ({ ...s, [rowId]: false }));
    }
  };

  const persistOrder = (rows: ImportSessionDetail["rows"]) => {
    if (!session) return;
    persistDraft({ order: rows.map((r) => r.id) });
  };

  const moveRow = (rowId: string, dir: -1 | 1) => {
    if (!session || planBlocked || busy || bulkBusy) return;
    const rows = moveReviewRow(session.rows, rowId, dir);
    persistOrder(rows);
    setSession({ ...session, rows });
  };

  // Delete = recorded on the server as Skip, then the row leaves this
  // list. Undo restores the row and its previous resolution the same way.
  const deleteRow = async (row: ImportSessionDetail["rows"][number]) => {
    if (!session || planBlocked || rowBusy[row.id] || busy || bulkBusy) return;
    const index = session.rows.findIndex((r) => r.id === row.id);
    setRowBusy((s) => ({ ...s, [row.id]: true }));
    try {
      await catalogApi.updateImportRow(session.session.id, row.id, {
        sectionName: row.sectionName ?? null,
        productName: row.productName,
        description: row.description ?? null,
        price: row.price ?? null,
        resolution: 3,
        acceptVariants: row.acceptVariants,
        imageUrl: row.imageUrl ?? null,
        modifierGroups: row.modifierGroups ?? null,
        prepNotes: row.prepNotes ?? null,
        entityKind: row.entityKind,
        entity: row.entity ?? null,
      });
      setSession((s) => (s ? { ...s, rows: removeReviewRow(s.rows, row.id) } : s));
      setDeletedRow({ row, index });
      setMsg(`Removed “${row.productName || "that row"}” — it will not be added.`);
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      setRowBusy((s) => ({ ...s, [row.id]: false }));
    }
  };

  const undoDelete = async () => {
    if (!session || !deletedRow || planBlocked || busy || bulkBusy) return;
    const { row, index } = deletedRow;
    try {
      const restored = await catalogApi.updateImportRow(session.session.id, row.id, {
        sectionName: row.sectionName ?? null,
        productName: row.productName,
        description: row.description ?? null,
        price: row.price ?? null,
        resolution: normalizeResolution(row.resolution),
        acceptVariants: row.acceptVariants,
        imageUrl: row.imageUrl ?? null,
        modifierGroups: row.modifierGroups ?? null,
        prepNotes: row.prepNotes ?? null,
        entityKind: row.entityKind,
        entity: row.entity ?? null,
      });
      setSession((s) => {
        if (!s) return s;
        const rows = [...s.rows];
        rows.splice(Math.min(index, rows.length), 0, restored);
        return { ...s, rows };
      });
      setDeletedRow(null);
      setMsg(`“${row.productName || "That row"}” is back in the list.`);
    } catch (e) {
      setErr(problemMessage(e));
    }
  };

  // Bulk resolution: the same per-row save, applied to every row it can
  // apply to. Update-existing skips unmatched rows and says how many.
  const applyBulkResolution = async () => {
    if (!session || planBlocked || busy || bulkBusy) return;
    const resolution = Number(bulkResolution);
    const { apply, notApplicable } = bulkResolutionTargets(session.rows, resolution);
    if (apply.length === 0) {
      setErr("No rows can take that choice — “Update the item with this name” needs a food with the same name already on your menu.");
      return;
    }
    setBulkBusy(true);
    setBulkProgress({ done: 0, total: apply.length });
    setErr(null);
    let done = 0;
    const failed: string[] = [];
    for (const row of apply) {
      if (normalizeResolution(row.resolution) === resolution) {
        done += 1;
        setBulkProgress({ done, total: apply.length });
        continue;
      }
      try {
        const updated = await catalogApi.updateImportRow(session.session.id, row.id, {
          sectionName: row.sectionName ?? null,
          productName: row.productName,
          description: row.description ?? null,
          price: row.price ?? null,
          resolution,
          acceptVariants: row.acceptVariants,
          imageUrl: row.imageUrl ?? null,
          modifierGroups: row.modifierGroups ?? null,
          prepNotes: row.prepNotes ?? null,
          entityKind: row.entityKind,
          entity: row.entity ?? null,
        });
        done += 1;
        setSession((s) => (s ? { ...s, rows: s.rows.map((r) => (r.id === row.id ? updated : r)) } : s));
      } catch {
        failed.push(row.productName || "a row");
      }
      setBulkProgress({ done: done + failed.length, total: apply.length });
    }
    setBulkBusy(false);
    setBulkProgress(null);
    const label = resolution === 1 ? "Add as new item" : resolution === 2 ? "Update the item with this name" : resolution === 3 ? "Skip this row" : "Decide for me";
    setMsg(
      `Set ${done} row${done === 1 ? "" : "s"} to “${label}”.` +
        (notApplicable.length > 0 ? ` ${notApplicable.length} row${notApplicable.length === 1 ? " has" : "s have"} no matching food, so ${notApplicable.length === 1 ? "it was" : "they were"} left as ${notApplicable.length === 1 ? "it was" : "they were"}.` : "") +
        (failed.length > 0 ? ` Could not save: ${failed.join(", ")} — please set those rows one by one.` : ""),
    );
  };

  const confirmSummary = useMemo(() => {
    const rows = session?.rows ?? [];
    return {
      total: rows.length,
      addNew: rows.filter((r) => normalizeResolution(r.resolution) === 1).length,
      update: rows.filter((r) => normalizeResolution(r.resolution) === 2).length,
      skip: rows.filter((r) => normalizeResolution(r.resolution) === 3).length,
      decide: rows.filter((r) => normalizeResolution(r.resolution) === 0).length,
      problems: rows.filter((r) => r.error && normalizeResolution(r.resolution) !== 3).length,
      groups: new Set(rows.map((r) => (r.sectionName ?? "").trim()).filter(Boolean)).size,
    };
  }, [session]);

  const targetMenu = (menus.data ?? []).find((m) => m.id === targetMenuId);
  const targetIsLive = targetMenu ? targetMenu.isPublished : (menus.data ?? []).find((m) => m.isDefault)?.isPublished;
  const publicationNote = targetIsLive
    ? "That menu is already live: customers keep seeing the menu as it is now until you open the menu builder and tap “Put live now” after adding."
    : "That menu is not live yet: customers will not see these foods until you open the menu builder and tap “Put live now”.";
  const reviewRows = session?.rows ?? [];
  const reviewPageRows = reviewRows.slice((reviewPage - 1) * REVIEW_PAGE_SIZE, reviewPage * REVIEW_PAGE_SIZE);

  const targetMenuSelect = (
    <Field label="Add these foods to which menu?" htmlFor="importTargetMenu">
      <Select id="importTargetMenu" disabled={planBlocked || bulkBusy} value={targetMenuId} onChange={(e) => setTargetMenuId(e.target.value)} className="max-w-72">
        <option value="">Main menu</option>
        {(menus.data ?? [])
          .filter((m) => !m.isDefault && !isArchivedMenu(m.status))
          .map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
      </Select>
    </Field>
  );

  return (
    <div>
      <PageHeader
        title="Import & export"
        scope="Whole shop — one menu, branch prices can differ"
        subtitle={singleBranch ? "Bring in a menu list from a file, or download your foods list as a backup." : "Bring in a menu list from a file, or save a copy of your menu."}
      />
      <PlanMenuNote />
      {/* P1 journey bar + import first: bringing a menu in is the main
          job; saving a copy sits after the import flow below. */}
      <JourneyBar
        label="Import steps"
        steps={["Choose file", "Which column is which", "Check your list", "Add to my menu"]}
        current={session ? 2 : headers.length > 0 ? 1 : 0}
        done={!!importResult && !session}
      />
      {restoredBanner ? (
        <div className="mb-4 rounded-control bg-brand-soft px-3 py-2 text-sm text-ink" role="note">
          <p className="font-medium">
            Welcome back — we kept your import list on this device for this account, including
            row changes you had not saved yet. Nothing is on your menu yet, and your menu may
            have changed since, so please check the list before adding it. Your original file
            was never stored or uploaded.
          </p>
          <Button size="sm" variant="outline" className="mt-2" onClick={discardKeptImport}>
            Discard kept list
          </Button>
        </div>
      ) : null}
      {msg ? (
        <div className="mb-4">
          <SuccessNote>{msg}</SuccessNote>
          {imported ? (
            <p className="mt-2">
              <Link to="/app/menu/builder" className="font-semibold text-brand underline">
                Open your menu
              </Link>{" "}
              to check it and put it live when you are ready.
            </p>
          ) : null}
        </div>
      ) : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}

      {importResult ? (
        <SectionCard ariaLabel="Import result" className="mb-3">
          <h2 className="mb-2 text-base font-semibold">Import finished</h2>
          <p className="mb-2">
            <span className="font-bold">{importResult.result.applied ?? 0} items added</span>
            {importResult.result.skipped ? <>, {importResult.result.skipped} skipped</> : null}.
          </p>
          {(importResult.result.details ?? []).filter(Boolean).length > 0 ? (
            <ul className="mb-2 list-disc ps-5 text-base text-muted">
              {(importResult.result.details ?? []).filter(Boolean).map((detail, index) => (
                <li key={index}>{detail}</li>
              ))}
            </ul>
          ) : null}
          {(importResult.result.warnings ?? []).map((warning, index) => (
            <p key={index} className="mb-1 text-base font-medium text-warning" role="status">
              Please check: {warning}
            </p>
          ))}
          <p className="mb-3 text-base text-muted">{importResult.publicationNote}</p>
          <div className="flex flex-wrap gap-2">
            <Link to="/app/menu/builder" className={buttonClasses({ size: "compact" })}>
              Open your menu
            </Link>
            <Link to="/app/menu/products" className={buttonClasses({ variant: "outline", size: "compact" })}>
              See all foods
            </Link>
            <Button size="compact" variant="ghost" onClick={() => setImportResult(null)}>
              Hide this result
            </Button>
          </div>
        </SectionCard>
      ) : null}


      {!session ? (
        <>
          <SectionCard variant="stat" className="mb-3">
            <label htmlFor="importFile" className="mb-2 flex items-center gap-2 font-semibold">
              <FileSpreadsheet className="h-5 w-5 text-brand" aria-hidden /> Choose your Excel or CSV file
            </label>
            <input
              id="importFile"
              type="file"
              accept=".csv,.xlsx"
              disabled={planBlocked}
              className="min-h-touch w-full"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void onFile(f);
              }}
            />
            <p className="mt-2 text-sm text-muted">
              Tip: one column for the item name, one for the price. Extra price columns (like Small and Large) are
              kept as sizes. Every sheet in the file is read.
            </p>
            <p className="mt-2 text-sm text-muted">
              Limits: file up to 10 MB, up to {MAX_IMPORT_ROWS.toLocaleString()} rows, up to {MAX_IMPORT_SHEETS}{" "}
              sheets. The file is read on your device and a big list is sent in parts for checking — you do not
              need to split it yourself.
            </p>
            <p className="mt-3 text-sm font-semibold">Starter files (templates)</p>
            <p className="mt-1 text-sm text-muted">
              One file can hold several sheets: foods, plus groups, extras, deals, discounts and
              branch prices on their own sheets. Download a starter file for each kind you need —
              in Excel, name the sheet as the button says.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {IMPORT_TEMPLATES.map((template) => (
                <Button
                  key={template.kind}
                  variant="outline"
                  onClick={() => downloadImportTemplate(template)}
                >
                  {template.label}
                </Button>
              ))}
            </div>
          </SectionCard>

          {headers.length > 0 ? (
            <SectionCard variant="stat" className="mb-3">
              <h2 className="mb-1 text-base font-semibold">Which column is which?</h2>
              <p className="mb-4 text-sm text-muted">
                We guessed. Please check — the name and price columns are the important ones.
                {sheetNames.length > 1 ? ` Read ${sheetNames.length} sheets: ${sheetNames.join(", ")}.` : ""}
              </p>
              {sheetNames.length > 1 ? (
                <div className="mb-4 rounded-control bg-warm p-3">
                  <p className="mb-2 text-sm font-semibold">Sheets in this file — tick the ones to bring in, in this order:</p>
                  <ul className="space-y-1">
                    {sheetNames.map((name) => {
                      const chosen = chosenSheets.includes(name);
                      const pos = chosenSheets.indexOf(name);
                      return (
                        <li key={name} className="flex flex-wrap items-center gap-2 text-sm">
                          <label className="flex min-h-touch items-center gap-2">
                            <input
                              type="checkbox"
                              className="h-5 w-5"
                              checked={chosen}
                              onChange={(e) =>
                                setChosenSheets((cur) =>
                                  e.target.checked ? [...cur, name] : cur.filter((x) => x !== name),
                                )
                              }
                            />
                            {name}{chosen ? ` (sheet ${pos + 1} brought in)` : ""}
                          </label>
                          {chosen && pos > 0 ? (
                            <button type="button" className="font-semibold text-brand underline" onClick={() => setChosenSheets((cur) => { const next=[...cur]; const i=next.indexOf(name); [next[i-1],next[i]]=[next[i]!,next[i-1]!]; return next; })}>
                              Bring in earlier
                            </button>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                  {chosenSheets.length === 0 ? (
                    <p className="mt-1 text-sm font-medium text-warning" role="alert">Tick at least one sheet.</p>
                  ) : null}
                </div>
              ) : null}
              {duplicateNames.length > 0 ? (
                <p className="mb-2 text-sm font-medium text-warning" role="alert">
                  Same food more than once in this file:{" "}
                  {duplicateNames.map((d) => `${d.name} (${d.count} times)`).join(", ")}. They will
                  be marked when you check the list — keep one, or update the same food.
                </p>
              ) : null}
              {nearDupSections.length > 0 ? (
                <p className="mb-2 text-sm font-medium text-warning" role="alert">
                  Group names that look like groups you already have:{" "}
                  {nearDupSections.map((d) => `“${d.fileName}” looks like “${d.existingName}”`).join(", ")}.
                  You can pick the existing group when you check the list, so you do not get two
                  nearly-same groups.
                </p>
              ) : null}
              <div className="grid gap-4 sm:grid-cols-2">
                {FIELDS.map((f) => (
                  <Field key={f.key} label={f.label} htmlFor={`map-${f.key}`} optional={f.key !== "productName"}>
                    {/* Long list (every column in the file): searchable
                        picker per §17; short lists stay plain Select. */}
                    <SearchableSelect
                      id={`map-${f.key}`}
                      disabled={planBlocked}
                      value={mapping[f.key]}
                      placeholder="Not in my file"
                      emptyText="No column with that name."
                      listLabel={`${f.label} column`}
                      options={[
                        { value: "", label: "Not in my file" },
                        ...headers.map((h) => ({ value: h, label: h })),
                      ]}
                      onChange={(value) => {
                        setMapping((m) => {
                          const next = { ...m, [f.key]: value };
                          // One column cannot be two things at once.
                          for (const other of FIELDS) {
                            if (other.key !== f.key && value && next[other.key] === value) next[other.key] = "";
                          }
                          return next;
                        });
                      }}
                    />
                  </Field>
                ))}
              </div>
              {mapped.variantColumns.length > 0 ? (
                <p className="mb-2 text-sm font-medium text-brand-deep" role="status">
                  Extra price columns found: {mapped.variantColumns.join(", ")}. They will be offered as sizes for
                  each food when you check the list.
                </p>
              ) : null}
              {mapped.modifierColumns.length > 0 ? (
                <p className="mb-2 text-sm font-medium text-warning" role="alert">
                  Columns that look like extra choices ({mapped.modifierColumns.join(", ")}) cannot be brought in from a
                  file — extra choices need setting up on each food afterwards. They will not be added.
                </p>
              ) : null}
              {mapped.modifierGroupRowCount > 0 ? (
                <p className="mb-2 text-sm font-medium text-brand-deep" role="status">
                  Extra choices found in this file for {mapped.modifierGroupRowCount} food
                  {mapped.modifierGroupRowCount === 1 ? "" : "s"} — they will be added with those foods.
                </p>
              ) : null}
              {mapped.unreadableModifierRowCount > 0 ? (
                <p className="mb-2 text-sm font-medium text-warning" role="alert">
                  The extra choices in {mapped.unreadableModifierRowCount} row
                  {mapped.unreadableModifierRowCount === 1 ? "" : "s"} could not be read, so those extra choices will not
                  be added — set them up on each food afterwards.
                </p>
              ) : null}
              {mapped.modifierGroupRowCount === 0 ? (
                <p className="mb-2 text-sm text-muted">
                  Please note: extra choices (like “Extra cheese +Rs 50”) are only brought in when the file
                  carries them in the column headed “Modifiers” of a menu copy saved from here — otherwise set them up on
                  each food afterwards.
                </p>
              ) : null}
              {mapped.ignoredColumns.length > 0 ? (
                <p className="mb-2 text-sm text-muted">
                  These columns will not be used: {mapped.ignoredColumns.join(", ")}.
                </p>
              ) : null}
              {mapped.blankNameCount > 0 ? (
                <p className="mb-2 text-sm font-medium text-warning" role="alert">
                  {mapped.blankNameCount} row{mapped.blankNameCount === 1 ? " has" : "s have"} no food name. They
                  will be marked for you to fix or skip when you check the list.
                </p>
              ) : null}
              {entityMapped.rows.length > 0 ? (
                <p className="mb-2 text-sm font-medium text-brand-deep" role="status">
                  Also found:{" "}
                  {Object.entries(entityMapped.counts)
                    .map(([kind, count]) => `${count} ${ENTITY_KIND_LABELS[kind] ?? kind}${count === 1 ? "" : "s"}`)
                    .join(", ")}
                  . They are checked and added with the foods, in the right order.
                </p>
              ) : null}
              <p className="mb-3 text-sm text-muted">
                  {mapped.rows.length} items found.
                  {mapped.rows.length > 20
                    ? ` This preview shows only the first 20 — all ${mapped.rows.length} are sent, and you check every row on the next screen before anything is added to your menu.`
                    : " You check every row on the next screen before anything is added to your menu."}
                </p>
              <ul className="max-h-64 space-y-2 overflow-y-auto lg:hidden">
                {mapped.rows.slice(0, 20).map((r, i) => (
                  <ListCard key={i} as="li" divide={false} className="p-3">
                    <p className="font-semibold">{r.productName ?? <span className="text-warning">No name</span>}</p>
                    <p className="text-sm text-muted">
                      {r.sectionName ?? "No group"} · {r.price != null ? money(r.price) : "No price"}
                      {r.priceIsFormula ? " (from a formula — please check)" : ""}
                      {r.variantCandidates.length > 0
                        ? ` · Sizes: ${r.variantCandidates.map((v) => `${v.columnName} ${v.price != null ? money(v.price) : ""}`).join(", ")}`
                        : ""}
                    </p>
                  </ListCard>
                ))}
              </ul>
              <div className="hidden lg:block">
              <TableShell caption="First rows in your file" maxHeightClassName="max-h-64 overflow-y-auto">
                  <thead>
                    <tr>
                      <th scope="col" className={thCls}>Item</th>
                      <th scope="col" className={thCls}>Group</th>
                      <th scope="col" className={thCls}>Price</th>
                      <th scope="col" className={thCls}>Sizes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {mapped.rows.slice(0, 20).map((r, i) => (
                      <tr key={i} className="border-t border-line">
                        <td className={tdCls}>{r.productName ?? <span className="text-warning">No name</span>}</td>
                        <td className={tdCls}>{r.sectionName ?? "—"}</td>
                        <td className={tdCls}>
                          {r.price != null ? money(r.price) : "—"}
                          {r.priceIsFormula ? " (from a formula — please check)" : ""}
                        </td>
                        <td className={tdCls}>
                          {r.variantCandidates.length > 0
                            ? r.variantCandidates.map((v) => `${v.columnName} ${v.price != null ? money(v.price) : ""}`).join(", ")
                            : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
              </TableShell>
              </div>
              <div className="mt-4">{targetMenuSelect}</div>
              <Button size="lg" className="mt-2" disabled={busy || planBlocked || allMappedRows.length === 0 || (mapped.rows.length > 0 && !mapping.productName) || (sheetNames.length > 1 && chosenSheets.length === 0)} onClick={() => void sendRows()}>
                <Upload className="h-5 w-5" aria-hidden />{" "}
                {busy
                  ? sendProgress
                    ? `Sending… ${sendProgress.done.toLocaleString()} of ${sendProgress.total.toLocaleString()} rows`
                    : "Please wait…"
                  : "Send the list for checking"}
              </Button>
              {busy && sendProgress ? (
                <p className="mt-2 text-sm font-semibold text-ink" role="status">
                  {sendProgress.waiting
                    ? `Pausing a moment so the shop can keep up (${sendProgress.done.toLocaleString()} of ${sendProgress.total.toLocaleString()} rows sent) — please keep this page open, sending continues by itself.`
                    : `Sending your list in parts (${sendProgress.done.toLocaleString()} of ${sendProgress.total.toLocaleString()} rows sent) — please keep this page open.`}
                </p>
              ) : null}
            </SectionCard>
          ) : null}

        </>
      ) : (
        <SectionCard variant="stat" className="mb-0">
          <h2 className="mb-1 text-base font-semibold">Check your list</h2>
          <p className="mb-4 text-sm text-muted">
            {session.session.rowCount} items from {session.session.fileName}. Rows with a problem are marked — fix
            them or skip them. {publicationNote}
          </p>
          <p className="mb-2 text-sm text-muted" role="status">
            Before you add: {confirmSummary.total} rows — {confirmSummary.addNew} to add as new,{" "}
            {confirmSummary.update} to update, {confirmSummary.skip} to skip, {confirmSummary.decide} decided for
            you, in {confirmSummary.groups} group{confirmSummary.groups === 1 ? "" : "s"}.
            {confirmSummary.problems > 0
              ? ` ${confirmSummary.problems} row${confirmSummary.problems === 1 ? " has" : "s have"} a problem to fix or skip.`
              : ""}
          </p>
          <div className="mb-3 flex flex-wrap items-end gap-2 rounded-control bg-warm p-3">
            <Field label="Set every row to" htmlFor="bulkResolution">
              <Select id="bulkResolution" disabled={planBlocked || busy || bulkBusy} value={bulkResolution} onChange={(e) => setBulkResolution(e.target.value)} className="max-w-64">
                <option value="0">Decide for me</option>
                <option value="1">Add as new item</option>
                <option value="2">Update the item with this name</option>
                <option value="3">Skip this row</option>
              </Select>
            </Field>
            <Button variant="outline" disabled={planBlocked || busy || bulkBusy || reviewRows.length === 0} onClick={() => void applyBulkResolution()}>
              {bulkBusy ? "Saving — please wait…" : "Apply to all rows"}
            </Button>
            <p className="w-full text-sm text-muted">
              “Update the item with this name” only changes rows that match a food already on your menu; the rest stay as they are and we tell you how many.
            </p>
            {bulkBusy ? (
              <p className="w-full text-sm font-semibold text-ink" role="status">
                Saving every row{bulkProgress ? ` (${bulkProgress.done} of ${bulkProgress.total} done)` : ""} — please wait. Rows cannot be changed, added to your menu, or thrown away until this finishes, so nothing is lost.
              </p>
            ) : null}
          </div>
          {deletedRow ? (
            <p className="mb-3 flex flex-wrap items-center gap-3 rounded-control bg-brand-soft px-3 py-2 text-sm font-semibold" role="status">
              <span>Removed “{deletedRow.row.productName || "that row"}” — it will not be added.</span>
              <button type="button" disabled={bulkBusy || busy} onClick={() => void undoDelete()} className="px-1 font-extrabold text-brand-deep underline disabled:cursor-not-allowed disabled:opacity-50">
                Undo
              </button>
            </p>
          ) : null}
          <datalist id="import-existing-groups">
            {existingSections.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
          <ul className="space-y-2">
            {reviewPageRows.map((r) => {
              const globalIndex = reviewRows.findIndex((x) => x.id === r.id);
              const draft = rowDrafts[r.id] ?? {};
              const rowDisabled = planBlocked || !!rowBusy[r.id] || busy || bulkBusy;
              const setDraft = (patch: Partial<typeof draft>) =>
                setRowDrafts((s) => ({ ...s, [r.id]: { ...s[r.id], ...patch } }));
              return (
              <li key={r.id} className="rounded-control border border-line p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="block"><span className="mb-1 block text-label text-ink">Food name</span>
                  <Input
                    disabled={rowDisabled}
                    aria-label="Food name"
                    value={draft.productName ?? r.productName}
                    className="max-w-60"
                    onChange={(e) => setDraft({ productName: e.target.value })}
                    onBlur={(e) => {
                      if (e.target.value !== r.productName) void updateRow(r.id, { productName: e.target.value }, r);
                    }}
                  />
                  </label>
                  <label className="block"><span className="mb-1 block text-label text-ink">Price</span>
                  <Input
                    disabled={rowDisabled}
                    aria-label="Price"
                    type="text"
                    inputMode="decimal"
                    value={draft.price ?? (r.price == null ? "" : String(r.price))}
                    className="max-w-32"
                    onChange={(e) => setDraft({ price: e.target.value })}
                    onBlur={(e) => {
                      const v = e.target.value === "" ? null : Number(e.target.value);
                      if (v !== null && (!Number.isFinite(v) || v < 0 || Math.round(v * 100) !== v * 100)) {
                        setErr(`The price for ${r.productName || "that row"} must be a number like 450 or 450.50.`);
                        setDraft({ price: r.price == null ? "" : String(r.price) });
                        return;
                      }
                      if (v !== r.price) void updateRow(r.id, { price: v }, r);
                    }}
                  />
                  </label>
                  <label className="block"><span className="mb-1 block text-label text-ink">Group</span>
                  <Input
                    disabled={rowDisabled}
                    aria-label="Group"
                    placeholder="Group"
                    list="import-existing-groups"
                    value={draft.sectionName ?? r.sectionName ?? ""}
                    className="max-w-44"
                    onChange={(e) => setDraft({ sectionName: e.target.value })}
                    onBlur={(e) => {
                      const v = e.target.value.trim() || null;
                      if (v !== (r.sectionName ?? null)) void updateRow(r.id, { sectionName: v }, r);
                    }}
                  />
                  </label>
                  <label className="block"><span className="mb-1 block text-label text-ink">Description</span>
                  <Input
                    disabled={rowDisabled}
                    aria-label="Description"
                    placeholder="Description"
                    value={draft.description ?? r.description ?? ""}
                    className="max-w-60"
                    onChange={(e) => setDraft({ description: e.target.value })}
                    onBlur={(e) => {
                      const v = e.target.value.trim() || null;
                      if (v !== (r.description ?? null)) void updateRow(r.id, { description: v }, r);
                    }}
                  />
                  </label>
                  <label className="block"><span className="mb-1 block text-label text-ink">Picture web address</span>
                  <span className="flex items-start gap-2">
                  {(draft.imageUrl ?? r.imageUrl) && !validatePastedUrl(draft.imageUrl ?? r.imageUrl ?? "", "menu-item") ? (
                    <img
                      src={resolveMediaUrl((draft.imageUrl ?? r.imageUrl ?? "").trim()) ?? undefined}
                      srcSet={mediaSrcSet((draft.imageUrl ?? r.imageUrl ?? "").trim())}
                      sizes="56px"
                      alt=""
                      width={56}
                      height={56}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      onError={(e) => { e.currentTarget.style.display = "none"; }}
                      className="h-14 w-14 shrink-0 rounded-control object-cover"
                    />
                  ) : null}
                  <span>
                  <Input
                    disabled={rowDisabled}
                    aria-label="Picture web address"
                    placeholder="Picture web address"
                    value={draft.imageUrl ?? r.imageUrl ?? ""}
                    className="max-w-56"
                    onChange={(e) => setDraft({ imageUrl: e.target.value })}
                    onBlur={(e) => {
                      const v = e.target.value.trim() || null;
                      if (v === (r.imageUrl ?? null)) return;
                      // Validate before staging: a broken/http/non-picture
                      // address must not silently become the food photo.
                      const problem = v ? validatePastedUrl(v, "menu-item") : null;
                      if (problem) {
                        setErr(`Picture for ${r.productName || "that row"}: ${problem}`);
                        setDraft({ imageUrl: r.imageUrl ?? "" });
                        return;
                      }
                      void updateRow(r.id, { imageUrl: v }, r);
                    }}
                  />
                  {(draft.imageUrl ?? r.imageUrl) ? (
                    <span className="mt-0.5 block text-sm text-muted">
                      {isOwnMediaUrl((draft.imageUrl ?? r.imageUrl ?? "").trim())
                        ? "Your saved photo"
                        : "Linked from another website — check the preview is the right picture"}
                    </span>
                  ) : null}
                  </span>
                  </span>
                  </label>
                  <label className="block"><span className="mb-1 block text-label text-ink">Kitchen note</span>
                  <Input
                    disabled={rowDisabled}
                    aria-label="Kitchen note"
                    placeholder="Kitchen note"
                    value={draft.prepNotes ?? r.prepNotes ?? ""}
                    className="max-w-52"
                    onChange={(e) => setDraft({ prepNotes: e.target.value })}
                    onBlur={(e) => {
                      const v = e.target.value.trim() || null;
                      if (v !== (r.prepNotes ?? null)) void updateRow(r.id, { prepNotes: v }, r);
                    }}
                  />
                  </label>
                  {r.entityKind && r.entityKind !== "Product" ? (
                    <Badge tone="info">{ENTITY_KIND_LABELS[r.entityKind] ?? r.entityKind}</Badge>
                  ) : null}
                  {entityRowSummary(r) ? (
                    <span className="text-sm text-muted">{entityRowSummary(r)}</span>
                  ) : null}
                  {r.error ? <Badge tone="danger">{r.error}</Badge> : <Badge tone="success">Ready</Badge>}
                  {(r.warnings ?? []).map((warning) => (
                    <Badge key={warning} tone="warning">{warning}</Badge>
                  ))}
                  {r.priceIsFormula ? <Badge tone="warning">Price came from a formula — please check it</Badge> : null}
                  {r.modifierGroups && r.modifierGroups.length > 0 ? (
                    <Badge tone="info">Extra choices included: {r.modifierGroups.map((g) => g.name).join(", ")}</Badge>
                  ) : null}
                  {r.variantCandidates.length > 0 ? (
                    <label className="flex items-center gap-1 text-sm">
                      <input
                        disabled={rowDisabled}
                        type="checkbox"
                        className="h-5 w-5"
                        checked={r.acceptVariants}
                        onChange={(e) => void updateRow(r.id, { acceptVariants: e.target.checked }, r)}
                      />
                      Add the extra price columns as sizes ({r.variantCandidates.map((v) => v.columnName).join(", ")})
                    </label>
                  ) : null}
                  <Select
                    disabled={rowDisabled}
                    aria-label="What to do with this row"
                    className="max-w-56"
                    value={String(normalizeResolution(r.resolution))}
                    onChange={(e) => void updateRow(r.id, { resolution: Number(e.target.value) }, r)}
                  >
                    <option value="0">Decide for me</option>
                    <option value="1">Add as new item</option>
                    <option value="2" disabled={!r.matchedProductId}>
                      {r.matchedProductId ? "Update the item with this name" : "Update existing (none with this name)"}
                    </option>
                    <option value="3">Skip this row</option>
                  </Select>
                  <span className="ms-auto inline-flex items-center gap-1">
                    <button
                      type="button"
                      disabled={rowDisabled || bulkBusy || globalIndex <= 0}
                      onClick={() => moveRow(r.id, -1)}
                      aria-label={`Move ${r.productName || "row"} up`}
                      className="flex min-w-touch lg:min-w-10 items-center justify-center rounded-control border border-line text-ink transition hover:bg-brand-soft disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <ArrowUp className="h-5 w-5" aria-hidden />
                    </button>
                    <button
                      type="button"
                      disabled={rowDisabled || bulkBusy || globalIndex >= reviewRows.length - 1}
                      onClick={() => moveRow(r.id, 1)}
                      aria-label={`Move ${r.productName || "row"} down`}
                      className="flex min-w-touch lg:min-w-10 items-center justify-center rounded-control border border-line text-ink transition hover:bg-brand-soft disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <ArrowDown className="h-5 w-5" aria-hidden />
                    </button>
                    <button
                      type="button"
                      disabled={rowDisabled || bulkBusy}
                      onClick={() => void deleteRow(r)}
                      aria-label={`Delete ${r.productName || "row"} from this list`}
                      className="flex items-center gap-1 rounded-control px-2 text-sm font-bold text-danger transition hover:bg-danger/10 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Trash2 className="h-5 w-5" aria-hidden /> Delete
                    </button>
                  </span>
                </div>
              </li>
              );
            })}
          </ul>
          <Pager
            page={reviewPage}
            pageSize={REVIEW_PAGE_SIZE}
            totalCount={reviewRows.length}
            shownCount={reviewPageRows.length}
            noun="rows"
            onPage={setReviewPage}
          />
          <div className="mt-4">{targetMenuSelect}</div>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="lg" disabled={planBlocked || busy || bulkBusy} onClick={() => setConfirmOpen(true)}>
              Add these to my menu
            </Button>
            <Button
              variant="outline"
              disabled={planBlocked || busy || bulkBusy}
              onClick={() =>
                void (async () => {
                  if (busyRef.current || bulkBusy) return;
                  busyRef.current = true;
                  setBusy(true);
                  setErr(null);
                  try {
                    await catalogApi.discardImport(session.session.id);
                    rememberSession(null);
                    setImported(false);
                    setMsg("List thrown away. Nothing was added.");
                  } catch (e) {
                    // QA-09: never claim it was thrown away when it was not.
                    setErr(
                      `The list could not be thrown away, so it is still here and nothing was added. ${problemMessage(e)} Tap “Throw this list away” to try again.`,
                    );
                  } finally {
                    busyRef.current = false;
                    setBusy(false);
                  }
                })()
              }
            >
              {busy ? "Please wait…" : "Throw this list away"}
            </Button>
          </div>
        </SectionCard>
      )}
      <SectionCard ariaLabel={singleBranch ? "Download foods list (backup)" : "Save a copy of your menu"} className="mb-3">
        <h2 className="mb-1 text-base font-semibold">{singleBranch ? "Download foods list (backup)" : "Save a copy of your menu"}</h2>
        <p className="mb-3 text-sm text-muted">
          {singleBranch
            ? "Download your foods list as a file you can keep or open in Excel. It carries groups, foods, prices, sizes and extras. It is not a full backup — photos, kitchen notes, discounts, deals and which foods are on or off do not come back when the file is brought in again. (A file you make yourself can carry discount and deal columns — see the starter file.)"
            : "Download your menu as a file you can keep or open in Excel. It carries groups, foods, prices, sizes and extras. It is not a full backup — photos, kitchen notes, discounts, deals, branch prices and which foods are on or off do not come back when the file is brought in again. (A file you make yourself can carry discount and deal columns — see the starter file.)"}
        </p>
        <div className="flex flex-wrap items-end gap-2">
          {!singleBranch ? (
          <Field label="Which menu?" htmlFor="exportMenuPick">
            <Select
              id="exportMenuPick"
              value={exportMenuId}
              disabled={menus.isLoading || menus.isError}
              onChange={(e) => setExportMenuId(e.target.value)}
              className="max-w-64"
            >
              <option value="">Main menu</option>
              {(menus.data ?? [])
                .filter((m) => !m.isDefault && !isArchivedMenu(m.status))
                .map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
            </Select>
          </Field>
          ) : null}
          <ExportMenuButton
            backup={singleBranch}
            menuId={singleBranch ? null : exportMenuId || null}
            disabled={menus.isLoading || menus.isError}
            onDone={(message) => { setMsg(message); setErr(null); }}
            onError={(message) => setErr(message)}
          />
        </div>
        {menus.isLoading ? (
          <p className="mt-2 text-sm text-muted" role="status">Loading your menus…</p>
        ) : menus.isError ? (
          <p className="mt-2 text-sm font-medium text-warning" role="alert">
            {singleBranch ? "Your menus could not be loaded, so the foods list cannot be downloaded yet." : "Your menus could not be loaded, so a copy cannot be saved yet."}{" "}
            <button type="button" className="font-semibold underline" onClick={() => void menus.refetch()}>
              Try again
            </button>
          </p>
        ) : null}
      </SectionCard>
      <ConfirmDialog
        open={confirmOpen}
        title="Add these foods to your menu?"
        body={`${confirmSummary.total} rows: ${confirmSummary.addNew} to add as new, ${confirmSummary.update} to update, ${confirmSummary.skip} to skip, ${confirmSummary.decide} decided for you, in ${confirmSummary.groups} group${confirmSummary.groups === 1 ? "" : "s"}. ${
          confirmSummary.problems > 0
            ? `${confirmSummary.problems} row${confirmSummary.problems === 1 ? " still has" : "s still have"} a problem marked in red — adding will fail until you fix or skip those rows. `
            : ""
        }${publicationNote}`}
        confirmLabel="Yes, add them"
        busy={busy || bulkBusy}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => {
          if (!session || busyRef.current || planBlocked || bulkBusy) return;
          setConfirmOpen(false);
          void (async () => {
            busyRef.current = true;
            setBusy(true);
            setErr(null);
            try {
              const result = await catalogApi.confirmImport(session.session.id, targetMenuId || null, session.rows.map((r) => r.id));
              rememberSession(null);
              setImported(true);
              setImportResult({ result, publicationNote });
              // Counts + publication note only here: details and
              // warnings live once, in the result card above.
              setMsg(
                `Done. ${result.applied ?? 0} items added${result.skipped ? `, ${result.skipped} skipped` : ""}. ${publicationNote}`,
              );
              await queryClient.invalidateQueries({ queryKey: ["catalog"] });
              await queryClient.invalidateQueries({ queryKey: ["public", "menu"] });
            } catch (e) {
              setErr(problemMessage(e));
            } finally {
              busyRef.current = false;
              setBusy(false);
            }
          })();
        }}
      />
    </div>
  );
}
