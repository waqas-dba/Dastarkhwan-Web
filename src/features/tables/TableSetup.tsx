import { useMemo, useState } from "react";
import {
  Armchair, Check, Download, EllipsisVertical, Pause, Pencil, Play, Plus,
  Printer, QrCode, ScanLine, Search, ShieldAlert, UtensilsCrossed,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/misc";
import { ConfirmDialog, ErrorState, Field, SuccessNote, problemMessage, SectionCard } from "@/components/shared";
import { tablesApi, type BranchSectionDto, type BranchTableDto, type TableQrIssued } from "./api";
import { missingTableNames } from "./model";
import { qrSvgPath } from "./qr";

export interface IssuedCard { table: BranchTableDto; issued: TableQrIssued }

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Print sheet, one card per table. Every card is the SAME code already
 *  on the table (print-same never rotates), so reprinting is safe.
 *  Pass a pre-opened window when cards were fetched async. */
export function printQrCards(cards: IssuedCard[], storeName: string, existing?: Window | null): boolean {
  const win = existing ?? window.open("", "_blank", "width=800,height=900");
  if (!win) return false;
  const cardHtml = cards.map(({ table, issued }) => {
    const qr = qrSvgPath(issued.url);
    return `<section class="card"><p class="store">${escapeHtml(storeName)}</p><h1>${escapeHtml(table.name)}</h1><svg viewBox="${qr.viewBox}" role="img" aria-label="QR code for ${escapeHtml(table.name)}"><rect width="100%" height="100%" fill="#fff"/><path d="${qr.path}" fill="#000"/></svg><p class="scan">Scan to order</p><p class="url">${escapeHtml(table.name)}${issued.qrVersion ? ` · QR v${issued.qrVersion}` : ""} · same code every reprint</p></section>`;
  }).join("");
  win.document.write(`<!doctype html><html><head><title>Table QR codes</title><style>body{font-family:system-ui,sans-serif;margin:16px;color:#111}.sheet{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:16px}.card{border:2px solid #111;border-radius:16px;padding:20px;text-align:center;page-break-inside:avoid}.store{font-size:18px;font-weight:600;margin:0}h1{font-size:40px;margin:8px 0}svg{width:200px;height:200px}.scan{font-size:17px;font-weight:600;margin:10px 0 4px}.url{font-size:11px;color:#444;word-break:break-all;margin:0}</style></head><body><div class="sheet">${cardHtml}</div><script>window.onload=function(){window.print()}</script></body></html>`);
  win.document.close();
  return true;
}

/** Legacy card: printed before reprintable codes. It keeps working;
 *  the same code cannot be reprinted (raw token was never stored). */
export function isLegacyQr(table: BranchTableDto): boolean {
  return !!table.hasActiveQr && table.qrVersion == null;
}

export type TableStatusFilter = "all" | "ready" | "paused" | "no-qr" | "old-card" | "off";

export function tableMatchesStatus(table: BranchTableDto, status: TableStatusFilter): boolean {
  switch (status) {
    case "ready": return table.isActive && !!table.hasActiveQr && !table.orderingPaused;
    case "paused": return !!table.orderingPaused;
    case "no-qr": return table.isActive && !table.hasActiveQr;
    case "old-card": return isLegacyQr(table);
    case "off": return !table.isActive;
    default: return true;
  }
}

function QrThumb({ card }: { card?: IssuedCard }) {
  if (!card)
    return (
      <span className="grid h-12 w-12 shrink-0 place-items-center rounded-control bg-brand-soft text-brand" aria-hidden>
        <QrCode className="h-6 w-6" />
      </span>
    );
  const qr = qrSvgPath(card.issued.url);
  return (
    <svg viewBox={qr.viewBox} className="h-12 w-12 shrink-0 rounded-control border border-line bg-white p-0.5" role="img" aria-label={`QR code for ${card.table.name}`}>
      <rect width="100%" height="100%" fill="#fff" /><path d={qr.path} fill="#000" />
    </svg>
  );
}

/**
 * Tables & QR setup (owner prototype 2027-01-02): Add tables → Print
 * QR → Put on tables. Print same QR any time — reprinting never
 * changes the code. Pause is the short break (same QR on resume).
 * Only the owner (store.manage) sees Advanced Change QR / Stop QR; a
 * branch manager adds, edits, prints same and pauses in assigned
 * branches only (branch scope is the caller's picker).
 * Waiter/cashier/kitchen never reach this screen (nav + tab
 * requirement); readOnly renders list-only.
 */
export function TableSetup({
  branchId, branchName, storeName, sections, tables, onChanged,
  readOnly = false, isOwner = false,
}: {
  branchId: string;
  branchName?: string;
  storeName: string;
  sections: BranchSectionDto[];
  tables: BranchTableDto[];
  onChanged: () => Promise<void>;
  readOnly?: boolean;
  /** Whole-business store.manage: owner-only Advanced QR actions. */
  isOwner?: boolean;
}) {
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cards, setCards] = useState<Record<string, IssuedCard>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [areaFilter, setAreaFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<TableStatusFilter>("all");
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [howMany, setHowMany] = useState("4");
  const [bulkSection, setBulkSection] = useState("");
  const [bulkSeats, setBulkSeats] = useState("4");
  const [areaName, setAreaName] = useState("");
  const [renaming, setRenaming] = useState<BranchSectionDto | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [editing, setEditing] = useState<BranchTableDto | null>(null);
  const [editName, setEditName] = useState("");
  const [editSection, setEditSection] = useState("");
  const [editSeats, setEditSeats] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [dialogErr, setDialogErr] = useState<string | null>(null);
  const [confirmTurnOff, setConfirmTurnOff] = useState<BranchTableDto | null>(null);
  const [printAllOpen, setPrintAllOpen] = useState(false);
  const [printScope, setPrintScope] = useState<"all" | "damaged">("all");
  const [printPicked, setPrintPicked] = useState<Record<string, boolean>>({});
  const [printNotes, setPrintNotes] = useState<string[]>([]);
  const [advancedAction, setAdvancedAction] = useState<"change" | "stop" | null>(null);
  const [understood, setUnderstood] = useState(false);

  const sortedSections = useMemo(
    () => [...sections].sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name)),
    [sections],
  );
  const sortedTables = useMemo(
    () => [...tables].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
    [tables],
  );
  const visibleTables = sortedTables.filter((t) => {
    if (areaFilter && t.sectionId !== areaFilter) return false;
    if (!tableMatchesStatus(t, statusFilter)) return false;
    const q = search.trim().toLowerCase();
    return !q || t.name.toLowerCase().includes(q) || (t.sectionName ?? "").toLowerCase().includes(q);
  });
  const selected = sortedTables.find((t) => t.id === selectedId) ?? visibleTables[0] ?? sortedTables[0] ?? null;
  const readyCount = sortedTables.filter((t) => t.hasActiveQr).length;
  const pausedCount = sortedTables.filter((t) => t.orderingPaused).length;
  const selectedCard = selected ? cards[selected.id] : undefined;

  const run = async (fn: () => Promise<string>) => {
    setErr(null); setMsg(null); setBusy(true);
    try { setMsg(await fn()); await onChanged(); }
    catch (e) { setErr(e instanceof Error && !(e as { code?: unknown }).code ? e.message : problemMessage(e)); }
    finally { setBusy(false); }
  };
  const seatsOrNull = (value: string): number | null => {
    const n = Number(value);
    return value.trim() && Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
  };
  const seatsError = (value: string): string | null => {
    if (!value.trim()) return null;
    const n = Number(value);
    return Number.isInteger(n) && n >= 1 && n <= 100 ? null : "Seats must be a whole number from 1 to 100, or leave it empty.";
  };
  const fetchCard = async (table: BranchTableDto): Promise<IssuedCard> => {
    const issued = await tablesApi.printSameTableQr(branchId, table.id);
    if (!issued.url) throw new Error("The QR code could not be read. Please try again.");
    const card = { table, issued };
    setCards((prev) => ({ ...prev, [table.id]: card }));
    return card;
  };
  const printSame = (table: BranchTableDto) => {
    setSelectedId(table.id);
    if (isLegacyQr(table)) {
      setErr(null);
      setMsg(`${table.name} has an old printed card. It still works, but the same code cannot be reprinted. ` +
        (isOwner ? "Use Change QR once under Advanced to make a reprintable card."
                 : "Ask the owner to use Change QR once — then it can be reprinted any time."));
      return;
    }
    const win = window.open("", "_blank", "width=800,height=900");
    void run(async () => {
      try {
        const card = await fetchCard(table);
        if (!printQrCards([card], storeName, win)) {
          win?.close();
          return `Same QR for ${table.name} is ready in the Print card below. Your browser stopped the print window — allow pop-ups, then press Print same QR again. The code does not change.`;
        }
        return table.hasActiveQr
          ? `Same QR for ${table.name} sent to print. The card already on the table keeps working.`
          : `QR for ${table.name} is ready. Print it and put it on the table — you can reprint the same code any time.`;
      } catch (e) { win?.close(); throw e; }
    });
  };
  const downloadSame = (table: BranchTableDto) => {
    setSelectedId(table.id);
    void run(async () => {
      await tablesApi.downloadSameTableQrPng(branchId, table);
      return `Same QR picture for ${table.name} downloaded. The printed card keeps working — downloading never changes the code.`;
    });
  };
  const togglePause = (table: BranchTableDto) =>
    run(async () => {
      if (table.orderingPaused) {
        await tablesApi.resumeTableOrdering(branchId, table.id);
        return `${table.name} can take orders again — same QR card.`;
      }
      await tablesApi.pauseTableOrdering(branchId, table.id);
      return `Ordering paused at ${table.name}. Guests see the menu and “Ordering paused, ask waiter”. The bill and orders stay safe; Resume uses the same QR.`;
    });
  const addTables = () => {
    const wanted = Math.floor(Number(howMany));
    if (!Number.isFinite(wanted) || wanted < 1 || wanted > 200) {
      setDialogErr("Please write how many tables you have in total, for example 10."); return;
    }
    const seatProblem = seatsError(bulkSeats);
    if (seatProblem) { setDialogErr(seatProblem); return; }
    setDialogErr(null);
    void run(async () => {
      const names = missingTableNames(tables, wanted);
      if (names.length === 0) return `You already have Table 1 to Table ${wanted}. Nothing was added.`;
      const created: BranchTableDto[] = [];
      try {
        for (const name of names)
          created.push(await tablesApi.createTable(branchId, {
            name, sectionId: bulkSection || null, capacity: seatsOrNull(bulkSeats), notes: null,
          }));
      } catch (e) {
        await onChanged();
        throw new Error(created.length > 0
          ? `${created.length} of ${names.length} tables were added before it stopped: ${problemMessage(e)} Press Add tables again to add the rest — tables you already have are not made twice.`
          : problemMessage(e));
      }
      setAddOpen(false);
      if (created[0]) setSelectedId(created[0].id);
      setPrintScope("damaged");
      setPrintPicked(Object.fromEntries(created.map((t) => [t.id, true])));
      setPrintNotes([]);
      setPrintAllOpen(true);
      return names.length === 1 ? `${names[0]} added.` : `${names.length} tables added: ${names[0]} to ${names[names.length - 1]}.`;
    });
  };
  const printPickedTables = () => {
    const picked = sortedTables.filter((t) => (printScope === "all" ? t.isActive : printPicked[t.id]));
    if (picked.length === 0) { setPrintNotes(["Pick at least one table card to print."]); return; }
    const win = window.open("", "_blank", "width=800,height=900");
    setBusy(true); setErr(null);
    void (async () => {
      const ready: IssuedCard[] = []; const notes: string[] = [];
      for (const table of picked) {
        if (isLegacyQr(table)) {
          notes.push(`${table.name}: old card still works, but the same code cannot be reprinted. Owner: Change QR once.`);
          continue;
        }
        try { ready.push(await fetchCard(table)); }
        catch (e) { notes.push(`${table.name}: ${problemMessage(e)}`); }
      }
      setBusy(false); setPrintNotes(notes);
      if (ready.length > 0 && printQrCards(ready, storeName, win)) {
        setMsg(`${ready.length} QR ${ready.length === 1 ? "card" : "cards"} sent to print — same codes, old cards keep working. Test-scan one card before putting them out.`);
        if (notes.length === 0) setPrintAllOpen(false);
      } else {
        win?.close();
        if (ready.length > 0)
          setPrintNotes([...notes, "Your browser stopped the print window. Allow pop-ups for this site, then press Print again — the codes do not change."]);
      }
      await onChanged();
    })();
  };
  const moveSection = async (idx: number, delta: -1 | 1): Promise<string> => {
    const next = [...sortedSections];
    const [moved] = next.splice(idx, 1);
    next.splice(idx + delta, 0, moved!);
    for (let i = 0; i < next.length; i++)
      if (next[i]!.displayOrder !== i)
        await tablesApi.updateSection(branchId, next[i]!.id, { name: next[i]!.name, displayOrder: i });
    return "Area order saved.";
  };
  const statusChips = (t: BranchTableDto) => (
    <span className="flex flex-wrap gap-1">
      {!t.isActive ? <Badge tone="neutral">Off</Badge>
        : t.orderingPaused ? <Badge tone="warning">Paused</Badge>
        : t.hasActiveQr ? <Badge tone="success">QR ready</Badge>
        : <Badge tone="warning">No QR yet</Badge>}
      {isLegacyQr(t) ? <Badge tone="neutral">Old card works</Badge> : null}
      {t.qrVersion ? <Badge tone="neutral">QR v{t.qrVersion}</Badge> : null}
    </span>
  );

  return (
    <SectionCard ariaLabel="Tables and QR codes" variant="stat" className="mt-2 mb-0">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="min-w-0 flex-1 text-base font-semibold text-ink">
          Your tables
          <span className="ms-2 text-sm font-normal text-muted">
            {sortedTables.length === 0
              ? "Print once · reprint same QR any time"
              : `${sortedTables.length} tables · ${readyCount} QR ready${pausedCount ? ` · ${pausedCount} paused` : ""}`}
          </span>
        </h2>
        {!readOnly ? (
          <>
            <Button size="sm" variant="outline" disabled={busy || sortedTables.length === 0}
              onClick={() => { setPrintNotes([]); setPrintAllOpen(true); }}>
              <Printer className="h-4 w-4" aria-hidden /> Print all QR cards
            </Button>
            <Button size="sm" disabled={busy} onClick={() => { setDialogErr(null); setAddOpen(true); }}>
              <Plus className="h-4 w-4" aria-hidden /> Add tables
            </Button>
          </>
        ) : null}
      </div>
      {!readOnly ? (
        <ol className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted" aria-label="Table QR setup steps">
          <li><strong className="text-ink">1</strong> Add tables</li><li aria-hidden>→</li>
          <li><strong className="text-ink">2</strong> Print QR</li><li aria-hidden>→</li>
          <li><strong className="text-ink">3</strong> Put on tables</li>
          <li className="ms-auto">Rename or move a table: QR still works.</li>
        </ol>
      ) : <p className="mt-1 text-sm text-muted">Your tables and areas. They cannot be changed here.</p>}
      {msg ? <div className="mt-3"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mt-3"><ErrorState message={err} /></div> : null}

      {sortedTables.length > 0 ? (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div className="min-w-44 flex-1">
            <Field label="Search tables" htmlFor="tableSearch">
              <span className="relative block">
                <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
                <Input id="tableSearch" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Table name or area" className="ps-9" />
              </span>
            </Field>
          </div>
          <div className="w-40 max-w-full">
            <Field label="Area" htmlFor="tableAreaFilter">
              <Select id="tableAreaFilter" value={areaFilter} onChange={(e) => setAreaFilter(e.target.value)}>
                <option value="">All areas</option>
                {sortedSections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </Field>
          </div>
          <div className="w-40 max-w-full">
            <Field label="Status" htmlFor="tableStatusFilter">
              <Select id="tableStatusFilter" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as TableStatusFilter)}>
                <option value="all">All tables</option>
                <option value="ready">QR ready</option>
                <option value="paused">Paused</option>
                <option value="no-qr">No QR yet</option>
                <option value="old-card">Old card</option>
                <option value="off">Off</option>
              </Select>
            </Field>
          </div>
        </div>
      ) : null}

      {sortedTables.length === 0 ? (
        <p className="mt-4 text-sm text-muted">
          {readOnly ? "No tables yet." : "No tables yet. Press Add tables — for example 10 — then print one QR card for each table."}
        </p>
      ) : visibleTables.length === 0 ? (
        <p className="mt-4 text-sm text-muted">No tables match. Clear the search or pick another area/status.</p>
      ) : (
        <ul className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {visibleTables.map((t) => (
            <li key={t.id} className={`rounded-card border bg-surface p-3 ${selected?.id === t.id ? "border-brand" : "border-line"}`}>
              <div className="flex items-start gap-2.5">
                <QrThumb card={cards[t.id]} />
                <button type="button" className="min-w-0 flex-1 text-start" aria-pressed={selected?.id === t.id}
                  onClick={() => setSelectedId(t.id)}>
                  <span className="block truncate font-semibold text-ink">{t.name}</span>
                  <span className="block truncate text-sm text-muted">
                    {[t.sectionName, t.capacity ? `${t.capacity} seats` : null].filter(Boolean).join(" · ") || "No area"}
                  </span>
                  <span className="mt-1 block">{statusChips(t)}</span>
                </button>
                {!readOnly ? (
                  <span className="relative shrink-0">
                    <Button size="icon" variant="ghost" aria-label={`More for ${t.name}`} aria-haspopup="menu"
                      aria-expanded={menuFor === t.id} disabled={busy}
                      onClick={() => setMenuFor(menuFor === t.id ? null : t.id)}>
                      <EllipsisVertical className="h-5 w-5" aria-hidden />
                    </Button>
                    {menuFor === t.id ? (
                      <span role="menu" tabIndex={-1} aria-label={`More for ${t.name}`}
                        className="absolute end-0 top-full z-30 mt-1 block w-56 rounded-card border border-line bg-surface p-1 shadow-float"
                        onKeyDown={(e) => { if (e.key === "Escape") setMenuFor(null); }}>
                        <button type="button" role="menuitem"
                          className="flex min-h-touch w-full items-center gap-2 rounded-control px-2.5 text-start text-body text-ink hover:bg-brand-soft lg:min-h-button"
                          onClick={() => {
                            setMenuFor(null); setEditing(t); setEditName(t.name);
                            setEditSection(t.sectionId ?? ""); setEditSeats(t.capacity ? String(t.capacity) : "");
                            setEditNotes(t.notes ?? ""); setDialogErr(null);
                          }}>
                          <Pencil className="h-4 w-4" aria-hidden /> Rename / move table
                        </button>
                        <button type="button" role="menuitem" disabled={!t.isActive}
                          className="flex min-h-touch w-full items-center gap-2 rounded-control px-2.5 text-start text-body text-ink hover:bg-brand-soft disabled:opacity-50 lg:min-h-button"
                          onClick={() => { setMenuFor(null); downloadSame(t); }}>
                          <Download className="h-4 w-4" aria-hidden /> Download same QR
                        </button>
                        <button type="button" role="menuitem"
                          className="flex min-h-touch w-full items-center gap-2 rounded-control px-2.5 text-start text-body text-ink hover:bg-brand-soft lg:min-h-button"
                          onClick={() => {
                            setMenuFor(null);
                            if (t.isActive) setConfirmTurnOff(t);
                            else void run(async () => { await tablesApi.toggleTable(branchId, t.id, true); return `${t.name} turned on.`; });
                          }}>
                          <Armchair className="h-4 w-4" aria-hidden /> {t.isActive ? "Turn table off" : "Turn table on"}
                        </button>
                      </span>
                    ) : null}
                  </span>
                ) : null}
              </div>
              {isLegacyQr(t) ? (
                <p className="mt-2 text-sm text-muted">
                  Old printed card — it still works. The same code cannot be reprinted;{" "}
                  {isOwner ? "use Change QR once under Advanced for a reprintable card."
                           : "the owner can use Change QR once for a reprintable card."}
                </p>
              ) : null}
              {t.failedQrAttemptCount ? (
                <p className="mt-1 text-xs text-muted">
                  {t.failedQrAttemptCount} failed QR {t.failedQrAttemptCount === 1 ? "try" : "tries"} — a quiet staff signal; ordering is not blocked.
                </p>
              ) : null}
              {!readOnly ? (
                <div className="mt-2.5 grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">
                  <Button size="sm" variant="outline" className="w-full" disabled={busy || !t.isActive} onClick={() => printSame(t)}>
                    <Printer className="h-4 w-4" aria-hidden /> {t.hasActiveQr ? "Print same QR" : "Print QR"}
                  </Button>
                  <Button size="sm" variant={t.orderingPaused ? "primary" : "outline"} className="w-full"
                    disabled={busy || !t.isActive} onClick={() => void togglePause(t)}>
                    {t.orderingPaused ? <Play className="h-4 w-4" aria-hidden /> : <Pause className="h-4 w-4" aria-hidden />}
                    {t.orderingPaused ? "Resume" : "Pause"}
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {selected ? (
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <section aria-label="Guest sees" className="flex h-full flex-col rounded-card border border-line bg-surface p-3">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-ink">
              <ScanLine className="h-4 w-4 text-brand" aria-hidden /> Guest sees
            </h3>
            <div className="mt-2 flex-1 rounded-control bg-brand-soft/60 p-3 text-center">
              <p className="text-sm font-semibold text-ink">{storeName}</p>
              <p className="mt-0.5 flex items-center justify-center gap-1.5 font-semibold text-ink">
                <UtensilsCrossed className="h-4 w-4" aria-hidden />
                {selected.name}{branchName ? ` · ${branchName}` : ""}
              </p>
              <p className="mt-1 text-sm text-muted">
                {!selected.isActive ? "This table is off. Please ask our staff for help."
                  : selected.orderingPaused ? "Ordering paused, ask waiter. The menu still shows and the food list is saved."
                  : selected.hasActiveQr ? "Scan opens this table menu. See menu and order — no app, no sign-up."
                  : "No QR card yet. Print the QR and put it on this table."}
              </p>
            </div>
            <p className="mt-2 text-xs text-muted">Preview only. The guest phone shows this after scanning {selected.name}.</p>
          </section>
          <section aria-label="Print card" className="flex h-full flex-col rounded-card border border-line bg-surface p-3">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-ink">
              <Printer className="h-4 w-4 text-brand" aria-hidden /> Print card
            </h3>
            <div className="mt-2 flex flex-1 items-center gap-3 rounded-control border border-line p-3">
              <QrThumb card={selectedCard} />
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-ink">{storeName}</p>
                <p className="truncate font-semibold text-ink">{selected.name}</p>
                <p className="text-sm text-muted">
                  Scan to order{selected.qrVersion ? ` · QR v${selected.qrVersion}` : ""} · same every reprint
                </p>
              </div>
            </div>
            <p className="mt-2 text-xs text-muted">Print/download never changes the QR. The old printed card keeps working.</p>
            {!readOnly ? (
              <div className="mt-2 grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">
                <Button size="sm" variant="outline" className="w-full" disabled={busy || !selected.isActive} onClick={() => printSame(selected)}>
                  <Printer className="h-4 w-4" aria-hidden /> {selected.hasActiveQr ? "Print same QR" : "Print QR"}
                </Button>
                <Button size="sm" variant="outline" className="w-full" disabled={busy || !selected.isActive} onClick={() => downloadSame(selected)}>
                  <Download className="h-4 w-4" aria-hidden /> Download same
                </Button>
              </div>
            ) : null}
          </section>
        </div>
      ) : null}

      {!readOnly ? (
        <details className="mt-3 rounded-card border border-line bg-surface p-3">
          <summary className="flex min-h-touch cursor-pointer items-center text-sm font-semibold text-ink lg:min-h-button">
            Areas — Inside, Outside, Family hall
          </summary>
          <ul className="mt-2 space-y-2">
            {sortedSections.map((s, idx) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-line px-3 py-2">
                <span className="font-medium text-ink">{s.name} {!s.isActive ? <Badge tone="neutral">Off</Badge> : null}</span>
                <span className="flex flex-wrap gap-1">
                  <Button size="sm" variant="ghost" aria-label={`Move ${s.name} up`} disabled={busy || idx === 0} onClick={() => void run(() => moveSection(idx, -1))}>Up</Button>
                  <Button size="sm" variant="ghost" aria-label={`Move ${s.name} down`} disabled={busy || idx === sortedSections.length - 1} onClick={() => void run(() => moveSection(idx, 1))}>Down</Button>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => { setRenaming(s); setRenameValue(s.name); }}>Rename</Button>
                  <Button size="sm" variant="outline" disabled={busy}
                    onClick={() => void run(async () => {
                      await tablesApi.toggleSection(branchId, s.id, !s.isActive);
                      return s.isActive ? `${s.name} turned off.` : `${s.name} turned on.`;
                    })}>
                    {s.isActive ? "Turn off" : "Turn on"}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex flex-wrap gap-2">
            <Input aria-label="New area name" placeholder="New area name" value={areaName} onChange={(e) => setAreaName(e.target.value)} className="max-w-60" />
            <Button variant="outline" disabled={busy || !areaName.trim()}
              onClick={() => {
                if (areaName.trim().length > 160) { setErr("The area name is too long - at most 160 letters."); return; }
                void run(async () => {
                  await tablesApi.createSection(branchId, { name: areaName.trim(), displayOrder: sortedSections.length });
                  setAreaName("");
                  return "Area added.";
                });
              }}>
              Add area
            </Button>
          </div>
        </details>
      ) : null}

      {isOwner && !readOnly && selected ? (
        <details className="mt-2 rounded-card border border-line bg-surface p-3">
          <summary className="flex min-h-touch cursor-pointer items-center gap-2 text-sm font-semibold text-ink lg:min-h-button">
            <ShieldAlert className="h-4 w-4 text-warning" aria-hidden /> Advanced — owner only: QR problem
          </summary>
          <p className="mt-1 text-sm text-muted">
            For selected table: <strong className="text-ink">{selected.name}</strong>. Manager and staff cannot change or stop a QR.
            Card damaged, lost, renamed or moved? Use <strong className="text-ink">Print same QR</strong> on the table card — the old card still works.
          </p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <div className="rounded-control border border-line p-3">
              <p className="text-sm font-semibold text-ink">Change QR — make a new code</p>
              <p className="mt-0.5 text-sm text-muted">
                The old printed card stops working at once. Print the new card and put it on the table before guests scan.
                Use only if the QR photo is copied or misused — not for a damaged card.
              </p>
              <Button size="sm" variant="outlineDanger" className="mt-2 w-full" disabled={busy || !selected.isActive}
                onClick={() => { setUnderstood(false); setAdvancedAction("change"); }}>
                Change QR for {selected.name}
              </Button>
            </div>
            <div className="rounded-control border border-line p-3">
              <p className="text-sm font-semibold text-ink">Stop this QR</p>
              <p className="mt-0.5 text-sm text-muted">
                Guests cannot order from this printed card. For a short break, use Pause on the table card instead.
              </p>
              <Button size="sm" variant="outlineDanger" className="mt-2 w-full" disabled={busy || !selected.hasActiveQr}
                onClick={() => { setUnderstood(false); setAdvancedAction("stop"); }}>
                Stop QR for {selected.name}
              </Button>
            </div>
          </div>
          <p className="mt-2 text-sm text-muted">Existing orders and bill stay safe either way. Staff manual ordering still works.</p>
        </details>
      ) : null}

      <Dialog open={addOpen} onClose={busy ? () => undefined : () => setAddOpen(false)} title="Add tables"
        footer={
          <div className="flex flex-wrap gap-2">
            <Button className="flex-1" disabled={busy} onClick={addTables}>{busy ? "Adding…" : "Add tables"}</Button>
            <Button variant="outline" disabled={busy} onClick={() => setAddOpen(false)}>Cancel</Button>
          </div>
        }>
        {dialogErr ? <p role="alert" className="mb-3 rounded-control border border-danger/40 bg-danger/10 px-3 py-2 text-sm font-medium text-danger">{dialogErr}</p> : null}
        <Field label="How many tables do you have in total?" htmlFor="howMany"
          helper="This makes Table 1, Table 2, and so on. Tables you already have are not made twice.">
          <Input id="howMany" type="number" inputMode="numeric" min={1} max={200} value={howMany} onChange={(e) => setHowMany(e.target.value)} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Area" htmlFor="bulkSection" optional>
            <Select id="bulkSection" value={bulkSection} onChange={(e) => setBulkSection(e.target.value)}>
              <option value="">No area</option>
              {sortedSections.filter((s) => s.isActive).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
          <Field label="Seats each" htmlFor="bulkSeats" optional>
            <Select id="bulkSeats" value={bulkSeats} onChange={(e) => setBulkSeats(e.target.value)}>
              <option value="">Not set</option>
              {[2, 4, 6, 8, 10].map((n) => <option key={n} value={String(n)}>{n} seats</option>)}
            </Select>
          </Field>
        </div>
        <p className="text-sm text-muted" role="status">
          {(() => {
            const wanted = Math.floor(Number(howMany));
            if (!Number.isFinite(wanted) || wanted < 1) return "Write the total number of tables.";
            const names = missingTableNames(tables, wanted);
            return names.length === 0
              ? `You already have Table 1 to Table ${wanted}.`
              : `New: ${names[0]}${names.length > 1 ? ` to ${names[names.length - 1]}` : ""} (${names.length}). Next step: print their QR cards.`;
          })()}
        </p>
      </Dialog>

      <Dialog open={printAllOpen} onClose={busy ? () => undefined : () => setPrintAllOpen(false)} title="Print QR cards"
        footer={
          <div className="flex flex-wrap gap-2">
            <Button className="flex-1" disabled={busy} onClick={printPickedTables}>
              <Printer className="h-4 w-4" aria-hidden /> {busy ? "Preparing…" : "Print cards"}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setPrintAllOpen(false)}>Cancel</Button>
          </div>
        }>
        <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Which cards to print">
          {([
            ["all", "All cards", "Every table at this branch, same codes."],
            ["damaged", "Damaged or missing only", "Pick the tables that need a card."],
          ] as const).map(([value, label, help]) => (
            <button key={value} type="button" role="radio" aria-checked={printScope === value}
              onClick={() => setPrintScope(value)}
              className={`min-h-touch rounded-card border-2 p-3 text-start lg:min-h-10 ${printScope === value ? "border-brand bg-brand-soft/50" : "border-line bg-surface"}`}>
              <span className="flex items-center gap-2 font-semibold text-ink">
                {printScope === value ? <Check className="h-4 w-4 text-brand" aria-hidden /> : null}{label}
              </span>
              <span className="mt-0.5 block text-sm text-muted">{help}</span>
            </button>
          ))}
        </div>
        {printScope === "damaged" ? (
          <ul className="mt-3 max-h-56 space-y-1 overflow-y-auto">
            {sortedTables.filter((t) => t.isActive).map((t) => (
              <li key={t.id}>
                <label className="flex min-h-touch cursor-pointer items-center gap-2.5 rounded-control px-2 hover:bg-brand-soft lg:min-h-button">
                  <input type="checkbox" className="h-5 w-5 accent-[#145A46]" checked={!!printPicked[t.id]}
                    onChange={(e) => setPrintPicked((p) => ({ ...p, [t.id]: e.target.checked }))} />
                  <span className="min-w-0 flex-1 truncate text-body text-ink">{t.name}{t.sectionName ? ` · ${t.sectionName}` : ""}</span>
                  {isLegacyQr(t) ? <Badge tone="neutral">Old card</Badge> : null}
                </label>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-muted" role="status">
            {sortedTables.filter((t) => t.isActive).length} cards. Printing never changes a code — cards already on tables keep working.
          </p>
        )}
        <p className="mt-3 rounded-control bg-brand-soft/60 px-3 py-2 text-sm text-ink">
          <strong>Test-scan one card</strong> with a phone camera — it must open the right table — before putting cards out.
        </p>
        {printNotes.length > 0 ? (
          <ul className="mt-2 space-y-1 text-sm font-medium text-warning" role="alert">
            {printNotes.map((n) => <li key={n}>{n}</li>)}
          </ul>
        ) : null}
      </Dialog>

      <Dialog open={!!editing} onClose={busy ? () => undefined : () => { setEditing(null); setDialogErr(null); }}
        title={editing ? `Edit ${editing.name}` : "Edit table"}
        footer={
          <div className="flex flex-wrap gap-2">
            <Button className="flex-1" disabled={busy || !editName.trim()}
              onClick={() => {
                const problem =
                  editName.trim().length > 160 ? "The table name is too long - at most 160 letters."
                  : editNotes.trim().length > 500 ? "The note is too long - at most 500 letters."
                  : seatsError(editSeats);
                if (problem) { setDialogErr(problem); return; }
                setDialogErr(null);
                void run(async () => {
                  await tablesApi.updateTable(branchId, editing!.id, {
                    name: editName.trim(), sectionId: editSection || null,
                    capacity: seatsOrNull(editSeats), notes: editNotes.trim() || null,
                  });
                  setEditing(null);
                  return "Table saved. Its QR still works — reprint only if you want the new name on the card.";
                });
              }}>
              Save table
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setEditing(null)}>Cancel</Button>
          </div>
        }>
        {dialogErr ? <p role="alert" className="mb-3 rounded-control border border-danger/40 bg-danger/10 px-3 py-2 text-sm font-medium text-danger">{dialogErr}</p> : null}
        <p className="mb-3 rounded-control bg-brand-soft/60 px-3 py-2 text-sm text-ink">
          Rename or move this table: <strong>the QR still works</strong>. Reprint only to update the printed name — same code.
        </p>
        <Field label="Table name" htmlFor="editTableName" helper="For example: Table 5, Family 1, Rooftop 2.">
          <Input id="editTableName" maxLength={160} value={editName} onChange={(e) => { setEditName(e.target.value); setDialogErr(null); }} />
        </Field>
        <Field label="Area" htmlFor="editTableSection" optional>
          <Select id="editTableSection" value={editSection} onChange={(e) => setEditSection(e.target.value)}>
            <option value="">No area</option>
            {sortedSections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Seats" htmlFor="editTableSeats" optional>
            <Input id="editTableSeats" type="number" inputMode="numeric" min={1} max={100} value={editSeats} onChange={(e) => setEditSeats(e.target.value)} />
          </Field>
          <Field label="Note" htmlFor="editTableNotes" optional helper="Only your team sees this.">
            <Input id="editTableNotes" value={editNotes} onChange={(e) => setEditNotes(e.target.value)} />
          </Field>
        </div>
      </Dialog>

      <Dialog open={!!renaming} onClose={() => setRenaming(null)} title="Rename area"
        footer={
          <Button className="w-full" disabled={busy || !renameValue.trim()}
            onClick={() => {
              if (renameValue.trim().length > 160) { setErr("The area name is too long - at most 160 letters."); return; }
              void run(async () => {
                await tablesApi.updateSection(branchId, renaming!.id, { name: renameValue.trim(), displayOrder: renaming!.displayOrder });
                setRenaming(null);
                return "Area renamed.";
              });
            }}>
            Save name
          </Button>
        }>
        <Field label="Area name" htmlFor="renameArea">
          <Input id="renameArea" value={renameValue} onChange={(e) => setRenameValue(e.target.value)} />
        </Field>
      </Dialog>

      <ConfirmDialog
        open={confirmTurnOff !== null}
        title={confirmTurnOff ? `Turn off ${confirmTurnOff.name}?` : "Turn off table?"}
        body="Guests cannot start ordering at this table while it is off. For a short break use Pause instead — Resume keeps the same QR. Existing orders and bill stay safe."
        confirmLabel="Yes, turn off table" destructive busy={busy}
        onClose={() => setConfirmTurnOff(null)}
        onConfirm={() => {
          const target = confirmTurnOff;
          setConfirmTurnOff(null);
          if (!target) return;
          void run(async () => {
            await tablesApi.toggleTable(branchId, target.id, false);
            return `${target.name} turned off.`;
          });
        }}
      />

      <Dialog open={advancedAction !== null && !!selected}
        onClose={busy ? () => undefined : () => setAdvancedAction(null)}
        title={advancedAction === "change" ? `Change QR for ${selected?.name ?? "this table"}?` : `Stop QR for ${selected?.name ?? "this table"}?`}
        footer={
          <div className="flex flex-wrap gap-2">
            <Button variant="destructive" className="flex-1" disabled={busy || !understood || !selected}
              onClick={() => {
                const table = selected!;
                const action = advancedAction;
                setAdvancedAction(null);
                void run(async () => {
                  if (action === "change") {
                    const issued = await tablesApi.replaceTableQr(branchId, table.id);
                    setCards((prev) => ({ ...prev, [table.id]: { table, issued } }));
                    return `New QR for ${table.name} is ready in the Print card. The old printed card has stopped working — print the new card and replace it now.`;
                  }
                  await tablesApi.revokeTableQr(branchId, table.id);
                  setCards((prev) => { const next = { ...prev }; delete next[table.id]; return next; });
                  return `QR for ${table.name} stopped. Staff can still take orders manually; existing orders and bill are safe.`;
                });
              }}>
              {advancedAction === "change" ? "Yes, change QR" : "Yes, stop QR"}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setAdvancedAction(null)}>Cancel</Button>
          </div>
        }>
        <p className="text-sm text-ink">
          {advancedAction === "change"
            ? "This makes a NEW code. The old printed card stops working at once, so you must print the new card and put it on the table before guests scan. A damaged or lost card does not need this — Print same QR is enough."
            : "Guests cannot order from this printed card after this. For a short break, Cancel and use Pause instead — the same QR works again on Resume."}
        </p>
        <p className="mt-2 text-sm text-muted">Existing orders and bill stay safe either way. Staff manual ordering still works.</p>
        <label className="mt-3 flex min-h-touch cursor-pointer items-start gap-2.5 rounded-control bg-warning/10 px-3 py-2.5 lg:min-h-button">
          <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-[#145A46]" checked={understood}
            onChange={(e) => setUnderstood(e.target.checked)} />
          <span className="text-sm font-medium text-ink">
            I understand {advancedAction === "change" ? "the old printed card will stop working at once" : "guests cannot order from this card"}.
          </span>
        </label>
      </Dialog>
    </SectionCard>
  );
}
