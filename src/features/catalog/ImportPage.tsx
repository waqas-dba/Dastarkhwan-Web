import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { FileSpreadsheet, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/misc";
import { Field, PageHeader, ErrorState, SuccessNote, ConfirmDialog, problemMessage } from "@/components/shared";
import { pkr } from "@/lib/format";
import { catalogApi, type ImportSessionDetail } from "./api";
import { isArchivedMenu } from "./menuLogic";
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
  { key: "nameUrdu", label: "Name in Urdu" },
  { key: "imageUrl", label: "Picture web address" },
  { key: "prepNotes", label: "Kitchen note" },
];

const SESSION_KEY = "catalog-import-session";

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

  const rememberSession = (s: ImportSessionDetail | null) => {
    setSession(s);
    if (s) sessionStorage.setItem(SESSION_KEY, s.session.id);
    else sessionStorage.removeItem(SESSION_KEY);
  };

  const onFile = async (file: File) => {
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
        const parsed = Papa.parse<string[]>(text, { skipEmptyLines: true });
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
        const wb = XLSX.read(buf);
        if (wb.SheetNames.length === 0) throw new Error("The file has no sheets.");
        setSheetNames(wb.SheetNames);
        for (const sheetName of wb.SheetNames) {
          const sheet = wb.Sheets[sheetName];
          if (!sheet) continue;
          const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "", raw: true });
          const [head, ...body] = grid;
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
          });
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

  const mapped = useMemo(() => mapImportRows(headers, sourceRows, mapping), [headers, sourceRows, mapping]);

  const sendRows = async () => {
    setBusy(true);
    setErr(null);
    try {
      const s = await catalogApi.stageRows({ sourceLabel: fileName || "client-import", rows: mapped.rows as unknown as Record<string, unknown>[] });
      rememberSession(s);
      setMsg("Your list is ready to check below. Nothing is on your menu yet.");
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const sendCsvToServer = async (file: File) => {
    if (file.size > 1024 * 1024) {
      setErr("That CSV is too big to send (over 1 MB). Use “Choose your Excel or CSV file” above instead — it is read on your device.");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const s = await catalogApi.stageCsvFile(file);
      rememberSession(s);
      setMsg("Your list is ready to check below. Nothing is on your menu yet.");
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const updateRow = async (rowId: string, patch: Record<string, unknown>, current: ImportSessionDetail["rows"][number]) => {
    if (!session) return;
    try {
      const updated = await catalogApi.updateImportRow(session.session.id, rowId, {
        sectionName: current.sectionName ?? null,
        productName: current.productName,
        nameUrdu: current.nameUrdu ?? null,
        description: current.description ?? null,
        price: current.price ?? null,
        resolution: typeof current.resolution === "number" ? current.resolution : 0,
        acceptVariants: current.acceptVariants,
        imageUrl: current.imageUrl ?? null,
        // Preserve any staged extras exactly as they are — an edit here
        // must never wipe them.
        modifierGroups: current.modifierGroups ?? null,
        prepNotes: current.prepNotes ?? null,
        ...patch,
      });
      setSession((s) => (s ? { ...s, rows: s.rows.map((r) => (r.id === rowId ? updated : r)) } : s));
    } catch (e) {
      setErr(problemMessage(e));
    }
  };

  const targetMenuSelect = (
    <Field label="Add these foods to which menu?" htmlFor="importTargetMenu">
      <Select id="importTargetMenu" value={targetMenuId} onChange={(e) => setTargetMenuId(e.target.value)} className="max-w-[300px]">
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
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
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
                          {r.price != null ? pkr(r.price) : "—"}
                          {r.priceIsFormula ? " (from a formula — please check)" : ""}
                        </td>
                        <td className="p-2">
                          {r.variantCandidates.length > 0
                            ? r.variantCandidates.map((v) => `${v.columnName} ${v.price != null ? pkr(v.price) : ""}`).join(", ")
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
            <p className="mb-3 text-sm text-muted">If your file is a plain CSV, you can also send the file itself and let the shop read it.</p>
            <input
              type="file"
              accept=".csv"
              aria-label="Send a CSV file to be read for you"
              className="min-h-touch"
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
            {session.session.rowCount} items from {session.session.fileName}. Rows with a problem are marked — fix them or skip them. Adding puts items into a draft menu; you still choose when it goes live.
          </p>
          <ul className="space-y-2">
            {session.rows.map((r) => (
              <li key={r.id} className="rounded-lg border border-line p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    disabled={planBlocked}
                    aria-label="Food name"
                    defaultValue={r.productName}
                    className="max-w-[240px]"
                    onBlur={(e) => {
                      if (e.target.value !== r.productName) void updateRow(r.id, { productName: e.target.value }, r);
                    }}
                  />
                  <Input
                    disabled={planBlocked}
                    aria-label="Price"
                    type="number"
                    inputMode="decimal"
                    defaultValue={r.price ?? ""}
                    className="max-w-[130px]"
                    onBlur={(e) => {
                      const v = e.target.value === "" ? null : Number(e.target.value);
                      if (v !== null && (!Number.isFinite(v) || v < 0 || Math.round(v * 100) !== v * 100)) {
                        setErr(`The price for ${r.productName || "that row"} must be a number like 450 or 450.50.`);
                        e.target.value = r.price == null ? "" : String(r.price);
                        return;
                      }
                      if (v !== r.price) void updateRow(r.id, { price: v }, r);
                    }}
                  />
                  <span className="text-sm text-muted">{r.sectionName ?? ""}</span>
                  {r.error ? <Badge tone="danger">{r.error}</Badge> : <Badge tone="success">Ready</Badge>}
                  {r.priceIsFormula ? <Badge tone="warning">Price came from a formula — please check it</Badge> : null}
                  {r.modifierGroups && r.modifierGroups.length > 0 ? (
                    <Badge tone="info">Extras included: {r.modifierGroups.map((g) => g.name).join(", ")}</Badge>
                  ) : null}
                  {r.variantCandidates.length > 0 ? (
                    <label className="flex items-center gap-1 text-sm">
                      <input
                        disabled={planBlocked}
                        type="checkbox"
                        className="h-5 w-5"
                        checked={r.acceptVariants}
                        onChange={(e) => void updateRow(r.id, { acceptVariants: e.target.checked }, r)}
                      />
                      Add the extra price columns as sizes ({r.variantCandidates.map((v) => v.columnName).join(", ")})
                    </label>
                  ) : null}
                  <Select
                    disabled={planBlocked}
                    aria-label="What to do with this row"
                    className="max-w-[220px]"
                    value={String(typeof r.resolution === "number" ? r.resolution : 0)}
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
            ))}
          </ul>
          <div className="mt-4">{targetMenuSelect}</div>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="lg" disabled={planBlocked} onClick={() => setConfirmOpen(true)}>
              Add these to my menu
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                void (async () => {
                  await catalogApi.discardImport(session.session.id).catch(() => undefined);
                  rememberSession(null);
                  setMsg("List thrown away. Nothing was added.");
                })()
              }
            >
              Throw this list away
            </Button>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={confirmOpen}
        title="Add these foods to your menu?"
        body={
          session && session.rows.some((r) => r.error && r.resolution !== 3 && r.resolution !== "Skip")
            ? "Some rows still have a problem marked in red. Adding will fail until you fix or skip those rows. Foods that do add go to a draft — customers will not see them until you put that menu live."
            : "They will be added to a draft of the chosen menu. Customers will not see them until you put that menu live."
        }
        confirmLabel="Yes, add them"
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => {
          setConfirmOpen(false);
          if (!session) return;
          void (async () => {
            try {
              const result = (await catalogApi.confirmImport(session.session.id, targetMenuId || null)) as { applied?: number; skipped?: number };
              rememberSession(null);
              setMsg(`Done. ${result.applied ?? 0} items added${result.skipped ? `, ${result.skipped} skipped` : ""}. Now open your menu and put it live when you are ready.`);
              await queryClient.invalidateQueries({ queryKey: ["catalog"] });
            } catch (e) {
              setErr(problemMessage(e));
            }
          })();
        }}
      />
    </div>
  );
}
