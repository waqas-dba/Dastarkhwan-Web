import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { FileSpreadsheet, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/misc";
import { Field, PageHeader, ErrorState, SuccessNote, ConfirmDialog, problemMessage } from "@/components/shared";
import { money } from "@/lib/format";
import { catalogApi, type ImportSessionDetail } from "./api";
import { isArchivedMenu, normalizeResolution } from "./menuLogic";
import { PlanMenuNote, useMenuPlanBlocked } from "./PlanMenuNote";
import {
  guessImportMapping,
  mapImportRows,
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
 * warning instead of vanishing. A plain .csv can alternatively be sent to
 * the server's own staged upload (POST /catalog/import).
 */
const FIELDS: { key: ImportFieldKey; label: string }[] = [
  { key: "productName", label: "Food name" },
  { key: "price", label: "Price" },
  { key: "sectionName", label: "Group" },
  { key: "description", label: "Description" },
  // No Urdu mapping column (English-only, F-03). Stored Urdu values on
  // existing foods are preserved untouched by row edits below.
  { key: "imageUrl", label: "Picture web address" },
  { key: "prepNotes", label: "Kitchen note" },
];

const SESSION_KEY = "catalog-import-session";
const REVIEW_PAGE_SIZE = 100;
const MAX_IMPORT_SHEETS = 10;
const MAX_IMPORT_COLUMNS = 100;
const SERVER_CSV_MAX_BYTES = 1024 * 1024;

/** Client-generated starter file (FE-10) so owners see the expected shape. */
function downloadImportTemplate() {
  const csv = [
    "Group,Food name,Description,Price,Small,Large",
    "Burgers,Chicken Burger,Crispy chicken with cheese,450,350,550",
    "Drinks,Soft Drink,,120,,",
    "Biryani & Rice,Chicken Biryani,,380,,",
  ].join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "menu-import-template.csv";
  a.click();
  URL.revokeObjectURL(url);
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
  const [targetMenuId, setTargetMenuId] = useState<string>(searchParams.get("menuId") ?? "");
  const [headers, setHeaders] = useState<string[]>([]);
  const [sourceRows, setSourceRows] = useState<ImportSourceRow[]>([]);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [fileName, setFileName] = useState("");
  const [mapping, setMapping] = useState<ImportMapping>({
    productName: "",
    price: "",
    sectionName: "",
    description: "",
    nameUrdu: "",
    imageUrl: "",
    prepNotes: "",
  });
  const [session, setSession] = useState<ImportSessionDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [reviewPage, setReviewPage] = useState(1);
  const [rowBusy, setRowBusy] = useState<Record<string, boolean>>({});
  const busyRef = useRef(false);
  const [imported, setImported] = useState(false);
  const [rowDrafts, setRowDrafts] = useState<Record<string, { productName?: string; price?: string; sectionName?: string; description?: string }>>({});
  const resumeTried = useRef(false);

  // A staged list survives a refresh: pick it back up where it was left.
  useEffect(() => {
    if (resumeTried.current) return;
    resumeTried.current = true;
    const saved = sessionStorage.getItem(SESSION_KEY);
    if (!saved) return;
    catalogApi
      .getImportSession(saved)
      .then((s) => {
        const status = s.session.status;
        if (status === 0 || (typeof status === "string" && status.toLowerCase() === "staged")) {
          setSession(s);
          setMsg("Your earlier list is still here to check. Nothing is on your menu yet.");
        } else {
          sessionStorage.removeItem(SESSION_KEY);
        }
      })
      .catch(() => sessionStorage.removeItem(SESSION_KEY));
  }, []);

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
    if (s) sessionStorage.setItem(SESSION_KEY, s.session.id);
    else sessionStorage.removeItem(SESSION_KEY);
  };

  const onFile = async (file: File) => {
    if (planBlocked) return;
    setErr(null);
    rememberSession(null);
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
        setSheetNames(["Sheet1"]);
      } else {
        const XLSX = await import("xlsx");
        const buf = await file.arrayBuffer();
        // SEC-04: size was capped before parsing (10 MB above); sheetRows
        // caps rows materialised per sheet, and sheet/column caps below
        // stop a hostile workbook freezing the tab. Only the first
        // MAX_IMPORT_SHEETS sheets are read.
        const wb = XLSX.read(buf, { sheetRows: MAX_IMPORT_ROWS + 1 });
        if (wb.SheetNames.length === 0) throw new Error("The file has no sheets.");
        if (wb.SheetNames.length > MAX_IMPORT_SHEETS) {
          throw new Error(
            `That file has ${wb.SheetNames.length} sheets — please use a file with at most ${MAX_IMPORT_SHEETS} sheets, or split it into smaller lists.`,
          );
        }
        setSheetNames(wb.SheetNames);
        for (const sheetName of wb.SheetNames) {
          const sheet = wb.Sheets[sheetName];
          if (!sheet) continue;
          const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "", raw: true });
          const [head, ...body] = grid;
          if ((head ?? []).length > MAX_IMPORT_COLUMNS) {
            throw new Error(`That sheet has too many columns (over ${MAX_IMPORT_COLUMNS}). Please remove extra columns and try again.`);
          }
          const sheetHeaders = dedupeHeaders((head ?? []).map((h) => String(h ?? "")));
          // Columns are matched by header name across sheets, so a second
          // sheet with the same headings joins the same list.
          for (const h of sheetHeaders) if (!allHeaders.includes(h)) allHeaders.push(h);
          body.forEach((row, rowIdx) => {
            const cells: Record<string, string> = {};
            const formulaHeaders: string[] = [];
            sheetHeaders.forEach((h, colIdx) => {
              cells[h] = String(row[colIdx] ?? "");
              const cell = sheet[XLSX.utils.encode_cell({ r: rowIdx + 1, c: colIdx })] as
                | { f?: string }
                | undefined;
              if (cell?.f) formulaHeaders.push(h);
            });
            allRows.push({ sheetName, cells, formulaHeaders });
            if (allRows.length > MAX_IMPORT_ROWS) {
              throw new Error(`That file has more than ${MAX_IMPORT_ROWS.toLocaleString()} rows — please split it into smaller lists.`);
            }
          });
        }
      }
      if (allRows.length > MAX_IMPORT_ROWS) {
        setErr(`That file has more than ${MAX_IMPORT_ROWS.toLocaleString()} rows — please split it into smaller lists.`);
        return;
      }
      setHeaders(allHeaders);
      setSourceRows(allRows);
      setMapping({ ...guessImportMapping(allHeaders), nameUrdu: "" });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not read that file.");
    }
  };

  const mapped = useMemo(() => mapImportRows(headers, sourceRows, mapping), [headers, sourceRows, mapping]);

  const sendRows = async () => {
    if (busyRef.current || planBlocked) return;
    busyRef.current = true;
    setBusy(true);
    setErr(null);
    try {
      const s = await catalogApi.stageRows({
        sourceLabel: fileName || "client-import",
        rows: mapped.rows.map((r) => ({ ...r, nameUrdu: null })),
      });
      rememberSession(s);
      setMsg("Your list is ready to check below. Nothing is on your menu yet.");
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const sendCsvToServer = async (file: File) => {
    if (busyRef.current || planBlocked) return;
    if (file.size > SERVER_CSV_MAX_BYTES) {
      setErr("That CSV is too big to send (over 1 MB). Use “Choose your Excel or CSV file” above instead — it is read on your device.");
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setErr(null);
    try {
      const s = await catalogApi.stageCsvFile(file);
      rememberSession(s);
      setMsg("Your list is ready to check below. Nothing is on your menu yet.");
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const updateRow = async (
    rowId: string,
    patch: Partial<import("./api").ImportRowWrite>,
    current: ImportSessionDetail["rows"][number],
  ) => {
    if (!session || planBlocked || rowBusy[rowId]) return;
    setRowBusy((s) => ({ ...s, [rowId]: true }));
    try {
      const updated = await catalogApi.updateImportRow(session.session.id, rowId, {
        sectionName: current.sectionName ?? null,
        productName: current.productName,
        // Preserve any stored Urdu value exactly — never overwrite with empty.
        nameUrdu: current.nameUrdu ?? null,
        description: current.description ?? null,
        price: current.price ?? null,
        resolution: normalizeResolution(current.resolution),
        acceptVariants: current.acceptVariants,
        imageUrl: current.imageUrl ?? null,
        modifierGroups: current.modifierGroups ?? null,
        prepNotes: current.prepNotes ?? null,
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
  const reviewPageCount = Math.max(1, Math.ceil(reviewRows.length / REVIEW_PAGE_SIZE));
  const reviewPageRows = reviewRows.slice((reviewPage - 1) * REVIEW_PAGE_SIZE, reviewPage * REVIEW_PAGE_SIZE);

  const targetMenuSelect = (
    <Field label="Add these foods to which menu?" htmlFor="importTargetMenu">
      <Select id="importTargetMenu" disabled={planBlocked} value={targetMenuId} onChange={(e) => setTargetMenuId(e.target.value)} className="max-w-[300px]">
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
        title="Bring in your menu list"
        subtitle="Have your menu in Excel or a CSV file? Read it here, check it, and add it to your menu. The file stays on your phone/computer — only the list is sent."
      />
      <PlanMenuNote />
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

      {!session ? (
        <>
          <div className="mb-6 rounded-xl border border-line bg-surface p-5">
            <label htmlFor="importFile" className="mb-2 flex items-center gap-2 font-semibold">
              <FileSpreadsheet className="h-5 w-5 text-brand" aria-hidden /> Choose your Excel or CSV file
            </label>
            <input
              id="importFile"
              type="file"
              accept=".csv,.xlsx,.xls"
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
              sheets. The simple CSV option below accepts files up to 1 MB.
            </p>
            <Button variant="outline" className="mt-3" onClick={downloadImportTemplate}>
              Download a starter file (template)
            </Button>
          </div>

          {headers.length > 0 ? (
            <div className="mb-6 rounded-xl border border-line bg-surface p-5">
              <h2 className="mb-1 text-lg font-semibold">Which column is which?</h2>
              <p className="mb-4 text-sm text-muted">
                We guessed. Please check — the name and price columns are the important ones.
                {sheetNames.length > 1 ? ` Read ${sheetNames.length} sheets: ${sheetNames.join(", ")}.` : ""}
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                {FIELDS.map((f) => (
                  <Field key={f.key} label={f.label} htmlFor={`map-${f.key}`} optional={f.key !== "productName"}>
                    <Select
                      id={`map-${f.key}`}
                      disabled={planBlocked}
                      value={mapping[f.key]}
                      onChange={(e) => {
                        const value = e.target.value;
                        setMapping((m) => {
                          const next = { ...m, [f.key]: value };
                          // One column cannot be two things at once.
                          for (const other of FIELDS) {
                            if (other.key !== f.key && value && next[other.key] === value) next[other.key] = "";
                          }
                          return next;
                        });
                      }}
                    >
                      <option value="">Not in my file</option>
                      {headers.map((h) => (
                        <option key={h} value={h}>{h}</option>
                      ))}
                    </Select>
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
                  Columns that look like extras ({mapped.modifierColumns.join(", ")}) cannot be brought in from a
                  file — extras and choices need setting up on each food afterwards. They will not be added.
                </p>
              ) : null}
              {mapped.modifierGroupRowCount > 0 ? (
                <p className="mb-2 text-sm font-medium text-brand-deep" role="status">
                  Extras found in this file for {mapped.modifierGroupRowCount} food
                  {mapped.modifierGroupRowCount === 1 ? "" : "s"} — they will be added with those foods.
                </p>
              ) : null}
              {mapped.unreadableModifierRowCount > 0 ? (
                <p className="mb-2 text-sm font-medium text-warning" role="alert">
                  The extras in {mapped.unreadableModifierRowCount} row
                  {mapped.unreadableModifierRowCount === 1 ? "" : "s"} could not be read, so those extras will not
                  be added — set them up on each food afterwards.
                </p>
              ) : null}
              {mapped.modifierGroupRowCount === 0 ? (
                <p className="mb-2 text-sm text-muted">
                  Please note: extras and choices (like “Extra cheese +Rs 50”) are only brought in when the file
                  carries them in the Modifiers column of a menu copy saved from here — otherwise set them up on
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
              <p className="mb-3 text-sm text-muted">{mapped.rows.length} items found.</p>
              <div className="max-h-64 overflow-auto rounded-lg border border-line">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-brand-soft text-start">
                      <th className="p-2 text-start">Item</th>
                      <th className="p-2 text-start">Group</th>
                      <th className="p-2 text-start">Price</th>
                      <th className="p-2 text-start">Sizes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {mapped.rows.slice(0, 20).map((r, i) => (
                      <tr key={i} className="border-t border-line">
                        <td className="p-2">{r.productName ?? <span className="text-warning">No name</span>}</td>
                        <td className="p-2">{r.sectionName ?? "—"}</td>
                        <td className="p-2">
                          {r.price != null ? money(r.price) : "—"}
                          {r.priceIsFormula ? " (from a formula — please check)" : ""}
                        </td>
                        <td className="p-2">
                          {r.variantCandidates.length > 0
                            ? r.variantCandidates.map((v) => `${v.columnName} ${v.price != null ? money(v.price) : ""}`).join(", ")
                            : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-4">{targetMenuSelect}</div>
              <Button size="lg" className="mt-2" disabled={busy || planBlocked || mapped.rows.length === 0 || !mapping.productName} onClick={() => void sendRows()}>
                <Upload className="h-5 w-5" aria-hidden /> {busy ? "Please wait…" : "Send the list for checking"}
              </Button>
            </div>
          ) : null}

          <div className="rounded-xl border border-dashed border-strong/50 bg-surface p-5">
            <h2 className="mb-1 font-semibold">Simple CSV instead?</h2>
            <p className="mb-3 text-sm text-muted">
              If your file is a plain CSV up to 1 MB, you can also send the file itself and let the shop read it.
            </p>
            <input
              type="file"
              accept=".csv"
              disabled={planBlocked || busy}
              aria-label="Send a CSV file to be read for you"
              className="min-h-touch w-full"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void sendCsvToServer(f);
              }}
            />
          </div>
        </>
      ) : (
        <div className="rounded-xl border border-line bg-surface p-5">
          <h2 className="mb-1 text-lg font-semibold">Check your list</h2>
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
          <ul className="space-y-2">
            {reviewPageRows.map((r) => {
              const draft = rowDrafts[r.id] ?? {};
              const rowDisabled = planBlocked || !!rowBusy[r.id] || busy;
              const setDraft = (patch: Partial<typeof draft>) =>
                setRowDrafts((s) => ({ ...s, [r.id]: { ...s[r.id], ...patch } }));
              return (
              <li key={r.id} className="rounded-lg border border-line p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    disabled={rowDisabled}
                    aria-label="Food name"
                    value={draft.productName ?? r.productName}
                    className="max-w-[240px]"
                    onChange={(e) => setDraft({ productName: e.target.value })}
                    onBlur={(e) => {
                      if (e.target.value !== r.productName) void updateRow(r.id, { productName: e.target.value }, r);
                    }}
                  />
                  <Input
                    disabled={rowDisabled}
                    aria-label="Price"
                    type="number"
                    inputMode="decimal"
                    value={draft.price ?? (r.price == null ? "" : String(r.price))}
                    className="max-w-[130px]"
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
                  <Input
                    disabled={rowDisabled}
                    aria-label="Group"
                    placeholder="Group"
                    value={draft.sectionName ?? r.sectionName ?? ""}
                    className="max-w-[180px]"
                    onChange={(e) => setDraft({ sectionName: e.target.value })}
                    onBlur={(e) => {
                      const v = e.target.value.trim() || null;
                      if (v !== (r.sectionName ?? null)) void updateRow(r.id, { sectionName: v }, r);
                    }}
                  />
                  <Input
                    disabled={rowDisabled}
                    aria-label="Description"
                    placeholder="Description"
                    value={draft.description ?? r.description ?? ""}
                    className="max-w-[240px]"
                    onChange={(e) => setDraft({ description: e.target.value })}
                    onBlur={(e) => {
                      const v = e.target.value.trim() || null;
                      if (v !== (r.description ?? null)) void updateRow(r.id, { description: v }, r);
                    }}
                  />
                  {r.error ? <Badge tone="danger">{r.error}</Badge> : <Badge tone="success">Ready</Badge>}
                  {(r.warnings ?? []).map((warning) => (
                    <Badge key={warning} tone="warning">{warning}</Badge>
                  ))}
                  {r.priceIsFormula ? <Badge tone="warning">Price came from a formula — please check it</Badge> : null}
                  {r.modifierGroups && r.modifierGroups.length > 0 ? (
                    <Badge tone="info">Extras included: {r.modifierGroups.map((g) => g.name).join(", ")}</Badge>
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
                    className="max-w-[220px]"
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
                </div>
              </li>
              );
            })}
          </ul>
          {reviewPageCount > 1 ? (
            <div className="mt-3 flex items-center justify-between">
              <Button variant="outline" disabled={reviewPage <= 1} onClick={() => setReviewPage((pg) => pg - 1)}>
                Previous
              </Button>
              <span className="text-sm text-muted">
                Page {reviewPage} of {reviewPageCount} ({REVIEW_PAGE_SIZE} rows a page)
              </span>
              <Button
                variant="outline"
                disabled={reviewPage >= reviewPageCount}
                onClick={() => setReviewPage((pg) => pg + 1)}
              >
                Next
              </Button>
            </div>
          ) : null}
          <div className="mt-4">{targetMenuSelect}</div>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="lg" disabled={planBlocked || busy} onClick={() => setConfirmOpen(true)}>
              Add these to my menu
            </Button>
            <Button
              variant="outline"
              disabled={planBlocked || busy}
              onClick={() =>
                void (async () => {
                  if (busyRef.current) return;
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
        </div>
      )}
      <ConfirmDialog
        open={confirmOpen}
        title="Add these foods to your menu?"
        body={`${confirmSummary.total} rows: ${confirmSummary.addNew} to add as new, ${confirmSummary.update} to update, ${confirmSummary.skip} to skip, ${confirmSummary.decide} decided for you, in ${confirmSummary.groups} group${confirmSummary.groups === 1 ? "" : "s"}. ${
          confirmSummary.problems > 0
            ? `${confirmSummary.problems} row${confirmSummary.problems === 1 ? " still has" : "s still have"} a problem marked in red — adding will fail until you fix or skip those rows. `
            : ""
        }${publicationNote}`}
        confirmLabel="Yes, add them"
        busy={busy}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => {
          if (!session || busyRef.current || planBlocked) return;
          setConfirmOpen(false);
          void (async () => {
            busyRef.current = true;
            setBusy(true);
            setErr(null);
            try {
              const result = await catalogApi.confirmImport(session.session.id, targetMenuId || null);
              rememberSession(null);
              setImported(true);
              const details = (result.details ?? []).filter(Boolean);
              let note = `Done. ${result.applied ?? 0} items added${result.skipped ? `, ${result.skipped} skipped` : ""}.`;
              if (details.length > 0) note += ` ${details.join("; ")}.`;
              for (const warning of result.warnings ?? []) note += ` Please check: ${warning}`;
              note += ` ${publicationNote}`;
              setMsg(note);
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
